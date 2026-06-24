export interface RiskAssessment {
  tier: 'Low Risk' | 'Medium Risk' | 'High Risk';
  repaymentDays: number;
  flagForManualReview: boolean;
  reasons: string[];
}
