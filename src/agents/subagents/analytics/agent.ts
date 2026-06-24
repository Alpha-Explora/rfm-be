// Analytics Agent
// Takes parsed data and computes financial metrics.
// Uses LLM when configured; falls back to deterministic run_financial_math tool.

import { ParsedData } from '../ingest/types';
import { runFinancialMath } from './tools/run_financial_math';
import { ComputedMetrics } from './types';
import { AGENT_MODELS } from '../../config';
import { callLLM, isLLMAvailable } from '../../llm.service';
import { emitAgentEvent } from '../../orchestration-events';

export type { ComputedMetrics };

const SYSTEM_PROMPT = `You are the Analytics Agent for RFM Credit Scoring. Compute industry-standard credit metrics from the provided parsed customer data.

Output ONLY valid JSON:
{
  "dti": number (percentage),
  "utilization": number (percentage),
  "cashFlowMargin": number (percentage),
  "ficoScore": number (300-850)
}

Formulas:
1. DTI = (total_monthly_debt_payments / gross_monthly_income) * 100
2. Utilization = (total_outstanding_credit / total_available_credit) * 100
3. Cash Flow Margin = ((gross_monthly_income - total_monthly_expenses) / gross_monthly_income) * 100
4. FICO = (payment_history_score * 0.35) + ((100 - utilization) * 0.30) + (min(credit_age_years/20, 1) * 100 * 0.15) + (credit_mix_score * 0.10) + (max(0, 100 - min(recent_inquiries, 10) * 10) * 0.10). Then scale to 300-850: min(850, max(300, round((raw/100) * 550 + 300))).

Guard against division by zero (return 0). Return ONLY the JSON object, no markdown.`;

export async function run(data: ParsedData): Promise<ComputedMetrics> {
  const config = AGENT_MODELS.analytics;

  if (isLLMAvailable(config)) {
    try {
      const response = await callLLM({
        systemPrompt: SYSTEM_PROMPT,
        userMessage: `Compute credit metrics from this data:\n${JSON.stringify(data, null, 2)}`,
        config,
      });
      const json = JSON.parse(extractJSON(response));
      return { dti: Number(json.dti), utilization: Number(json.utilization), cashFlowMargin: Number(json.cashFlowMargin), ficoScore: Math.round(Number(json.ficoScore)) };
    } catch (error) {
      emitAgentEvent({ type: 'fallback', content: `Analytics model output was unusable: ${error instanceof Error ? error.message : 'unknown error'}` });
    }
  }

  return runFinancialMath(data);
}

function extractJSON(text: string): string {
  const match = text.match(/\{[\s\S]*\}/);
  return match ? match[0] : text;
}
