import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import { randomUUID } from 'node:crypto';
import { run as runPipeline, PipelineResult } from '../agents/agent';
import { AGENT_MODELS } from '../agents/config';
import { callLLM } from '../agents/llm.service';
import { isAbortError, withAbortSignal, withAgentContext } from '../agents/orchestration-events';
import { buildAssessmentPayload, ClientDocumentPayload, parseClientDocuments } from './document-parser';
import { PrismaService } from '../database/prisma.service';
import { DocumentStorageService } from '../storage/document-storage.service';

type RoutedAgent = 'director' | 'ingest' | 'analytics' | 'risk' | 'reporting';

@Injectable()
export class AssessmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorageService,
  ) {}

  async processFile(filePath: string): Promise<PipelineResult> {
    const rawData = fs.readFileSync(filePath, 'utf-8');
    try {
      fs.unlinkSync(filePath);
    } catch { /* cleanup best-effort */ }
    return runPipeline(rawData);
  }

  async processRawData(rawData: string): Promise<PipelineResult> {
    return runPipeline(rawData);
  }

  async streamChat(body: Record<string, unknown>, emit: (event: Record<string, unknown>) => void, signal?: AbortSignal): Promise<void> {
    const mode = body.mode === 'assessment' || body.mode === 'overview' ? body.mode : 'chat';
    const clientId = await this.ensureClient(body);
    const conversationId = await this.ensureConversation(body, clientId);
    const runId = await this.createRun(mode.toUpperCase() as 'CHAT' | 'OVERVIEW' | 'ASSESSMENT', clientId, conversationId);
    const trackedEmit = (event: Record<string, unknown>) => {
      emit(event);
      void this.persistEvent(runId, event);
    };
    const emitAborted = () => trackedEmit({ type: 'aborted', agent: 'director', message: 'Run stopped by user.' });

    if (mode === 'assessment' || mode === 'overview') {
      trackedEmit({
        type: 'orchestration_start',
        agent: 'director',
        message: mode === 'overview'
          ? 'Director started the client overview workflow'
          : 'Director started the RFM credit workflow',
      });
      const hydratedDocuments = await this.hydrateDocumentPayloads(body.documents);
      const documents = await parseClientDocuments(hydratedDocuments);
      await this.persistDocuments(clientId, documents, hydratedDocuments);
      for (const document of documents) {
        trackedEmit({
          type: 'dispatch',
          agent: 'director',
          target: 'ingest',
          content: `Scanning ${document.name} (${document.type}, ${document.text.length.toLocaleString()} extracted chars)`,
        });
      }
      const payload = buildAssessmentPayload(body, documents);
      const result = await runPipeline(payload, (event) => trackedEmit(event), signal);
      if (signal?.aborted || result.step === 'aborted') {
        emitAborted();
        await this.completeRun(runId, 'FAILED', 'Stopped by user');
        return;
      }
      if (mode === 'overview') {
        trackedEmit({ type: 'overview_result', overview: buildClientOverview(body, documents, result) });
      } else {
        trackedEmit({ type: 'result', result });
      }
      await this.completeRun(runId, result.success ? 'SUCCEEDED' : 'FAILED', result.error);
      if (result.report) await this.persistReport(clientId, runId, result.report);
      return;
    }

    const started = Date.now();
    const message = String(body.message ?? '');
    await this.persistMessage(conversationId, 'USER', message);
    try {
      await withAbortSignal(signal, async () => {
        const route = await routeChatRequest(message, body, trackedEmit);
        trackedEmit({ type: 'dispatch', agent: 'director', target: route, content: route === 'director' ? 'Handle normal conversation' : `Ask ${route} agent to handle this request` });
        trackedEmit({ type: 'agent_start', agent: route, model: `opencode/${AGENT_MODELS[route].model}` });
        const memoryContext = await this.getClientMemoryContext(clientId, message);
        const answer = await withAgentContext(route, (event) => trackedEmit(event), () => callLLM({
          config: AGENT_MODELS[route],
          systemPrompt: promptForRoute(route),
          userMessage: buildChatContext(body, message, memoryContext),
          signal,
        }));
        trackedEmit({ type: 'agent_output', agent: route, content: summarizeAgentOutput(route, answer) });
        trackedEmit({ type: 'agent_complete', agent: route, durationMs: Date.now() - started });
        trackedEmit({ type: 'message_complete', content: answer });
        await this.persistMessage(conversationId, 'ASSISTANT', answer, route);
        await this.persistClientMemory(clientId, route, message, answer);
        await this.completeRun(runId, 'SUCCEEDED');
      });
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        emitAborted();
        await this.completeRun(runId, 'FAILED', 'Stopped by user');
        return;
      }
      const errorMessage = error instanceof Error ? error.message : 'OpenCode request failed';
      trackedEmit({ type: 'error', message: errorMessage });
      await this.completeRun(runId, 'FAILED', errorMessage);
    }
  }

  private async ensureClient(body: Record<string, unknown>): Promise<string | undefined> {
    if (!this.prisma.enabled || !body.client || typeof body.client !== 'object') return typeof body.clientId === 'string' ? body.clientId : undefined;
    const client = body.client as Record<string, unknown>;
    const id = typeof body.clientId === 'string' ? body.clientId : typeof client.id === 'string' ? client.id : undefined;
    try {
      const saved = await this.prisma.client.upsert({
        where: { id: id ?? randomUUID() },
        create: {
          ...(id ? { id } : {}),
          name: String(client.name ?? 'Unknown client'),
          industry: String(client.industry ?? 'Uncategorized'),
          contactName: stringOrUndefined(client.contactName),
          email: stringOrUndefined(client.email),
          phone: stringOrUndefined(client.phone),
          profileData: normalizeJson(body.data),
        },
        update: {
          name: String(client.name ?? 'Unknown client'),
          industry: String(client.industry ?? 'Uncategorized'),
          contactName: stringOrUndefined(client.contactName),
          email: stringOrUndefined(client.email),
          phone: stringOrUndefined(client.phone),
          profileData: normalizeJson(body.data),
        },
      });
      return saved.id;
    } catch {
      return id;
    }
  }

  private async ensureConversation(body: Record<string, unknown>, clientId?: string): Promise<string | undefined> {
    if (!this.prisma.enabled) return undefined;
    if (typeof body.conversationId === 'string') return body.conversationId;
    try {
      const conversation = await this.prisma.conversation.create({
        data: {
          clientId,
          title: clientId ? 'Client workspace conversation' : 'RFM conversation',
        },
      });
      return conversation.id;
    } catch {
      return undefined;
    }
  }

  private async createRun(mode: 'CHAT' | 'OVERVIEW' | 'ASSESSMENT', clientId?: string, conversationId?: string): Promise<string | undefined> {
    if (!this.prisma.enabled) return undefined;
    try {
      const run = await this.prisma.orchestrationRun.create({
        data: { mode, clientId, conversationId },
      });
      return run.id;
    } catch {
      return undefined;
    }
  }

  private async completeRun(runId: string | undefined, status: 'SUCCEEDED' | 'FAILED', error?: string): Promise<void> {
    if (!this.prisma.enabled || !runId) return;
    try {
      await this.prisma.orchestrationRun.update({
        where: { id: runId },
        data: { status, error, completedAt: new Date() },
      });
    } catch { /* persistence best-effort */ }
  }

  private async persistEvent(runId: string | undefined, event: Record<string, unknown>): Promise<void> {
    if (!this.prisma.enabled || !runId) return;
    try {
      await this.prisma.agentEvent.create({
        data: {
          runId,
          type: String(event.type ?? 'unknown'),
          agent: stringOrUndefined(event.agent),
          target: stringOrUndefined(event.target),
          model: stringOrUndefined(event.model),
          content: stringOrUndefined(event.content ?? event.message),
          metadata: normalizeJson(event),
        },
      });
    } catch { /* persistence best-effort */ }
  }

  private async persistMessage(conversationId: string | undefined, role: 'USER' | 'ASSISTANT', content: string, agent?: string): Promise<void> {
    if (!this.prisma.enabled || !conversationId) return;
    try {
      await this.prisma.message.create({ data: { conversationId, role, content, agent } });
    } catch { /* persistence best-effort */ }
  }

  private async persistReport(clientId: string | undefined, runId: string | undefined, report: unknown): Promise<void> {
    if (!this.prisma.enabled) return;
    try {
      const saved = await this.prisma.creditReport.create({ data: { clientId, runId, report: normalizeJson(report) } });
      const flag = (report as { risk_assessment?: { flag_for_manual_review?: boolean; reasons?: string[] } })?.risk_assessment;
      if (flag?.flag_for_manual_review) {
        await this.prisma.reviewTask.create({
          data: {
            clientId,
            reportId: saved.id,
            reason: flag.reasons?.join(' ') || 'Manual review required by risk agent.',
          },
        });
      }
    } catch { /* persistence best-effort */ }
  }

  private async persistDocuments(clientId: string | undefined, parsed: Awaited<ReturnType<typeof parseClientDocuments>>, original: unknown): Promise<void> {
    if (!this.prisma.enabled || !clientId || !Array.isArray(original)) return;
    try {
      for (const document of parsed) {
        const source = original.find((item) => item && typeof item === 'object' && (item as { id?: string }).id === document.id) as Record<string, unknown> | undefined;
        const content = stringOrUndefined(source?.content);
        const buffer = content ? Buffer.from(content, source?.encoding === 'text' ? 'utf-8' : 'base64') : null;
        const existing = await this.prisma.document.findUnique({ where: { id: document.id } });
        const stored = buffer?.length ? await this.storage.store(clientId, document.id, document.name, buffer) : null;
        const version = (existing?.version ?? 0) + (stored ? 1 : 0);
        await this.prisma.document.upsert({
          where: { id: document.id },
          create: {
            id: document.id,
            clientId,
            name: document.name,
            mimeType: document.type,
            size: stored?.size ?? document.size,
            storageProvider: stored?.provider ?? 'database',
            storageKey: stored?.key,
            version: stored ? 1 : 1,
            checksum: stored?.checksum,
            contentBase64: stored ? undefined : content,
            extractedText: document.text,
            extractedChars: document.text.length,
            metadata: normalizeJson({ encoding: source?.encoding, sourceType: source?.type }),
            versions: stored ? {
              create: {
                version: 1,
                storageProvider: stored.provider,
                storageKey: stored.key,
                checksum: stored.checksum,
                size: stored.size,
              },
            } : undefined,
            chunks: {
              create: document.chunks.map((chunk) => ({
                chunkIndex: chunk.chunkIndex,
                content: chunk.content,
                pageNumber: chunk.pageNumber,
                sheetName: chunk.sheetName,
                rowStart: chunk.rowStart,
                rowEnd: chunk.rowEnd,
                sourceLabel: chunk.sourceLabel,
                confidence: chunk.confidence,
                metadata: normalizeJson(chunk.metadata),
              })),
            },
          },
          update: {
            name: document.name,
            mimeType: document.type,
            size: stored?.size ?? document.size,
            storageProvider: stored?.provider ?? existing?.storageProvider ?? 'database',
            storageKey: stored?.key ?? existing?.storageKey,
            version: stored ? version : existing?.version,
            checksum: stored?.checksum ?? existing?.checksum,
            contentBase64: stored ? undefined : content ?? existing?.contentBase64,
            extractedText: document.text,
            extractedChars: document.text.length,
            metadata: normalizeJson({ encoding: source?.encoding, sourceType: source?.type }),
          },
        });
        await this.prisma.documentChunk.deleteMany({ where: { documentId: document.id } });
        if (document.chunks.length) {
          await this.prisma.documentChunk.createMany({
            data: document.chunks.map((chunk) => ({
              documentId: document.id,
              chunkIndex: chunk.chunkIndex,
              content: chunk.content,
              pageNumber: chunk.pageNumber,
              sheetName: chunk.sheetName,
              rowStart: chunk.rowStart,
              rowEnd: chunk.rowEnd,
              sourceLabel: chunk.sourceLabel,
              confidence: chunk.confidence,
              metadata: normalizeJson(chunk.metadata),
            })),
          });
        }
        if (stored) {
          await this.prisma.documentVersion.create({
            data: {
              documentId: document.id,
              version,
              storageProvider: stored.provider,
              storageKey: stored.key,
              checksum: stored.checksum,
              size: stored.size,
            },
          }).catch(() => undefined);
        }
      }
    } catch { /* persistence best-effort */ }
  }

  private async hydrateDocumentPayloads(input: unknown): Promise<ClientDocumentPayload[]> {
    if (!Array.isArray(input)) return [];
    const hydrated: ClientDocumentPayload[] = [];
    for (const item of input) {
      if (!item || typeof item !== 'object') continue;
      const doc = item as ClientDocumentPayload;
      if (doc.content) {
        hydrated.push(doc);
        continue;
      }
      if (!this.prisma.enabled || !doc.id) {
        hydrated.push(doc);
        continue;
      }
      try {
        const record = await this.prisma.document.findUnique({ where: { id: doc.id } });
        const stored = record ? await this.storage.read(record.storageProvider, record.storageKey) : null;
        if (stored) {
          hydrated.push({
            ...doc,
            name: record?.name ?? doc.name,
            type: record?.mimeType ?? doc.type,
            size: record?.size ?? doc.size,
            content: stored.toString('base64'),
            encoding: 'base64',
          });
        } else hydrated.push(doc);
      } catch {
        hydrated.push(doc);
      }
    }
    return hydrated;
  }

  private async getClientMemoryContext(clientId: string | undefined, query: string): Promise<string> {
    if (!this.prisma.enabled || !clientId) return '';
    try {
      const [messages, memories, chunks] = await Promise.all([
        this.prisma.message.findMany({
          where: { conversation: { clientId } },
          orderBy: { createdAt: 'desc' },
          take: 8,
        }),
        this.prisma.clientMemory.findMany({
          where: { clientId },
          orderBy: { updatedAt: 'desc' },
          take: 6,
        }),
        this.retrieveRelevantChunks(clientId, query),
      ]);
      const recent = messages.reverse().map((m) => `${m.role}${m.agent ? `/${m.agent}` : ''}: ${m.content}`).join('\n');
      const memory = memories.map((m) => `- ${m.kind}: ${m.content}`).join('\n');
      const citations = chunks.map((chunk) => `- [${chunk.sourceLabel}, confidence ${chunk.confidence.toFixed(2)}] ${chunk.content.slice(0, 700)}`).join('\n');
      return [
        memory ? `Client memory:\n${memory}` : '',
        recent ? `Recent conversation:\n${recent}` : '',
        citations ? `Relevant document sources:\n${citations}` : '',
      ].filter(Boolean).join('\n\n');
    } catch {
      return '';
    }
  }

  private async retrieveRelevantChunks(clientId: string, query: string) {
    const terms = query.toLowerCase().split(/\W+/).filter((term) => term.length > 3).slice(0, 8);
    const documents = await this.prisma.document.findMany({
      where: { clientId },
      include: { chunks: { take: 80, orderBy: { chunkIndex: 'asc' } } },
    });
    return documents
      .flatMap((document) => document.chunks)
      .map((chunk) => ({
        ...chunk,
        score: terms.reduce((score, term) => score + (chunk.content.toLowerCase().includes(term) ? 1 : 0), 0),
      }))
      .filter((chunk) => chunk.score > 0 || terms.length === 0)
      .sort((a, b) => b.score - a.score || b.confidence - a.confidence)
      .slice(0, 5);
  }

  private async persistClientMemory(clientId: string | undefined, route: RoutedAgent, userMessage: string, answer: string): Promise<void> {
    if (!this.prisma.enabled || !clientId) return;
    try {
      const content = `User asked: ${userMessage.slice(0, 300)} | ${route} answered: ${answer.replace(/\s+/g, ' ').slice(0, 500)}`;
      await this.prisma.clientMemory.create({
        data: {
          clientId,
          kind: `conversation.${route}`,
          content,
          metadata: normalizeJson({ route }),
        },
      });
    } catch { /* persistence best-effort */ }
  }
}

