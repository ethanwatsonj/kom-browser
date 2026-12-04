export const CONFIDENCE_LEVELS = [1, 2, 3, 4, 5] as const;

export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];

export const DEFAULT_CONFIDENCE_LEVEL: ConfidenceLevel = 3;

export const CONFIDENCE_OPTIONS: {
  level: ConfidenceLevel;
  label: string;
  description: string;
}[] = [
  { level: 1, label: "Low", description: "Broad matches, more to review" },
  { level: 2, label: "Open", description: "Include moderate fits" },
  { level: 3, label: "Balanced", description: "Clear fits preferred" },
  { level: 4, label: "Selective", description: "Strong matches only" },
  { level: 5, label: "Strict", description: "Highest confidence only" },
];

/** Map a 0–1 score onto the 1–5 confidence scale. */
export function scoreToConfidence(score: number): ConfidenceLevel {
  if (!Number.isFinite(score) || score <= 0) return 1;
  if (score >= 1) return 5;
  return (Math.floor(score * 5) + 1) as ConfidenceLevel;
}

/** Minimum 0–1 score that maps to the given confidence level. */
export function minScoreForConfidence(level: ConfidenceLevel): number {
  return (level - 1) / 5;
}

export function resolveConfidenceLevel(value: string | number | null | undefined): ConfidenceLevel {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5) return n;
  return DEFAULT_CONFIDENCE_LEVEL;
}
