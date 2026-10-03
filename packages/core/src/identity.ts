import { canonicalUrl } from "./canonical.ts";
import type { IdentityNode, SourceKind } from "./types.ts";

export type IdentitySource = {
  kind: SourceKind;
  label: string;
  config: Record<string, string>;
  automate: boolean;
  note: string;
};

export function sourcesFromIdentity(nodes: IdentityNode[]): IdentitySource[] {
  const sources: IdentitySource[] = [];
  for (const node of nodes) {
    if (node.platform === "x" || node.platform === "linkedin") {
      sources.push({
        kind: "rss",
        label: node.label || node.platform,
        config: { url: node.url },
        automate: false,
        note: node.platform === "linkedin" ? "LinkedIn is capture-only." : "Opt-in session reading is off. Capture this while browsing.",
      });
      continue;
    }
    if (node.platform === "github") {
      const repo = node.url.match(/github\.com\/([\w.-]+\/[\w.-]+)/)?.[1];
      if (repo && !["followers", "following", "stars"].includes(repo.split("/")[1] ?? "")) {
        sources.push({ kind: "github", label: repo, config: { repo }, automate: true, note: "GitHub releases." });
      } else {
        sources.push({ kind: "github", label: node.label || "GitHub", config: { repo: "" }, automate: false, note: "Add a specific owner/name repo to follow releases." });
      }
      continue;
    }
    if (node.platform === "substack") {
      let host = "";
      try {
        host = new URL(node.url).hostname;
      } catch {
        host = "";
      }
      const feed = host.endsWith("substack.com") ? `https://${host}/feed` : node.url;
      sources.push({ kind: "rss", label: node.label || "Substack", config: { url: canonicalUrl(feed) ?? feed }, automate: true, note: "Substack feed." });
      continue;
    }
    if (node.platform === "youtube") {
      const channel = node.url.match(/channel_id=([\w-]+)/)?.[1] ?? node.url.match(/\/channel\/([\w-]+)/)?.[1];
      if (!channel) {
        sources.push({ kind: "rss", label: "YouTube", config: { url: node.url }, automate: false, note: "Add a channel RSS url to collect uploads." });
      } else {
        sources.push({
          kind: "rss",
          label: "YouTube",
          config: { url: `https://www.youtube.com/feeds/videos.xml?channel_id=${channel}` },
          automate: true,
          note: "Channel uploads.",
        });
      }
      continue;
    }
    sources.push({
      kind: "rss",
      label: node.label || node.platform,
      config: { url: node.url },
      automate: true,
      note: "Look for a feed on this site during setup.",
    });
  }
  return sources;
}