async function routeChatRequest(message: string, body: Record<string, unknown>, emit: (event: Record<string, unknown>) => void): Promise<RoutedAgent> {
  const lower = message.toLowerCase();
  const keywordRoute = keywordRouteFor(lower);
  if (keywordRoute) return keywordRoute;

  try {
    emit({ type: 'agent_start', agent: 'director', model: `opencode/${AGENT_MODELS.director.model}` });
    const routed = await withAgentContext('director', (event) => emit(event), () => callLLM({
      config: AGENT_MODELS.director,
      systemPrompt: `You are the Director Orchestration Agent. Route the user's message to exactly one agent.

Agents:
- director: greetings, normal conversation, workflow explanation, general help
- ingest: questions about uploaded files, source documents, missing profile fields, data extraction
- analytics: ratios, DTI, utilization, FICO, cash flow, financial metrics
- risk: risk tier, repayment terms, manual review, risk factors
- reporting: summaries, report wording, recommendation write-up, final assessment explanation

Return ONLY one word: director, ingest, analytics, risk, or reporting.`,
      userMessage: `Active client: ${JSON.stringify(body.client ?? null)}
Has report context: ${Boolean(body.report)}
Attached documents: ${JSON.stringify(body.documents ?? [])}
User message: ${message}`,
    }));
    const route = routed.trim().toLowerCase().match(/director|ingest|analytics|risk|reporting/)?.[0] as RoutedAgent | undefined;
    emit({ type: 'agent_complete', agent: 'director', durationMs: 0 });
    return route ?? 'director';
  } catch {
    return 'director';
  }
}

