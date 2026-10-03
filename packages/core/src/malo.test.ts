import assert from "node:assert/strict";
import test from "node:test";
import { Budget, remainingBudget } from "./cost.ts";
import { canonicalUrl } from "./canonical.ts";
import { captureAllowed, isAutomationBlocked, isSensitiveUrl } from "./privacy.ts";
import { parseCommunityFile, serializeCommunity } from "./community-file.ts";
import { toIcs } from "./ics.ts";
import { sourcesFromIdentity } from "./identity.ts";
import { parseFeed } from "./parse-feed.ts";
import { parseGithubReleases, parseGreenhouse, parseJsonLd } from "./parse-structured.ts";
import { displayScore, isDue, rankItems, upcomingEvents } from "./taste.ts";
import { sweepCommunity } from "./agent.ts";
import { emptyTaste, tierFor, type Community, type Feedback, type Item, type Source } from "./types.ts";

test("canonical urls drop tracking and trailing slashes", () => {
  assert.equal(
    canonicalUrl("http://Rauno.me/projects/?utm_source=x&ref=1&id=2#top"),
    "https://rauno.me/projects?id=2",
  );
  assert.equal(canonicalUrl("https://rauno.me/"), "https://rauno.me");
  assert.equal(canonicalUrl("not a url"), null);
});

test("sensitive and logged-in hosts are refused", () => {
  assert.equal(isSensitiveUrl("https://www.chase.com/account"), true);
  assert.equal(isSensitiveUrl("https://mail.google.com/mail"), true);
  assert.equal(isSensitiveUrl("https://rauno.me"), false);
  assert.equal(isAutomationBlocked("https://www.linkedin.com/in/someone"), true);
  assert.equal(isAutomationBlocked("https://x.com/someone"), true);
  assert.deepEqual(captureAllowed({ url: "https://bank.example/a", captureEnabled: true, privateWindow: false }), {
    ok: false,
    reason: "This site is on the sensitive list.",
  });
  assert.equal(captureAllowed({ url: "https://rauno.me", captureEnabled: false, privateWindow: false }).ok, false);
  assert.equal(captureAllowed({ url: "https://rauno.me", captureEnabled: true, privateWindow: true }).ok, false);
});

test("feeds, releases, jobs, and json-ld parse into candidates", () => {
  const feed = parseFeed(
    `<?xml version="1.0"?><rss><channel><item><title><![CDATA[Craft]]></title><link>https://rauno.me/craft/</link><description>Notes</description></item></channel></rss>`,
    "src",
    "post",
  );
  assert.equal(feed[0]?.url, "https://rauno.me/craft");
  assert.equal(feed[0]?.title, "Craft");

  const releases = parseGithubReleases([{ tag_name: "v1", name: "One", body: "Hello", html_url: "https://github.com/a/b/releases/tag/v1" }], "gh");
  assert.equal(releases[0]?.kind, "release");

  const jobs = parseGreenhouse({ jobs: [{ title: "Designer", absolute_url: "https://boards.greenhouse.io/acme/jobs/1", location: { name: "NYC" } }] }, "jobs");
  assert.equal(jobs[0]?.kind, "job");

  const html = `<script type="application/ld+json">{"@type":"Event","name":"Night","url":"https://venue.example/night","startDate":"2026-10-10","location":{"name":"Hall"}}</script>`;
  const events = parseJsonLd(html, "page", "https://venue.example/night");
  assert.equal(events[0]?.eventDate, "2026-10-10");
  assert.equal(events[0]?.venue, "Hall");
});

test("feedback and likes change rank", () => {
  const community = { profileText: "product design systems" };
  const items: Item[] = [
    item("1", "https://a.example/one", "Design systems", "A product design case study", "case_study", 0.4),
    item("2", "https://b.example/two", "Payroll API", "Backend notes", "article", 0.9),
  ];
  const feedback: Feedback[] = [
    { id: "f", communityId: "c", itemId: "1", url: items[0].url, signal: "like", dwellMs: null, createdAt: "2026-10-01T00:00:00.000Z" },
  ];
  const ranked = rankItems(items, feedback, community);
  assert.equal(ranked[0]?.id, "1");
  assert.ok(displayScore(items[0], feedback, community, items) > items[0].score);
});

test("schedules and event windows", () => {
  const now = new Date("2026-10-03T12:00:00.000Z");
  assert.equal(isDue(null, "daily", now), true);
  assert.equal(isDue("2026-10-03T00:00:00.000Z", "daily", now), false);
  assert.equal(isDue("2026-10-01T00:00:00.000Z", "manual", now), false);
  const events = upcomingEvents(
    [item("e", "https://venue.example/e", "Show", "Live", "event", 0.5, "2026-10-05")],
    now,
  );
  assert.equal(events.length, 1);
});

