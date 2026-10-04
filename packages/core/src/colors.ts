export const COMMUNITY_COLORS = ["neutral", "punch", "grape", "mango", "lime", "pool", "honey"] as const;
export type CommunityColor = (typeof COMMUNITY_COLORS)[number];

const SHADES = {
  neutral: { 50: "oklch(0.985 0 0)", 100: "oklch(0.97 0 0)", 500: "oklch(0.74 0 0)", 700: "oklch(0.48 0 0)" },
  punch: { 50: "oklch(0.96 0.045 8)", 100: "oklch(0.92 0.08 6)", 500: "oklch(0.66 0.22 358)", 700: "oklch(0.52 0.21 354)" },
  grape: { 50: "oklch(0.96 0.04 312)", 100: "oklch(0.92 0.075 308)", 500: "oklch(0.64 0.2 300)", 700: "oklch(0.49 0.2 296)" },
  mango: { 50: "oklch(0.965 0.05 60)", 100: "oklch(0.93 0.09 55)", 500: "oklch(0.74 0.17 44)", 700: "oklch(0.58 0.16 39)" },
  lime: { 50: "oklch(0.965 0.055 130)", 100: "oklch(0.93 0.1 126)", 500: "oklch(0.74 0.18 126)", 700: "oklch(0.54 0.15 133)" },
  pool: { 50: "oklch(0.965 0.04 205)", 100: "oklch(0.93 0.075 200)", 500: "oklch(0.7 0.145 192)", 700: "oklch(0.53 0.13 202)" },
  honey: { 50: "oklch(0.97 0.05 95)", 100: "oklch(0.94 0.09 90)", 500: "oklch(0.78 0.155 76)", 700: "oklch(0.6 0.14 66)" },
} as const;

export type CommunityShade = keyof (typeof SHADES)["punch"];

export function isCommunityColor(value: unknown): value is CommunityColor {
  return typeof value === "string" && (COMMUNITY_COLORS as readonly string[]).includes(value);
}

export function communityColor(value: unknown, fallback: CommunityColor = "neutral"): CommunityColor {
  return isCommunityColor(value) ? value : fallback;
}

export function randomCommunityColor(): CommunityColor {
  return COMMUNITY_COLORS[Math.floor(Math.random() * COMMUNITY_COLORS.length)] ?? "neutral";
}

export function resolveCommunityColor(value: unknown, existing?: string | null): CommunityColor {
  if (isCommunityColor(value)) return value;
  if (isCommunityColor(existing)) return existing;
  return "neutral";
}

export function communityShade(color: CommunityColor, step: CommunityShade): string {
  return SHADES[color][step];
}
