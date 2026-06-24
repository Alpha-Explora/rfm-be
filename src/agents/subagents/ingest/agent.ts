// Ingestion Agent
// Reads raw uploaded data and converts it into structured ParsedData.
// Uses LLM when configured; falls back to deterministic parse_excel tool.

import { parseExcel } from './tools/parse_excel';
import { ParsedData } from './types';
import { AGENT_MODELS } from '../../config';
import { callLLM, isLLMAvailable } from '../../llm.service';
import { emitAgentEvent } from '../../orchestration-events';

export type { ParsedData };

const SYSTEM_PROMPT = `You are the Ingestion Agent for RFM Credit Scoring. Your sole responsibility is to receive raw financial data (JSON, CSV, or text) and parse it into a standardized JSON format.

Output ONLY valid JSON with these fields (use 0 for missing fields):
{
  "gross_monthly_income": number,
  "total_monthly_debt_payments": number,
  "total_available_credit": number,
  "total_outstanding_credit": number,
  "total_monthly_expenses": number,
  "payment_history_score": number (0-100),
  "credit_age_years": number,
  "credit_mix_score": number (0-100),
  "recent_inquiries": number
}

Rules:
- If a field is missing, use 0.
- Normalize annual income to monthly by dividing by 12 if over 1,000,000.
- Flag negative values by setting them to 0.
- Map common field name variations (e.g. "person_income" → gross_monthly_income).
- Return ONLY the JSON object, no markdown, no explanation.`;

export async function run(data: Buffer | string): Promise<ParsedData> {
  const config = AGENT_MODELS.ingest;

  if (isLLMAvailable(config)) {
    try {
      const raw = typeof data === 'string' ? data : data.toString('utf-8');
      const response = await callLLM({
        systemPrompt: SYSTEM_PROMPT,
        userMessage: `Parse this financial data into the standardized JSON format:\n\n${raw}`,
        config,
      });
      const json = JSON.parse(extractJSON(response));
      return parseExcel(JSON.stringify(json)); // normalize via existing tool
    } catch (error) {
      emitAgentEvent({ type: 'fallback', content: `Ingestion model output was unusable: ${error instanceof Error ? error.message : 'unknown error'}` });
    }
  }

  return parseExcel(data);
}

function extractJSON(text: string): string {
  const match = text.match(/\{[\s\S]*\}/);
  return match ? match[0] : text;
}
