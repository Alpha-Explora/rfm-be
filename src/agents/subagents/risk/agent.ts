// Risk Agent
// Applies RFM business rules to classify applicant risk.
// Uses LLM when configured; falls back to deterministic rule engine.

import { ComputedMetrics } from '../analytics/types';
import { RiskAssessment } from './types';
import { AGENT_MODELS } from '../../config';
import { callLLM, isLLMAvailable } from '../../llm.service';
import { emitAgentEvent } from '../../orchestration-events';

export type { RiskAssessment };

const SYSTEM_PROMPT = `You are the Risk Agent for RFM Credit Scoring. Apply RFM's deterministic business rules to classify an applicant's risk tier and recommend repayment terms.

Input: DTI, Utilization, Cash Flow Margin, FICO Score.

Rules (in priority order):
1. LOW RISK: DTI < 30% AND Utilization < 30% AND Cash Flow Margin > 20% → repaymentDays: 60, flagForManualReview: false
2. HIGH RISK: DTI > 50% OR Utilization > 50% OR Cash Flow Margin < 10% → repaymentDays: 15, flagForManualReview: true
3. MEDIUM RISK (default): everything else → repaymentDays: 30, flagForManualReview: false

Output ONLY valid JSON:
{
  "tier": "Low Risk" | "Medium Risk" | "High Risk",
  "repaymentDays": number,
  "flagForManualReview": boolean,
  "reasons": string[]
}

Include a reason string for each condition that triggered the classification. Return ONLY the JSON object.`;

export async function run(metrics: ComputedMetrics): Promise<RiskAssessment> {
  const config = AGENT_MODELS.risk;

  if (isLLMAvailable(config)) {
    try {
      const response = await callLLM({
        systemPrompt: SYSTEM_PROMPT,
        userMessage: `Classify this applicant:\nDTI: ${metrics.dti.toFixed(1)}%\nUtilization: ${metrics.utilization.toFixed(1)}%\nCash Flow Margin: ${metrics.cashFlowMargin.toFixed(1)}%\nFICO Score: ${metrics.ficoScore}`,
        config,
      });
      const json = JSON.parse(extractJSON(response));
      return {
        tier: json.tier,
        repaymentDays: Number(json.repaymentDays),
        flagForManualReview: Boolean(json.flagForManualReview),
        reasons: Array.isArray(json.reasons) ? json.reasons : [],
      };
    } catch (error) {
      emitAgentEvent({ type: 'fallback', content: `Risk model output was unusable: ${error instanceof Error ? error.message : 'unknown error'}` });
    }
  }

  return deterministic(metrics);
}

function deterministic(metrics: ComputedMetrics): RiskAssessment {
  const { dti, utilization, cashFlowMargin } = metrics;

  if (dti < 30 && utilization < 30 && cashFlowMargin > 20) {
    return {
      tier: 'Low Risk',
      repaymentDays: 60,
      flagForManualReview: false,
      reasons: [
        `DTI (${dti.toFixed(1)}%) is below 30%`,
        `Utilization (${utilization.toFixed(1)}%) is below 30%`,
        `Cash Flow Margin (${cashFlowMargin.toFixed(1)}%) exceeds 20%`,
      ],
    };
  }

  if (dti > 50 || utilization > 50 || cashFlowMargin < 10) {
    const reasons: string[] = [];
    if (dti > 50) reasons.push(`DTI (${dti.toFixed(1)}%) exceeds 50%`);
    if (utilization > 50) reasons.push(`Utilization (${utilization.toFixed(1)}%) exceeds 50%`);
    if (cashFlowMargin < 10) reasons.push(`Cash Flow Margin (${cashFlowMargin.toFixed(1)}%) is below 10%`);
    return { tier: 'High Risk', repaymentDays: 15, flagForManualReview: true, reasons };
  }

  const reasons: string[] = [];
  if (dti >= 30 && dti <= 50) reasons.push(`DTI (${dti.toFixed(1)}%) is between 30-50%`);
  if (utilization >= 30 && utilization <= 50) reasons.push(`Utilization (${utilization.toFixed(1)}%) is between 30-50%`);
  if (reasons.length === 0) reasons.push('Does not meet Low or High Risk thresholds');
  return { tier: 'Medium Risk', repaymentDays: 30, flagForManualReview: false, reasons };
}

function extractJSON(text: string): string {
  const match = text.match(/\{[\s\S]*\}/);
  return match ? match[0] : text;
}
