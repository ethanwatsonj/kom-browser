export type CostRates = {
  inputPerMillion: number;
  outputPerMillion: number;
};

export const DEFAULT_PER_RUN_USD = 2;
export const DEFAULT_MONTHLY_USD = 20;
export const ESTIMATED_SEARCH_USD = 0.001;

export function usageCost(inputTokens: number, outputTokens: number, rates: CostRates): number {
  return (inputTokens / 1_000_000) * rates.inputPerMillion + (outputTokens / 1_000_000) * rates.outputPerMillion;
}

export function remainingBudget(input: { perRunUsd: number; monthlyUsd: number; spentThisMonth: number }): number {
  return Math.max(0, Math.min(input.perRunUsd, input.monthlyUsd - input.spentThisMonth));
}

export class Budget {
  spent = 0;
  stopped = false;

  constructor(readonly capUsd: number) {}

  canSpend(reserve = 0): boolean {
    return !this.stopped && this.spent + reserve < this.capUsd;
  }

  charge(amount: number): void {
    this.spent += amount;
    if (this.spent >= this.capUsd) this.stopped = true;
  }
}
