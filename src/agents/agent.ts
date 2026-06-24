// Director Agent
// Orchestrates the multi-agent credit assessment pipeline.
// Each subagent independently decides LLM vs deterministic based on its config.

import { run as ingestRun, ParsedData } from './subagents/ingest/agent';
import { run as analyticsRun, ComputedMetrics } from './subagents/analytics/agent';
import { run as riskRun, RiskAssessment } from './subagents/risk/agent';
import { run as reportingRun, CreditReport } from './subagents/reporting/agent';
import { AGENT_MODELS } from './config';
import { isLLMAvailable } from './llm.service';
import { OrchestrationEvent, isAbortError, throwIfAborted, withAbortSignal, withAgentContext } from './orchestration-events';

export interface PipelineResult {
  success: boolean;
  report?: CreditReport;
  error?: string;
  step?: string;
}

function modelLabel(agent: string): string {
  const cfg = AGENT_MODELS[agent];
  if (!cfg) return 'none';
  if (isLLMAvailable(cfg)) return `${cfg.provider}/${cfg.model}`;
  return `deterministic (${cfg.provider}/${cfg.model} — no key)`;
}

export async function run(
  rawData: Buffer | string,
  emit: (event: OrchestrationEvent) => void = () => undefined,
  signal?: AbortSignal,
): Promise<PipelineResult> {
  const modelsUsed: Record<string, string> = {};

  return withAbortSignal(signal, async () => {
    try {
      throwIfAborted();
      emit({ type: 'dispatch', agent: 'director', target: 'ingest', content: 'Parse and normalize source financial data' });
      const parsed: ParsedData = await execute('ingest', emit, () => ingestRun(rawData));
      modelsUsed.ingest = modelLabel('ingest');
      emit({ type: 'agent_output', agent: 'ingest', content: `Normalized profile: monthly income ${money(parsed.gross_monthly_income)}, debt payments ${money(parsed.total_monthly_debt_payments)}, outstanding credit ${money(parsed.total_outstanding_credit)}, expenses ${money(parsed.total_monthly_expenses)}.` });

      throwIfAborted();
      emit({ type: 'handoff', agent: 'ingest', target: 'analytics', content: 'Structured financial profile ready' });
      emit({ type: 'dispatch', agent: 'director', target: 'analytics', content: 'Calculate credit and cash-flow metrics' });
      const metrics: ComputedMetrics = await execute('analytics', emit, () => analyticsRun(parsed));
      modelsUsed.analytics = modelLabel('analytics');
      emit({ type: 'agent_output', agent: 'analytics', content: `Computed ratios: DTI ${percent(metrics.dti)}, utilization ${percent(metrics.utilization)}, cash-flow margin ${percent(metrics.cashFlowMargin)}, FICO ${Math.round(metrics.ficoScore || 0)}.` });

      throwIfAborted();
      emit({ type: 'handoff', agent: 'analytics', target: 'risk', content: 'Computed metrics ready for classification' });
      emit({ type: 'dispatch', agent: 'director', target: 'risk', content: 'Classify risk and recommend repayment terms' });
      const risk: RiskAssessment = await execute('risk', emit, () => riskRun(metrics));
      modelsUsed.risk = modelLabel('risk');
      emit({ type: 'agent_output', agent: 'risk', content: `Risk decision: ${risk.tier}, ${risk.repaymentDays}-day repayment window${risk.flagForManualReview ? ', manual review required' : ''}. ${risk.reasons.slice(0, 2).join(' ')}` });

      throwIfAborted();
      emit({ type: 'handoff', agent: 'risk', target: 'reporting', content: 'Risk decision ready for final report' });
      emit({ type: 'dispatch', agent: 'director', target: 'reporting', content: 'Compile the final credit recommendation' });
      const report: CreditReport = await execute('reporting', emit, () => reportingRun(parsed, metrics, risk));
      modelsUsed.reporting = modelLabel('reporting');
      report.report_metadata.models_used = modelsUsed;
      emit({ type: 'agent_output', agent: 'reporting', content: `Final recommendation prepared: ${report.risk_assessment.tier}, repayment terms ${report.risk_assessment.repayment_days} days, manual review ${report.risk_assessment.flag_for_manual_review ? 'required' : 'not required'}.` });

      return { success: true, report };
    } catch (err) {
      if (isAbortError(err)) {
        return { success: false, error: 'Stopped by user', step: 'aborted' };
      }
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Unknown pipeline error',
        step: 'pipeline',
      };
    }
  });
}

function money(value: number): string {
  return `$${Math.round(value || 0).toLocaleString()}`;
}

function percent(value: number): string {
  return `${Math.round((value || 0) * 100)}%`;
}

async function execute<T>(agent: string, emit: (event: OrchestrationEvent) => void, operation: () => Promise<T>): Promise<T> {
  const started = Date.now();
  emit({ type: 'agent_start', agent, model: modelLabel(agent) });
  try {
    const result = await withAgentContext(agent, emit, operation);
    emit({ type: 'agent_complete', agent, durationMs: Date.now() - started });
    return result;
  } catch (error) {
    emit({ type: 'error', agent, content: error instanceof Error ? error.message : 'Agent failed', durationMs: Date.now() - started });
    throw error;
  }
}
