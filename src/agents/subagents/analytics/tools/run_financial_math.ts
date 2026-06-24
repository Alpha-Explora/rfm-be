// Tool: run_financial_math.ts
// Computes industry-standard credit metrics from parsed data

import { ParsedData } from '../../ingest/types';
import { ComputedMetrics } from '../types';

export const DESCRIPTION = `Compute DTI, Credit Utilization, Cash Flow Margin, and Estimated FICO-Style Score from parsed financial data using industry-standard formulas.`;

export function runFinancialMath(data: ParsedData): ComputedMetrics {
  const { gross_monthly_income, total_monthly_debt_payments, total_available_credit, total_outstanding_credit, total_monthly_expenses, payment_history_score, credit_age_years, credit_mix_score, recent_inquiries } = data;

  // Debt-to-Income Ratio (%)
  const dti = gross_monthly_income > 0
    ? (total_monthly_debt_payments / gross_monthly_income) * 100
    : 0;

  // Credit Utilization Ratio (%)
  const utilization = total_available_credit > 0
    ? (total_outstanding_credit / total_available_credit) * 100
    : 0;

  // Cash Flow Margin (%)
  const cashFlowMargin = gross_monthly_income > 0
    ? ((gross_monthly_income - total_monthly_expenses) / gross_monthly_income) * 100
    : 0;

  // Utilization Weight: invert utilization for scoring (lower utilization = higher score)
  const utilizationWeight = Math.max(0, 100 - utilization);

  // Credit Age Score: scale years to 0-100 (capped at 20 years)
  const creditAgeScore = Math.min(credit_age_years / 20, 1) * 100;

  // Inquiries Score: invert (fewer inquiries = higher score, cap at 10)
  const inquiriesScore = Math.max(0, 100 - (Math.min(recent_inquiries, 10) / 10) * 100);

  // Estimated FICO-Style Score (300-850)
  const ficoRaw =
    payment_history_score * 0.35 +
    utilizationWeight * 0.30 +
    creditAgeScore * 0.15 +
    credit_mix_score * 0.10 +
    inquiriesScore * 0.10;

  const ficoScore = Math.round(
    Math.min(850, Math.max(300, (ficoRaw / 100) * 550 + 300))
  );

  return { dti, utilization, cashFlowMargin, ficoScore };
}
