import { z } from "zod";
import { canonicalUrl } from "./canonical.ts";
import {
  COMMUNITY_TYPES,
  FEEDBACK_SIGNALS,
  ITEM_KINDS,
  SCHEDULES,
  SOURCE_KINDS,
  type Community,
  type Feedback,
  type Item,
  type Source,
  type TasteProfile,
} from "./types.ts";

const tasteSchema = z.object({
  about: z.string(),
  include: z.array(z.string()),
  exclude: z.array(z.string()),
  examples: z.array(z.string()),
});

const fileSchema = z.object({
  malo: z.literal(1),
  community: z.object({
    name: z.string().min(1),
    emoji: z.string().default(""),
    type: z.enum(COMMUNITY_TYPES),
    description: z.string(),
    taste: tasteSchema,
    schedule: z.enum(SCHEDULES),
    captureEnabled: z.boolean(),
    location: z.string().nullable(),
    profileText: z.string().nullable(),
  }),
  sources: z.array(
    z.object({
      kind: z.enum(SOURCE_KINDS),
      tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
      label: z.string(),
      config: z.record(z.string(), z.string()),
      confirmed: z.boolean(),
    }),
  ),
  items: z.array(
    z.object({
      url: z.string(),
      title: z.string(),
      summary: z.string(),
      kind: z.enum(ITEM_KINDS),
      foundAt: z.string(),
      score: z.number(),
      status: z.enum(["saved", "applied", "interested"]).nullable(),
      eventDate: z.string().nullable(),
      venue: z.string().nullable(),
      price: z.string().nullable(),
      sourceLabel: z.string().nullable(),
    }),
  ),
  feedback: z.array(
    z.object({
      url: z.string(),
      signal: z.enum(FEEDBACK_SIGNALS),
      dwellMs: z.number().nullable(),
      createdAt: z.string(),
    }),
  ),
});

export type CommunityFile = z.infer<typeof fileSchema>;

export function serializeCommunity(input: {
  community: Community;
  sources: Source[];
  items: Item[];
  feedback: Feedback[];
}): string {
  const labels = new Map(input.sources.map((source) => [source.id, source.label]));
  const file: CommunityFile = {
    malo: 1,
    community: {
      name: input.community.name,
      emoji: input.community.emoji,
      type: input.community.type,
      description: input.community.description,
      taste: input.community.taste,
      schedule: input.community.schedule,
      captureEnabled: input.community.captureEnabled,
      location: input.community.location,
      profileText: input.community.profileText,
    },
    sources: input.sources.map((source) => ({
      kind: source.kind,
      tier: source.tier,
      label: source.label,
      config: source.config,
      confirmed: source.confirmed,
    })),
    items: input.items.flatMap((item) => {
      const url = canonicalUrl(item.url);
      if (!url) return [];
      return [
        {
          url,
          title: item.title,
          summary: item.summary,
          kind: item.kind,
          foundAt: item.foundAt,
          score: item.score,
          status: item.status,
          eventDate: item.eventDate,
          venue: item.venue,
          price: item.price,
          sourceLabel: item.sourceId ? labels.get(item.sourceId) ?? null : null,
        },
      ];
    }),
    feedback: input.feedback.map((entry) => ({
      url: entry.url,
      signal: entry.signal,
      dwellMs: entry.dwellMs,
      createdAt: entry.createdAt,
    })),
  };
  return JSON.stringify(file, null, 2);
}

export function parseCommunityFile(raw: string): { ok: true; file: CommunityFile } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(raw) as unknown;
  } catch {
    return { ok: false, error: "That file is not JSON." };
  }
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) return { ok: false, error: "That file is not a Malo community." };
  return { ok: true, file: parsed.data };
}

export function tasteText(taste: TasteProfile): string {
  return [taste.about, ...taste.include, ...taste.examples].join(" ");
}
