// Reporting Agent
// Compiles the final credit report from all upstream agent outputs.
// Uses LLM when configured; falls back to deterministic formatting.

import { ParsedData } from '../ingest/types';
import { ComputedMetrics } from '../analytics/types';
import { RiskAssessment } from '../risk/types';
import { CreditReport } from './types';
import { AGENT_MODELS } from '../../config';
import { callLLM, isLLMAvailable } from '../../llm.service';
import { emitAgentEvent } from '../../orchestration-events';

export type { CreditReport };

const SYSTEM_PROMPT = `You are the Reporting Agent for RFM Credit Scoring. Compile the final credit report from all upstream outputs.

Output ONLY valid JSON matching this exact structure:
{
  "customer_summary": {
    "gross_monthly_income": number (rounded to 2 decimals),
    "total_monthly_debt_payments": number,
    "total_available_credit": number,
    "total_outstanding_credit": number,
    "total_monthly_expenses": number
  },
  "calculated_metrics": {
    "dti": string (e.g. "10.0%"),
    "utilization": string,
    "cash_flow_margin": string,
    "fico_score": number
  },
  "risk_assessment": {
    "tier": string,
    "repayment_days": number,
    "flag_for_manual_review": boolean,
    "reasons": string[]
  },
  "report_metadata": {
    "generated_at": string (ISO 8601),
    "pipeline_version": "1.0.0-mockup"
  }
}

Return ONLY the JSON object. Do not modify any values — pass them through as-is.`;

export async function run(
  parsed: ParsedData,
  metrics: ComputedMetrics,
  risk: RiskAssessment,
): Promise<CreditReport> {
  const config = AGENT_MODELS.reporting;

  if (isLLMAvailable(config)) {
    try {
      const response = await callLLM({
        systemPrompt: SYSTEM_PROMPT,
        userMessage: `Compile the final credit report from this data:\n\nCustomer Data: ${JSON.stringify(parsed)}\n\nMetrics: ${JSON.stringify(metrics)}\n\nRisk: ${JSON.stringify(risk)}`,
        config,
      });
      const json = JSON.parse(extractJSON(response));
      return {
        customer_summary: {
          gross_monthly_income: round2(Number(json.customer_summary?.gross_monthly_income ?? parsed.gross_monthly_income)),
          total_monthly_debt_payments: round2(Number(json.customer_summary?.total_monthly_debt_payments ?? parsed.total_monthly_debt_payments)),
          total_available_credit: round2(Number(json.customer_summary?.total_available_credit ?? parsed.total_available_credit)),
          total_outstanding_credit: round2(Number(json.customer_summary?.total_outstanding_credit ?? parsed.total_outstanding_credit)),
          total_monthly_expenses: round2(Number(json.customer_summary?.total_monthly_expenses ?? parsed.total_monthly_expenses)),
        },
        calculated_metrics: {
          dti: json.calculated_metrics?.dti ?? `${metrics.dti.toFixed(1)}%`,
          utilization: json.calculated_metrics?.utilization ?? `${metrics.utilization.toFixed(1)}%`,
          cash_flow_margin: json.calculated_metrics?.cash_flow_margin ?? `${metrics.cashFlowMargin.toFixed(1)}%`,
          fico_score: Number(json.calculated_metrics?.fico_score ?? metrics.ficoScore),
        },
        risk_assessment: {
          tier: json.risk_assessment?.tier ?? risk.tier,
          repayment_days: Number(json.risk_assessment?.repayment_days ?? risk.repaymentDays),
          flag_for_manual_review: Boolean(json.risk_assessment?.flag_for_manual_review ?? risk.flagForManualReview),
          reasons: json.risk_assessment?.reasons ?? risk.reasons,
        },
        report_metadata: {
          generated_at: new Date().toISOString(),
          pipeline_version: '1.0.0-mockup',
          models_used: {},
        },
      };
    } catch (error) {
      emitAgentEvent({ type: 'fallback', content: `Reporting model output was unusable: ${error instanceof Error ? error.message : 'unknown error'}` });
    }
  }

  return deterministic(parsed, metrics, risk);
}

function deterministic(parsed: ParsedData, metrics: ComputedMetrics, risk: RiskAssessment): CreditReport {
  return {
    customer_summary: {
      gross_monthly_income: round2(parsed.gross_monthly_income),
      total_monthly_debt_payments: round2(parsed.total_monthly_debt_payments),
      total_available_credit: round2(parsed.total_available_credit),
      total_outstanding_credit: round2(parsed.total_outstanding_credit),
      total_monthly_expenses: round2(parsed.total_monthly_expenses),
    },
    calculated_metrics: {
      dti: `${metrics.dti.toFixed(1)}%`,
      utilization: `${metrics.utilization.toFixed(1)}%`,
      cash_flow_margin: `${metrics.cashFlowMargin.toFixed(1)}%`,
      fico_score: metrics.ficoScore,
    },
    risk_assessment: {
      tier: risk.tier,
      repayment_days: risk.repaymentDays,
      flag_for_manual_review: risk.flagForManualReview,
      reasons: risk.reasons,
    },
    report_metadata: {
      generated_at: new Date().toISOString(),
      pipeline_version: '1.0.0-mockup',
      models_used: {},
    },
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractJSON(text: string): string {
  const match = text.match(/\{[\s\S]*\}/);
  return match ? match[0] : text;
}
