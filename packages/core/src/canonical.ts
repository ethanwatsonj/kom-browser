const TRACKING = new Set(["ref", "fbclid", "gclid"]);

export function canonicalUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.protocol = "https:";
  url.hostname = url.hostname.toLowerCase();
  url.hash = "";
  const kept = new URLSearchParams();
  for (const [key, value] of url.searchParams) {
    if (key.toLowerCase().startsWith("utm_") || TRACKING.has(key.toLowerCase())) continue;
    kept.append(key, value);
  }
  url.search = kept.toString() ? `?${kept.toString()}` : "";
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/, "");
  }
  const href = url.toString();
  if (url.pathname === "/" && href.endsWith("/")) return href.slice(0, -1);
  return href;
}

export function normalizeAddress(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  if (/^[\w.-]+\.[a-z]{2,}([/:?#]|$)/i.test(trimmed)) return `https://${trimmed}`;
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

export function hostnameOf(input: string): string | null {
  const canonical = canonicalUrl(input);
  if (!canonical) return null;
  return new URL(canonical).hostname;
}

export function dedupeCandidates<T extends { url: string; sourceId: string; summary: string; title: string }>(
  items: T[],
): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    const url = canonicalUrl(item.url);
    if (!url) continue;
    const next = { ...item, url };
    const prev = map.get(url);
    if (!prev) {
      map.set(url, next);
      continue;
    }
    if (next.summary.length > prev.summary.length) prev.summary = next.summary;
    if (prev.title === prev.url && next.title) prev.title = next.title;
  }
  return [...map.values()];
}