function keywordRouteFor(lower: string): RoutedAgent | undefined {
  if (/\b(upload|document|file|pdf|excel|spreadsheet|sheet|csv|data|field|missing|extract|scan)\b/.test(lower)) return 'ingest';
  if (/\b(metric|ratio|dti|utilization|fico|cash flow|income|expense|debt|calculate|math)\b/.test(lower)) return 'analytics';
  if (/\b(risk|repayment|terms|manual review|approve|decline|tier|factor|flag)\b/.test(lower)) return 'risk';
  if (/\b(report|summary|summarize|recommendation|write|explain assessment|final)\b/.test(lower)) return 'reporting';
  return undefined;
}

function promptForRoute(route: RoutedAgent): string {
  const base = 'Answer conversationally like a helpful RFM credit AI teammate. Be concise, natural, and useful. Use only supplied client/report values for client-specific claims. If context is missing, say what is needed.';
  if (route === 'director') return `${base} You are the Director Orchestration Agent. Handle normal conversation, explain the workflow, and decide what the user should do next.`;
  if (route === 'ingest') return `${base} You are the Ingestion Agent. Focus on client profile data, uploaded documents, extracted fields, data quality, missing fields, and whether files are usable.`;
  if (route === 'analytics') return `${base} You are the Analytics Agent. Focus on financial metrics, ratios, DTI, utilization, FICO, cash flow, and calculations. Show formulas only when helpful.`;
  if (route === 'risk') return `${base} You are the Risk Agent. Focus on risk tier, repayment terms, manual review flags, risk drivers, and mitigation questions.`;
  return `${base} You are the Reporting Agent. Focus on concise report-style summaries, recommendations, and polished assessment explanations.`;
}