test("identity graph does not automate linkedin or x", () => {
  const sources = sourcesFromIdentity([
    { platform: "github", url: "https://github.com/emilkowalski/sonner", label: "Sonner", confidence: 0.9 },
    { platform: "linkedin", url: "https://www.linkedin.com/in/example", label: "LinkedIn", confidence: 0.4 },
    { platform: "substack", url: "https://example.substack.com", label: "Letters", confidence: 0.8 },
  ]);
  assert.equal(sources.find((source) => source.kind === "github")?.automate, true);
  assert.equal(sources.find((source) => source.label === "LinkedIn")?.automate, false);
  assert.equal(sources.find((source) => source.label === "Letters")?.config.url, "https://example.substack.com/feed");
});

test("community file round trip drops nothing structural", () => {
  const community = baseCommunity();
  const source: Source = {
    id: "s",
    communityId: community.id,
    kind: "rss",
    tier: tierFor("rss"),
    label: "Sidebar",
    config: { url: "https://sidebar.io/feed.xml" },
    health: "working",
    confirmed: true,
    lastError: null,
  };
  const raw = serializeCommunity({
    community,
    sources: [source],
    items: [item("i", "https://rauno.me", "Rauno", "Craft", "portfolio", 0.8)],
    feedback: [],
  });
  const parsed = parseCommunityFile(raw);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.file.community.name, "Portfolios I like");
    assert.equal(parsed.file.community.emoji, "✨");
  }
  const withoutIcon = JSON.parse(raw) as { community: { emoji?: string } };
  delete withoutIcon.community.emoji;
  const legacy = parseCommunityFile(JSON.stringify(withoutIcon));
  assert.equal(legacy.ok, true);
  if (legacy.ok) assert.equal(legacy.file.community.emoji, "");
  assert.equal(parseCommunityFile("{").ok, false);
});

test("calendar export includes the event date", () => {
  const ics = toIcs({
    title: "Night",
    url: "https://venue.example/night",
    summary: "Live",
    eventDate: "2026-10-10",
    venue: "Hall",
  });
  assert.match(ics, /DTSTART;VALUE=DATE:20261010/);
  assert.match(ics, /LOCATION:Hall/);
});

test("sweep dedupes, skips linkedin, and scores with a model", async () => {
  const community = baseCommunity();
  const source: Source = {
    id: "search",
    communityId: community.id,
    kind: "search",
    tier: 1,
    label: "Web",
    config: { query: "portfolios" },
    health: "working",
    confirmed: true,
    lastError: null,
  };
  const result = await sweepCommunity({
    community,
    sources: [source],
    existingUrls: ["https://rauno.me"],
    model: {
      id: "test-mini",
      async complete() {
        return {
          text: JSON.stringify({
            items: [
              { url: "https://paco.me/", title: "Paco", summary: "Interface craft.", kind: "portfolio", score: 0.91 },
              { url: "https://www.linkedin.com/in/x", title: "Nope", summary: "Profile", kind: "article", score: 0.99 },
            ],
          }),
          inputTokens: 1000,
          outputTokens: 200,
        };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch,
      search: {
        id: "brave",
        async search() {
          return [
            { url: "https://rauno.me/", title: "Rauno", snippet: "Already saved" },
            { url: "https://paco.me/", title: "Paco", snippet: "Interfaces" },
            { url: "https://www.linkedin.com/in/x", title: "Someone", snippet: "Profile" },
          ];
        },
      },
      keys: {},
    },
  });
  assert.deepEqual(result.items.map((entry) => entry.url), ["https://paco.me"]);
  assert.equal(result.items[0]?.score, 0.91);
  assert.equal(result.sourceUpdates[0]?.health, "working");
  assert.ok(result.costUsd > 0);
});

test("a spent monthly budget leaves nothing for a run", () => {
  assert.equal(remainingBudget({ perRunUsd: 2, monthlyUsd: 20, spentThisMonth: 20 }), 0);
  assert.equal(remainingBudget({ perRunUsd: 2, monthlyUsd: 20, spentThisMonth: 19.5 }), 0.5);
});

function baseCommunity(): Community {
  return {
    id: "c",
    name: "Portfolios I like",
    emoji: "✨",
    type: "project",
    description: "Personal sites.",
    taste: {
      ...emptyTaste(),
      about: "Interface craft on personal sites",
      include: ["portfolio", "case study"],
      examples: ["https://rauno.me"],
    },
    schedule: "daily",
    captureEnabled: true,
    location: null,
    profileText: null,
    lastRunAt: null,
    createdAt: "2026-10-03T00:00:00.000Z",
  };
}

function item(
  id: string,
  url: string,
  title: string,
  summary: string,
  kind: Item["kind"],
  score: number,
  eventDate: string | null = null,
): Item {
  return {
    id,
    communityId: "c",
    url,
    title,
    summary,
    kind,
    sourceId: "s",
    foundAt: "2026-10-02T00:00:00.000Z",
    score,
    status: null,
    eventDate,
    venue: eventDate ? "Hall" : null,
    price: null,
  };
}
