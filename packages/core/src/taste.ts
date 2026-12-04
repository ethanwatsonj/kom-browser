import { clamp, hashString, tokens } from "./text.ts";
import type { Block, Community, Feedback, Item, ItemKind, TasteProfile } from "./types.ts";

const DIM = 64;

export function embed(text: string): number[] {
  const vector = new Array<number>(DIM).fill(0);
  for (const token of tokens(text)) {
    vector[hashString(token) % DIM] += 1;
  }
  const norm = Math.hypot(...vector);
  if (norm === 0) return vector;
  return vector.map((value) => value / norm);
}

export function cosine(a: number[], b: number[]): number {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) sum += a[i] * b[i];
  return sum;
}

const JOB_BOARD_HOST_MARKERS = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "wellfound.com",
  "workatastartup.com",
];
const ROLE_NOISE = /\b(job|jobs|applications?|openings?|roles?|hiring|careers?|listings?|board|boards)\b/g;
const HIRING_SIGNAL =
  /\b(hirings?|jobs?|openings?|apply|careers?|we['\u2019]?re hiring|join (our|the) team|job board|posting)\b/i;
const FUNDING_LISTICLE =
  /\b(funding rounds?|raised \$?\d|series [a-e] funding|startups to watch|investor matching|who['\u2019]?s writing checks|devtools funding|best .+ startups)\b/i;
const JOB_BOARD_SCORE_FLOOR = 0.72;
const ROLE_MATCH_SCORE_FLOOR = 0.55;
const ROLE_MISMATCH_SCORE_CAP = 0.25;
const FUNDING_LISTICLE_PENALTY = 0.35;
/** Shared modifiers that must not satisfy a role match on their own (e.g. "product" in Product Manager). */
const ROLE_MODIFIERS = new Set([
  "associate",
  "founding",
  "growth",
  "junior",
  "lead",
  "platform",
  "principal",
  "product",
  "senior",
  "staff",
]);
/** Close title-family aliases for distinctive role heads. */
const ROLE_HEAD_ALIASES: Record<string, string[]> = {
  designer: [
    "designer",
    "ux designer",
    "ui designer",
    "product designer",
    "visual designer",
    "interaction designer",
    "design systems",
  ],
};

export function isPublicJobBoardUrl(url: string): boolean {
  let hostname = "";
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return JOB_BOARD_HOST_MARKERS.some((marker) => hostname === marker || hostname.endsWith(`.${marker}`));
}

export function looksLikeJobListing(url: string, title: string, summary: string): boolean {
  if (isPublicJobBoardUrl(url)) return true;
  return HIRING_SIGNAL.test(`${url} ${title} ${summary}`);
}

export function fundingListiclePenalty(title: string, summary: string): number {
  return FUNDING_LISTICLE.test(`${title} ${summary}`) ? FUNDING_LISTICLE_PENALTY : 0;
}

export function roleTokensFromCommunity(community: Pick<Community, "name" | "taste">): string[] {
  const fromName = tokens(community.name.toLowerCase().replace(ROLE_NOISE, " "));
  if (fromName.length > 0) return fromName;
  return [...new Set(community.taste.include.flatMap((line) => tokens(line)))];
}

export function matchesCommunityRole(
  community: Pick<Community, "name" | "taste">,
  title: string,
  summary: string,
): boolean {
  const wanted = roleTokensFromCommunity(community);
  if (wanted.length === 0) return false;
  const haystack = `${title} ${summary}`.toLowerCase();
  const required = wanted.filter((token) => !ROLE_MODIFIERS.has(token));
  const need = required.length > 0 ? required : wanted;
  return need.every((token) => roleTokenSatisfied(token, haystack));
}

function roleTokenSatisfied(token: string, haystack: string): boolean {
  const aliases = ROLE_HEAD_ALIASES[token];
  if (aliases) return aliases.some((alias) => haystack.includes(alias));
  return haystack.includes(token);
}

/** Enforce title-family matching for real job listings (not every project-default "job" kind). */
export function shouldEnforceCommunityRole(
  community: Pick<Community, "type" | "name" | "taste">,
  item: Pick<Item, "url" | "kind" | "title" | "summary">,
): boolean {
  if (community.type !== "project") return false;
  if (roleTokensFromCommunity(community).length === 0) return false;
  // Project sources default kind to "job"; require hiring/ATS signals before enforcing title family.
  return looksLikeJobListing(item.url, item.title, item.summary);
}

/** Cap scores for job titles that miss the community role family. */
export function applyRoleMismatchCap(
  community: Pick<Community, "type" | "name" | "taste">,
  item: Pick<Item, "url" | "kind" | "title" | "summary" | "score">,
): number {
  if (!shouldEnforceCommunityRole(community, item)) return item.score;
  if (matchesCommunityRole(community, item.title, item.summary)) return item.score;
  return Math.min(item.score, ROLE_MISMATCH_SCORE_CAP);
}

export function applyJobBoardScoreFloor(
  community: Pick<Community, "type" | "name" | "taste">,
  item: Pick<Item, "url" | "title" | "summary" | "score">,
): number {
  if (community.type !== "project") return item.score;
  if (!isPublicJobBoardUrl(item.url)) return item.score;
  if (!matchesCommunityRole(community, item.title, item.summary)) return item.score;
  return Math.max(item.score, JOB_BOARD_SCORE_FLOOR);
}

/** Prefer plausible role listings for project spaces; skip funding blogs and listicles. */
export function applyRelevanceScoreFloor(
  community: Pick<Community, "type" | "name" | "taste">,
  item: Pick<Item, "url" | "title" | "summary" | "score">,
): number {
  let score = applyJobBoardScoreFloor(community, item);
  if (community.type !== "project") return score;
  score = Math.max(0, score - fundingListiclePenalty(item.title, item.summary));
  if (!matchesCommunityRole(community, item.title, item.summary)) return score;
  if (!looksLikeJobListing(item.url, item.title, item.summary)) return score;
  return Math.max(score, ROLE_MATCH_SCORE_FLOOR);
}

export function heuristicScore(taste: TasteProfile, title: string, summary: string): number {
  const haystack = `${title} ${summary}`.toLowerCase();
  const about = taste.about.trim();
  const lead = about.split(/(?<=[.!?])\s+/).find((part) => tokens(part).length > 0) ?? about;
  const wanted = [...new Set([...tokens(lead), ...taste.include.flatMap((line) => tokens(line))])];
  let hits = 0;
  for (const token of wanted) {
    if (haystack.includes(token)) hits += 1;
  }
  let score = wanted.length === 0 ? 0.45 : hits / wanted.length;
  for (const line of taste.exclude) {
    for (const token of tokens(line)) {
      if (haystack.includes(token)) score -= 0.2;
    }
  }
  for (const example of taste.examples) {
    try {
      const host = new URL(example).hostname.replace(/^www\./, "");
      if (haystack.includes(host.split(".")[0] ?? "")) score += 0.05;
    } catch {
      // Examples are free text as well as URLs.
    }
  }
  return clamp(score, 0, 1);
}

export function jobMatchScore(profileText: string | null, item: Pick<Item, "title" | "summary" | "kind">): number {
  if (!profileText || item.kind !== "job") return 0;
  const wanted = [...new Set(tokens(profileText))];
  if (wanted.length === 0) return 0;
  const haystack = `${item.title} ${item.summary}`.toLowerCase();
  const hits = wanted.filter((token) => haystack.includes(token)).length;
  return hits / wanted.length;
}

function meanVector(vectors: number[][]): number[] {
  const mean = new Array<number>(DIM).fill(0);
  if (vectors.length === 0) return mean;
  for (const vector of vectors) {
    for (let i = 0; i < DIM; i++) mean[i] += vector[i] ?? 0;
  }
  for (let i = 0; i < DIM; i++) mean[i] /= vectors.length;
  const norm = Math.hypot(...mean);
  if (norm === 0) return mean;
  return mean.map((value) => value / norm);
}

export function displayScore(
  item: Item,
  feedback: Feedback[],
  community: Pick<Community, "profileText">,
  items: Item[],
): number {
  let score = item.score;
  const mine = feedback.filter((entry) => entry.itemId === item.id || entry.url === item.url);
  if (mine.some((entry) => entry.signal === "like" || entry.signal === "save")) score += 0.35;
  if (mine.some((entry) => entry.signal === "dislike" || entry.signal === "skip")) score -= 0.35;
  if (mine.some((entry) => entry.signal === "dwell" && (entry.dwellMs ?? 0) >= 15_000)) score += 0.1;
  score += 0.15 * jobMatchScore(community.profileText, item);

  const liked = feedback.filter((entry) => entry.signal === "like" || entry.signal === "save");
  if (liked.length > 0) {
    const vectors = liked.map((entry) => {
      const match = items.find((candidate) => candidate.id === entry.itemId || candidate.url === entry.url);
      return embed(match ? `${match.title} ${match.summary}` : entry.url);
    });
    const similarity = cosine(embed(`${item.title} ${item.summary}`), meanVector(vectors));
    score += 0.25 * Math.max(0, similarity);
  }
  return clamp(score, 0, 1);
}

const KIND_ORDER: ItemKind[] = [
  "portfolio",
  "case_study",
  "job",
  "event",
  "release",
  "post",
  "talk",
  "article",
  "tweet",
];

export function offThePage(url: string, feedback: Feedback[], blocks: Pick<Block, "kind" | "url">[]): boolean {
  if (feedback.some((entry) => entry.signal === "skip" && entry.url === url)) return true;
  return blocks.some((block) => (block.kind === "website" || block.kind === "clip") && block.url === url);
}

export function rankItems(items: Item[], feedback: Feedback[], community: Pick<Community, "profileText">): Item[] {
  return items
    .map((item) => ({ item, rank: displayScore(item, feedback, community, items) }))
    .filter((entry) => entry.rank > 0.3)
    .sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      const kind = KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind);
      if (kind !== 0) return kind;
      return b.item.foundAt.localeCompare(a.item.foundAt);
    })
    .map((entry) => ({ ...entry.item, score: Number(entry.rank.toFixed(4)) }));
}

export function upcomingEvents(items: Item[], now: Date, withinDays = 7): Item[] {
  const start = now.getTime();
  const end = start + withinDays * 24 * 60 * 60 * 1000;
  return items
    .filter((item) => item.kind === "event" && item.eventDate)
    .filter((item) => {
      const time = Date.parse(item.eventDate ?? "");
      return Number.isFinite(time) && time >= start - 12 * 60 * 60 * 1000 && time <= end;
    })
    .sort((a, b) => (a.eventDate ?? "").localeCompare(b.eventDate ?? ""));
}

export function isDue(lastRunAt: string | null, schedule: Community["schedule"], now: Date): boolean {
  if (schedule === "manual") return false;
  if (!lastRunAt) return true;
  const elapsed = now.getTime() - Date.parse(lastRunAt);
  if (!Number.isFinite(elapsed)) return true;
  const hours = schedule === "weekly" ? 24 * 6 : 20;
  return elapsed >= hours * 60 * 60 * 1000;
}