function buildChatContext(body: Record<string, unknown>, message: string, memoryContext = ''): string {
  return `${memoryContext ? `${memoryContext}\n\n` : ''}${body.client ? `Active client profile:\n${JSON.stringify(body.client, null, 2)}\n\n` : ''}${body.data ? `Active client financial data:\n${String(body.data)}\n\n` : ''}${body.documents ? `Attached client documents:\n${JSON.stringify(body.documents, null, 2)}\n\n` : ''}${body.report ? `Assessment report context:\n${JSON.stringify(body.report, null, 2)}\n\n` : ''}User message: ${message}`;
}

function summarizeAgentOutput(route: RoutedAgent, answer: string): string {
  const cleaned = answer.replace(/\s+/g, ' ').trim();
  const prefix = route === 'director' ? 'Conversation handled' : `${route[0].toUpperCase()}${route.slice(1)} response prepared`;
  return `${prefix}: ${cleaned.slice(0, 220)}${cleaned.length > 220 ? '…' : ''}`;
}

function buildClientOverview(body: Record<string, unknown>, documents: Awaited<ReturnType<typeof parseClientDocuments>>, result: PipelineResult) {
  const client = body.client && typeof body.client === 'object' ? body.client as Record<string, unknown> : {};
  const report = result.report;

  return {
    client: {
      name: client.name ?? 'Unknown client',
      industry: client.industry ?? 'Uncategorized',
      contactName: client.contactName ?? 'No contact listed',
      email: client.email ?? 'No email listed',
      phone: client.phone ?? 'No phone listed',
    },
    documents: documents.map((document) => ({
      name: document.name,
      type: document.type,
      extractedChars: document.text.length,
    })),
    snapshot: report ? [
      `Risk tier: ${report.risk_assessment.tier}`,
      `Recommended repayment: ${report.risk_assessment.repayment_days} days`,
      `Manual review: ${report.risk_assessment.flag_for_manual_review ? 'Yes' : 'No'}`,
    ] : ['Overview completed, but no full report was generated.'],
    highlights: report ? [
      `Monthly income ${money(report.customer_summary.gross_monthly_income)}`,
      `DTI ${report.calculated_metrics.dti}`,
      `Utilization ${report.calculated_metrics.utilization}`,
      `Cash-flow margin ${report.calculated_metrics.cash_flow_margin}`,
    ] : [],
    nextSteps: report?.risk_assessment.reasons?.length ? report.risk_assessment.reasons : ['Run full assessment or ask the Director agent for more detail.'],
  };
}

function money(value: number): string {
  return `$${Math.round(value || 0).toLocaleString()}`;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function normalizeJson(value: unknown): any {
  if (value === undefined) return {};
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return { raw: value };
  }
}
