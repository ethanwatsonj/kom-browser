import type { Item } from "./types.ts";

function escapeIcs(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function icsWhen(value: string | null): { key: string; stamp: string } | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { key: "VALUE=DATE", stamp: value.replace(/-/g, "") };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return { key: "", stamp: date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "") };
}

export function toIcs(item: Pick<Item, "title" | "url" | "summary" | "eventDate" | "venue">): string {
  const when = icsWhen(item.eventDate);
  const start = when ? `DTSTART${when.key ? `;${when.key}` : ""}:${when.stamp}` : "DTSTART;VALUE=DATE:19700101";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//kommunity.com//Kom//EN",
    "BEGIN:VEVENT",
    `UID:${escapeIcs(item.url)}`,
    `SUMMARY:${escapeIcs(item.title)}`,
    `DESCRIPTION:${escapeIcs(item.summary)}`,
    `URL:${escapeIcs(item.url)}`,
    item.venue ? `LOCATION:${escapeIcs(item.venue)}` : "",
    start,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);
  return lines.join("\r\n");
}
