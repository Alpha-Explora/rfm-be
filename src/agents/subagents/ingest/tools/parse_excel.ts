// Tool: parse_excel.ts
// Parses uploaded file content (JSON or CSV) into standardized ParsedData format

import { ParsedData } from '../types';

export const DESCRIPTION = `Parse raw financial data from uploaded files (JSON, CSV, or Excel buffer) into a standardized ParsedData format with income, debt, credit, and expense fields.`;

export async function parseExcel(rawInput: Buffer | string): Promise<ParsedData> {
  const raw = typeof rawInput === 'string' ? rawInput : rawInput.toString('utf-8');

  let record: Record<string, unknown>;

  // Try JSON first, fall back to CSV
  try {
    record = JSON.parse(raw);
  } catch {
    record = parseCSV(raw);
  }

  return normalize(flattenRecord(record));
}

function parseCSV(csv: string): Record<string, unknown> {
  const lines = csv.trim().split('\n');
  if (lines.length < 2) return {};

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const values = lines[1].split(',').map((v) => v.trim());

  const record: Record<string, unknown> = {};
  headers.forEach((h, i) => {
    const num = parseFloat(values[i]);
    record[h] = isNaN(num) ? values[i] : num;
  });
  return record;
}

function normalize(record: Record<string, unknown>): ParsedData {
  const get = (keys: string[]): number => {
    for (const k of keys) {
      const v = record[k];
      if (typeof v === 'number') return v;
      if (typeof v === 'string') {
        const n = parseFloat(v);
        if (!isNaN(n)) return n;
      }
    }
    for (const [field, v] of Object.entries(record)) {
      if (!keys.some((k) => field === k || field.endsWith(`_${k}`))) continue;
      if (typeof v === 'number') return v;
      if (typeof v === 'string') {
        const n = parseFloat(v.replace(/[$,%]/g, ''));
        if (!isNaN(n)) return n;
      }
    }
    return 0;
  };

  const income = get(['gross_monthly_income', 'person_income', 'monthly_income', 'income', 'annual_income']);
  const normalizedIncome = income > 1000000 ? income / 12 : income;

  return {
    gross_monthly_income: Math.max(0, normalizedIncome),
    total_monthly_debt_payments: Math.max(0, get(['total_monthly_debt_payments', 'loan_amnt', 'monthly_debt', 'debt_payments'])),
    total_available_credit: Math.max(0, get(['total_available_credit', 'credit_limit', 'available_credit'])),
    total_outstanding_credit: Math.max(0, get(['total_outstanding_credit', 'outstanding_balance', 'current_balance', 'loan_amnt'])),
    total_monthly_expenses: Math.max(0, get(['total_monthly_expenses', 'monthly_expenses', 'expenses'])),
    payment_history_score: clamp(get(['payment_history_score', 'payment_history', 'cb_person_default_on_file']), 0, 100),
    credit_age_years: Math.max(0, get(['credit_age_years', 'credit_age', 'credit_history_length'])),
    credit_mix_score: clamp(get(['credit_mix_score', 'credit_mix']), 0, 100),
    recent_inquiries: Math.max(0, get(['recent_inquiries', 'inquiries', 'credit_inquiries'])),
  };
}

function flattenRecord(value: unknown, prefix = '', output: Record<string, unknown> = {}): Record<string, unknown> {
  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenRecord(item, `${prefix}${index}_`, output));
    return output;
  }

  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      const normalizedKey = key.trim().toLowerCase().replace(/\s+/g, '_');
      if (!prefix && typeof nested !== 'object') output[normalizedKey] = nested;
      flattenRecord(nested, `${prefix}${normalizedKey}_`, output);
      if (typeof nested !== 'object') output[normalizedKey] ??= nested;
    }
    return output;
  }

  if (typeof value === 'string') {
    Object.assign(output, extractFinancialFieldsFromText(value));
  }

  if (prefix) {
    output[prefix.replace(/_$/, '')] = value;
  }
  return output;
}

function extractFinancialFieldsFromText(text: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};

  try {
    Object.assign(fields, flattenRecord(JSON.parse(text)));
  } catch {
    // non-JSON document text is expected
  }

  try {
    Object.assign(fields, parseCSV(text));
  } catch {
    // non-CSV document text is expected
  }

  const aliases = [
    'gross_monthly_income',
    'monthly_income',
    'annual_income',
    'total_monthly_debt_payments',
    'monthly_debt',
    'total_available_credit',
    'available_credit',
    'total_outstanding_credit',
    'outstanding_balance',
    'total_monthly_expenses',
    'monthly_expenses',
    'fico_score',
    'payment_history_score',
    'credit_age_years',
    'credit_mix_score',
    'recent_inquiries',
  ];

  for (const alias of aliases) {
    const label = alias.replace(/_/g, '[\\s_-]*');
    const match = text.match(new RegExp(`${label}\\s*[:=,]\\s*\\$?(-?[\\d,.]+)`, 'i'));
    if (match?.[1]) fields[alias] = Number(match[1].replace(/,/g, ''));
  }

  return fields;
}

function clamp(val: number, min: number, max: number): number {
  if (val > 1 && val <= max) return val;
  if (val <= 1 && val >= 0) return val * 100;
  return Math.max(min, Math.min(max, val));
}
