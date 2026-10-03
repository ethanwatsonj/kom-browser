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
  description: string;
  taste: TasteProfile;
  schedule: Schedule;
  location: string | null;
  profileText: string | null;
  sources: TemplateSource[];
};

const portfoliosTaste: TasteProfile = {
  about:
    "Personal sites of people who design and build software interfaces, and who publish that work on their own domain.",
  include: [
    "A person's own site, or a project page on it",
    "A case study of interface work on a personal domain",
    "An essay on interface craft, motion, or product design judgment",
  ],
  exclude: [
    "Dribbble, Behance, and award galleries",
    "Best-of listicles and template shops",
    "Agency homepages, courses, job posts, and coding tutorials",
  ],
  examples: ["https://rauno.me", "https://emilkowal.ski", "https://paco.me", "https://brianlovin.com", "https://joshpuckett.me"],
};

export const TEMPLATES: CommunityTemplate[] = [
  {
    id: "person",
    type: "people",
    name: "",
    emoji: "🧑",
    description: "Public work from one person.",
    taste: {
      about: "Posts, releases, talks, and interviews from this person.",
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
    id: "portfolios",
    type: "project",
    name: "Portfolios I like",
    emoji: "✨",
    description: "Personal sites of people who design and build software interfaces.",
    taste: portfoliosTaste,
    schedule: "daily",
    location: null,
    profileText: null,
    sources: [
      { kind: "search", label: "Design engineer portfolios", config: { query: "design engineer portfolio interface craft -dribbble -behance" } },
      { kind: "search", label: "Product design case studies", config: { query: "personal website product designer case study interaction" } },
      { kind: "search", label: "Similar to Rauno", config: { similarTo: "https://rauno.me" } },
      { kind: "rss", label: "Sidebar", config: { url: "https://sidebar.io/feed.xml" } },
    ],
  },
  {
    id: "jobs",
    type: "project",
    name: "Job search",
    emoji: "💼",
    description: "Roles that match a profile, from public job boards.",
    taste: {
      about: "Product design roles at software companies.",
      include: ["Product designer and design engineer roles"],
      exclude: ["Unrelated contract marketplaces and staffing agencies"],
      examples: [],
    },
    schedule: "daily",
    location: null,
    profileText: "",
    sources: [],
  },
  {
    id: "events",
    type: "connecting",
    name: "",
    emoji: "📍",
    description: "Things to go to nearby.",
    taste: {
      about: "Local events that match this taste.",
      include: ["Dated events with a venue and a link"],
      exclude: ["Online-only webinars unless the description asks for them"],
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
