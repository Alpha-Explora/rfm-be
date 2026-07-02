import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { DocumentsService } from '../documents/documents.service';
import { DocumentStorageService } from '../storage/document-storage.service';

export type ClientDocumentDto = {
  id?: string;
  name: string;
  type?: string;
  size?: number;
  content?: string;
  encoding?: 'base64';
};

export type ClientDto = {
  id?: string;
  name: string;
  companySize?: string;
  industry?: string;
  taxId?: string;
  website?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  country?: string;
  zipCode?: string;
  foundedYear?: number;
  employeeCount?: number;
  creditLimit?: number;
  approvedTerms?: string;
  riskRating?: string;
  kycStatus?: string;
  amlPassed?: boolean;
  lastCheckedAt?: string | Date;
  data?: unknown;
  documents?: ClientDocumentDto[];
  webhookUrl?: string;
};

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorageService,
    private readonly documents: DocumentsService,
  ) {}

  async list(userId: string | null): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.client.findMany({
      where: { ...(userId ? { userId } : { userId: null }), isArchived: false },
      orderBy: { createdAt: 'desc' },
      include: { documents: { orderBy: { createdAt: 'desc' } } },
    });
  }

  // Archived clients for the Settings "Archived Clients" panel. Never returned by
  // the default list, and never visible to agents (see agent-facing reads below).
  async listArchived(userId: string | null): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.client.findMany({
      where: { ...(userId ? { userId } : { userId: null }), isArchived: true },
      orderBy: { archivedAt: 'desc' },
      include: { documents: { orderBy: { createdAt: 'desc' } } },
    });
  }

  async upsert(input: ClientDto, userId: string | null): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    const id = input.id || undefined;
    const client = await this.prisma.client.upsert({
      where: { id: id ?? randomUUID() },
      create: {
        ...(id ? { id } : {}),
        name: input.name,
        companySize: input.companySize,
        industry: input.industry || 'Uncategorized',
        taxId: input.taxId,
        website: input.website,
        contactName: input.contactName,
        email: input.email,
        phone: input.phone,
        address: input.address,
        city: input.city,
        state: input.state,
        country: input.country,
        zipCode: input.zipCode,
        foundedYear: input.foundedYear,
        employeeCount: input.employeeCount,
        creditLimit: input.creditLimit ?? 0.0,
        approvedTerms: input.approvedTerms || 'Net-30',
        riskRating: input.riskRating,
        kycStatus: input.kycStatus || 'PENDING',
        amlPassed: input.amlPassed ?? false,
        lastCheckedAt: input.lastCheckedAt ? new Date(input.lastCheckedAt) : undefined,
        profileData: normalizeJson(input.data),
        webhookUrl: input.webhookUrl,
        userId: userId || undefined,
      },
      update: {
        name: input.name,
        companySize: input.companySize,
        industry: input.industry || 'Uncategorized',
        taxId: input.taxId,
        website: input.website,
        contactName: input.contactName,
        email: input.email,
        phone: input.phone,
        address: input.address,
        city: input.city,
        state: input.state,
        country: input.country,
        zipCode: input.zipCode,
        foundedYear: input.foundedYear,
        employeeCount: input.employeeCount,
        creditLimit: input.creditLimit ?? 0.0,
        approvedTerms: input.approvedTerms || 'Net-30',
        riskRating: input.riskRating,
        kycStatus: input.kycStatus || 'PENDING',
        amlPassed: input.amlPassed ?? false,
        lastCheckedAt: input.lastCheckedAt ? new Date(input.lastCheckedAt) : undefined,
        profileData: normalizeJson(input.data),
        webhookUrl: input.webhookUrl,
        ...(userId ? { userId } : {}),
      },
    });

    if (input.documents?.length) {
      await this.prisma.document.deleteMany({ where: { clientId: client.id } });
      for (const document of input.documents) {
        const documentId = document.id || randomUUID();
        const buffer = document.content ? Buffer.from(document.content, 'base64') : Buffer.alloc(0);
        const stored = buffer.length
          ? await this.storage.store(client.id, documentId, document.name, buffer)
          : { provider: 'database' as const, key: '', checksum: undefined, size: Number(document.size || 0) };
        await this.prisma.document.create({
          data: {
          id: documentId,
          clientId: client.id,
          name: document.name,
          mimeType: document.type || 'application/octet-stream',
          size: stored.size || Number(document.size || 0),
          storageProvider: stored.provider,
          storageKey: stored.key,
          checksum: stored.checksum,
          contentBase64: stored.provider === 'database' ? document.content : undefined,
          extractedChars: 0,
          metadata: { encoding: document.encoding || 'base64' },
          versions: stored.key ? {
            create: {
              version: 1,
              storageProvider: stored.provider,
              storageKey: stored.key,
              checksum: stored.checksum,
              size: stored.size,
            },
          } : undefined,
        },
        });
      }
    }

    return this.find(client.id, userId || undefined);
  }

  // Soft-delete: the client is hidden from the main list and from every agent-facing
  // read, but retained so the owner can restore it from Settings. This is what the
  // "Delete" action now does — a true delete requires an explicit purge.
  async archive(id: string, userId: string | null): Promise<{ id: string } | null> {
    if (!this.prisma.enabled) return null;
    const client = await this.prisma.client.findFirst({
      where: { id, ...(userId ? { userId } : {}) },
      select: { id: true },
    });
    if (!client) return null;
    await this.prisma.client.update({
      where: { id },
      data: { isArchived: true, archivedAt: new Date() },
    });
    return { id };
  }

  async restore(id: string, userId: string | null): Promise<{ id: string } | null> {
    if (!this.prisma.enabled) return null;
    const client = await this.prisma.client.findFirst({
      where: { id, ...(userId ? { userId } : {}) },
      select: { id: true },
    });
    if (!client) return null;
    await this.prisma.client.update({
      where: { id },
      data: { isArchived: false, archivedAt: null },
    });
    return { id };
  }

  // Permanent, irreversible delete — only reachable from the archive. Documents
  // (and their versions/chunks) cascade via the Client relation. ClientMemory /
  // ClientEmail reference clientId loosely (no FK cascade), so clean them up
  // explicitly — best-effort in case a table isn't migrated yet.
  async purge(id: string, userId: string | null): Promise<{ id: string } | null> {
    if (!this.prisma.enabled) return null;
    const client = await this.prisma.client.findFirst({
      where: { id, ...(userId ? { userId } : {}) },
      select: { id: true },
    });
    if (!client) return null;

    try { await this.prisma.clientMemory.deleteMany({ where: { clientId: id } }); } catch { /* table may not exist */ }
    try { await this.prisma.clientEmail.deleteMany({ where: { clientId: id } }); } catch { /* table may not exist */ }

    await this.prisma.client.delete({ where: { id } });
    return { id };
  }

  async find(id: string, userId?: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    return this.prisma.client.findFirst({
      where: {
        id,
        ...(userId ? { userId } : {}),
      },
      include: { documents: { orderBy: { createdAt: 'desc' } } },
    });
  }

  async getDocumentContent(documentId: string): Promise<{ buffer: Buffer; name: string; mimeType: string } | null> {
    if (!this.prisma.enabled) return null;
    const document = await this.prisma.document.findUnique({ where: { id: documentId } });
    if (!document) return null;
    const stored = await this.storage.read(document.storageProvider, document.storageKey);
    const buffer = stored ?? (document.contentBase64 ? Buffer.from(document.contentBase64, 'base64') : null);
    if (!buffer) return null;
    return { buffer, name: document.name, mimeType: document.mimeType };
  }

  async getAssessmentContext(id: string): Promise<{
    client: Record<string, unknown>;
    raw: string;
    documentNames: string[];
  } | null> {
    if (!this.prisma.enabled) return null;
    // Agent-facing: archived clients must be unreadable, so a deleted client can
    // never be pulled back into an assessment by id.
    const client = await this.prisma.client.findFirst({
      where: { id, isArchived: false },
      include: { documents: { orderBy: { createdAt: 'desc' } } },
    });
    if (!client) return null;

    const documentNames: string[] = [];
    const docInputs: { name: string; type: string; content: string; encoding: 'base64' | 'text' }[] = [];

    for (const doc of (client as any).documents ?? []) {
      documentNames.push(doc.name);
      if (doc.extractedText) {
        docInputs.push({ name: doc.name, type: doc.mimeType, content: doc.extractedText, encoding: 'text' });
        continue;
      }
      const buffer =
        (await this.storage.read(doc.storageProvider, doc.storageKey)) ??
        (doc.contentBase64 ? Buffer.from(doc.contentBase64, 'base64') : null);
      if (!buffer) continue;
      docInputs.push({ name: doc.name, type: doc.mimeType, content: buffer.toString('base64'), encoding: 'base64' });
    }

    const { combinedText } = await this.documents.extract(docInputs);
    const { documents: _docs, profileData, ...clientProfile } = client as any;

    const profileJson = profileData && typeof profileData === 'object' && Object.keys(profileData).length
      ? JSON.stringify(profileData)
      : null;

    const rawParts = [
      ...(profileJson ? [`===== Financial Profile =====\n${profileJson}`] : []),
      ...(combinedText ? [combinedText] : []),
    ];

    return { client: { ...clientProfile, profileData }, raw: rawParts.join('\n\n'), documentNames };
  }

  async getAssessmentContextByName(name: string, userId?: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    
    // 1. Try exact/substring match first (archived clients are excluded so agents
    // can never resolve a deleted client by name).
    let client = await this.prisma.client.findFirst({
      where: {
        name: {
          contains: name,
          mode: 'insensitive',
        },
        isArchived: false,
        ...(userId ? { userId } : {}),
      },
    });

    if (client) return this.getAssessmentContext(client.id);

    // 2. Clean and tokenize name for fallback (e.g., "Tone Inc." -> significant words: ["tone"])
    const words = name
      .toLowerCase()
      .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, "")
      .split(/\s+/)
      .filter(w => w && !['inc', 'llc', 'corp', 'co', 'incorporated', 'limited', 'ltd', 'company', 'and'].includes(w));

    if (words.length > 0) {
      // Try matching by the first significant word (e.g., "Tone")
      client = await this.prisma.client.findFirst({
        where: {
          name: {
            contains: words[0],
            mode: 'insensitive',
          },
          isArchived: false,
          ...(userId ? { userId } : {}),
        },
      });

      if (client) return this.getAssessmentContext(client.id);
    }

    return null;
  }

  async saveMemory(clientId: string, kind: string, content: string, metadata?: unknown): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    return this.prisma.clientMemory.create({
      data: { clientId, kind, content, metadata: (metadata ?? {}) as any },
    });
  }

  async getMemory(clientId: string, kind?: string): Promise<unknown[]> {
    if (!this.prisma.enabled) return [];
    return this.prisma.clientMemory.findMany({
      where: { clientId, ...(kind ? { kind } : {}) },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async crossCheck(clientId: string): Promise<unknown> {
    if (!this.prisma.enabled) return { matches: [] };
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: { documents: { select: { checksum: true, name: true } } },
    });
    if (!client) return { matches: [] };
    const checksums = (client as any).documents.map((d: any) => d.checksum).filter(Boolean);
    const [emailMatches, taxIdMatches, checksumMatches] = await Promise.all([
      (client as any).email
        ? this.prisma.client.findMany({ where: { email: (client as any).email, id: { not: clientId }, isArchived: false }, select: { id: true, name: true, industry: true } })
        : [],
      (client as any).taxId
        ? this.prisma.client.findMany({ where: { taxId: (client as any).taxId, id: { not: clientId }, isArchived: false }, select: { id: true, name: true, industry: true } })
        : [],
      checksums.length
        ? this.prisma.document.findMany({ where: { checksum: { in: checksums }, clientId: { not: clientId }, client: { isArchived: false } }, select: { id: true, name: true, checksum: true, clientId: true } })
        : [],
    ]);
    return { emailMatches, taxIdMatches, checksumMatches };
  }

  async getDocumentIntelligence(documentId: string): Promise<unknown | null> {
    if (!this.prisma.enabled) return null;
    return this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        name: true,
        mimeType: true,
        storageProvider: true,
        storageKey: true,
        version: true,
        checksum: true,
        extractedChars: true,
        chunks: {
          orderBy: { chunkIndex: 'asc' },
          select: {
            id: true,
            chunkIndex: true,
            content: true,
            pageNumber: true,
            sheetName: true,
            rowStart: true,
            rowEnd: true,
            sourceLabel: true,
            confidence: true,
          },
        },
        versions: {
          orderBy: { version: 'desc' },
        },
      },
    });
  }
}

function normalizeJson(value: unknown): any {
  if (typeof value !== 'string') return value ?? {};
  try {
    return JSON.parse(value);
  } catch {
    return { raw: value };
  }
}
