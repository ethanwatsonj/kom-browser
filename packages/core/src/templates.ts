import type { CommunityColor } from "./colors.ts";
import type { CommunityType, Schedule, TasteProfile } from "./types.ts";

export type TemplateSource = {
  kind: "rss" | "search";
  label: string;
  config: Record<string, string>;
};

export type CommunityTemplate = {
  id: string;
  type: CommunityType;
  name: string;
  emoji: string;
  color: CommunityColor;
  description: string;
  taste: TasteProfile;
  schedule: Schedule;
  location: string | null;
  profileText: string | null;
  sources: TemplateSource[];
};

const communityProfileText =
  "This community looks for public pages that belong here. It keeps the work, writing, and links that match what it is about, and leaves out unrelated pages.";

export const TEMPLATES: CommunityTemplate[] = [
  {
    id: "community",
    type: "project",
    name: "",
    emoji: "✨",
    color: "neutral",
    description: communityProfileText,
    taste: {
      about: communityProfileText,
      include: [],
      exclude: [],
      examples: [],
    },
    schedule: "daily",
    location: null,
    profileText: null,
    sources: [],
  },
];

export function templateById(id: string): CommunityTemplate | undefined {
  return TEMPLATES.find((template) => template.id === id);
}

const LEGACY_NAMES = ["Portfolios I like", "Job search"];
const LEGACY_QUERIES = [
  "design engineer portfolio interface craft -dribbble -behance",
  "personal website product designer case study interaction",
];
const LEGACY_URLS = ["https://sidebar.io/feed.xml"];
const LEGACY_SIMILAR = ["https://rauno.me"];

const BAKED_QUERIES = new Set([
  ...TEMPLATES.flatMap((template) => template.sources.flatMap((source) => (source.config.query ? [source.config.query] : []))),
  ...LEGACY_QUERIES,
]);
const BAKED_URLS = new Set([
  ...TEMPLATES.flatMap((template) => template.sources.flatMap((source) => (source.config.url ? [source.config.url] : []))),
  ...LEGACY_URLS,
]);
const BAKED_SIMILAR = new Set([
  ...TEMPLATES.flatMap((template) => template.sources.flatMap((source) => (source.config.similarTo ? [source.config.similarTo] : []))),
  ...LEGACY_SIMILAR,
]);

export function isTemplateCommunityName(name: string): boolean {
  const trimmed = name.trim().toLowerCase();
  if (!trimmed) return false;
  return (
    TEMPLATES.some((template) => template.name.trim().toLowerCase() === trimmed) ||
    LEGACY_NAMES.some((legacy) => legacy.toLowerCase() === trimmed)
  );
}

export function isBakedSource(source: { config: Record<string, string> }): boolean {
  if (source.config.query && BAKED_QUERIES.has(source.config.query)) return true;
  if (source.config.url && BAKED_URLS.has(source.config.url)) return true;
  if (source.config.similarTo && BAKED_SIMILAR.has(source.config.similarTo)) return true;
  return false;
}
