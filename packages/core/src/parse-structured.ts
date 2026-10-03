import { canonicalUrl } from "./canonical.ts";
import { clip } from "./text.ts";
import type { Candidate, ItemKind } from "./types.ts";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function candidate(
  sourceId: string,
  kind: ItemKind,
  url: string,
  title: string,
  summary: string,
  extra: Partial<Pick<Candidate, "eventDate" | "venue" | "price">> = {},
): Candidate | null {
  const canonical = canonicalUrl(url);
  if (!canonical || !title) return null;
  return {
    url: canonical,
    title: clip(title, 180),
    summary: clip(summary, 500),
    kind,
    sourceId,
    eventDate: extra.eventDate ?? null,
    venue: extra.venue ?? null,
    price: extra.price ?? null,
  };
}

export function parseGithubReleases(payload: unknown, sourceId: string): Candidate[] {
  return asArray(payload).flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const item = candidate(
      sourceId,
      "release",
      str(record.html_url),
      str(record.name) || str(record.tag_name),
      str(record.body),
    );
    return item ? [item] : [];
  });
}

export function parseGreenhouse(payload: unknown, sourceId: string): Candidate[] {
  const jobs = asArray(asRecord(payload)?.jobs);
  return jobs.flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const location = str(asRecord(record.location)?.name);
    const item = candidate(sourceId, "job", str(record.absolute_url), str(record.title), location);
    return item ? [item] : [];
  });
}

export function parseLever(payload: unknown, sourceId: string): Candidate[] {
  return asArray(payload).flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const location = str(asRecord(record.categories)?.location);
    const item = candidate(
      sourceId,
      "job",
      str(record.hostedUrl),
      str(record.text),
      str(record.descriptionPlain) || location,
    );
    return item ? [item] : [];
  });
}

export function parseAshby(payload: unknown, sourceId: string): Candidate[] {
  const jobs = asArray(asRecord(payload)?.jobs);
  return jobs.flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const item = candidate(
      sourceId,
      "job",
      str(record.jobUrl),
      str(record.title),
      str(record.descriptionPlain) || str(record.location),
    );
    return item ? [item] : [];
  });
}

export function parseTicketmaster(payload: unknown, sourceId: string): Candidate[] {
  const events = asArray(asRecord(asRecord(payload)?._embedded)?.events);
  return events.flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const dates = asRecord(asRecord(record.dates)?.start);
    const venue = asRecord(asArray(asRecord(record._embedded)?.venues)[0]);
    const price = asRecord(asArray(record.priceRanges)[0]);
    const min = typeof price?.min === "number" ? String(price.min) : "";
    const max = typeof price?.max === "number" ? String(price.max) : "";
    const item = candidate(sourceId, "event", str(record.url), str(record.name), str(venue?.name), {
      eventDate: str(dates?.dateTime) || str(dates?.localDate) || null,
      venue: str(venue?.name) || null,
      price: min && max ? `${min}–${max}` : min || null,
    });
    return item ? [item] : [];
  });
}

export function parseBandsintown(payload: unknown, sourceId: string): Candidate[] {
  return asArray(payload).flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const venue = asRecord(record.venue);
    const lineup = asArray(record.lineup).map(str).filter(Boolean).join(", ");
    const item = candidate(sourceId, "event", str(record.url), lineup || str(venue?.name) || "Event", str(venue?.city), {
      eventDate: str(record.datetime) || null,
      venue: str(venue?.name) || null,
      price: null,
    });
    return item ? [item] : [];
  });
}

export function parseSongkick(payload: unknown, sourceId: string): Candidate[] {
  const events = asArray(asRecord(asRecord(asRecord(payload)?.resultsPage)?.results)?.event);
  return events.flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const venue = asRecord(record.venue);
    const start = asRecord(record.start);
    const item = candidate(sourceId, "event", str(record.uri), str(record.displayName), str(venue?.displayName), {
      eventDate: str(start?.date) || null,
      venue: str(venue?.displayName) || null,
      price: null,
    });
    return item ? [item] : [];
  });
}

export function parseJsonLd(html: string, sourceId: string, pageUrl: string): Candidate[] {
  const blocks = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  const found: Candidate[] = [];
  for (const block of blocks) {
    const body = block.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "");
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue;
    }
    const nodes = Array.isArray(parsed) ? parsed : [parsed];
    for (const node of nodes) {
      const record = asRecord(node);
      if (!record) continue;
      const type = str(record["@type"]).toLowerCase();
      const url = str(record.url) || pageUrl;
      if (type === "event") {
        const location = asRecord(record.location);
        const item = candidate(sourceId, "event", url, str(record.name), str(record.description), {
          eventDate: str(record.startDate) || null,
          venue: str(location?.name) || null,
          price: null,
        });
        if (item) found.push(item);
      } else if (type === "article" || type === "blogposting") {
        const item = candidate(sourceId, "article", url, str(record.headline) || str(record.name), str(record.description));
        if (item) found.push(item);
      }
    }
  }
  return found;
}
