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

const personProfile =
  "This community follows public work from one person: posts, releases, talks, and interviews. It keeps their own site, newsletter, and release notes, and leaves out other people who only share a similar name.";

const eventsProfile =
  "This community looks for things to go to nearby: dated events with a venue and a link. Online-only webinars stay out unless the profile asks for them.";

export const TEMPLATES: CommunityTemplate[] = [
  {
    id: "person",
    type: "people",
    name: "",
    emoji: "🧑",
    color: "grape",
    description: personProfile,
    taste: {
      about: personProfile,
      include: ["Their own site, newsletter, and release notes"],
      exclude: ["Name collisions and other people with a similar name"],
      examples: [],
    },
    schedule: "daily",
    location: null,
    profileText: null,
    sources: [],
  },
  {
    id: "events",
    type: "connecting",
    name: "",
    emoji: "📍",
    color: "pool",
    description: eventsProfile,
    taste: {
      about: eventsProfile,
      include: ["Dated events with a venue and a link"],
      exclude: ["Online-only webinars unless the profile asks for them"],
      examples: [],
    },
    schedule: "daily",
    location: "",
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
