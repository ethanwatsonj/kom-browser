import { heuristicScore } from "./taste.ts";
import type { Community } from "./types.ts";

export function bestCaptureMatch(
  communities: Community[],
  page: { url: string; title: string; description: string },
): { community: Community; score: number } | null {
  let best: { community: Community; score: number } | null = null;
  for (const community of communities) {
    if (!community.captureEnabled) continue;
    const score = heuristicScore(community.taste, page.title, `${page.description} ${page.url}`);
    if (score < 0.34) continue;
    if (!best || score > best.score) best = { community, score };
  }
  return best;
}
