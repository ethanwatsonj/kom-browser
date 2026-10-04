import assert from "node:assert/strict";
import test from "node:test";
import { Budget, remainingBudget } from "./cost.ts";
import { canonicalUrl } from "./canonical.ts";
import { captureAllowed, isAutomationBlocked, isSensitiveUrl } from "./privacy.ts";
import { cleanBlock, moveEntry, pageOrder, pinEntry, placeFirst, unpinEntry } from "./blocks.ts";
import { parseCommunityFile, serializeCommunity } from "./community-file.ts";
import { toIcs } from "./ics.ts";
import { sourcesFromIdentity } from "./identity.ts";
import { parseFeed } from "./parse-feed.ts";
import { parseGithubReleases, parseGreenhouse, parseJsonLd } from "./parse-structured.ts";
import { displayScore, isDue, offThePage, rankItems, upcomingEvents } from "./taste.ts";
import { communitySearchText, communitySeedUrls, cuesFromPage, sweepCommunity, sweepSources, writeCommunityProfile } from "./agent.ts";
import { postsFromProfile, socialProfiles, workLinks } from "./site-pages.ts";
import { applyCommunityProfile } from "./profile.ts";
import { htmlSearchQuery, modelWebSearch, parseBrave, parseDuckDuckGo, parseSearchHits } from "./web-search.ts";
import { emptyTaste, tierFor, type Block, type Community, type Feedback, type Item, type Source } from "./types.ts";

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
  assert.equal(isAutomationBlocked("https://x.com/someone"), false);
  assert.equal(isAutomationBlocked("https://twitter.com/someone"), false);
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
    item("3", "https://ethanallen.com/", "Ethan Allen", "Custom furniture", "article", 0),
  ];
  const feedback: Feedback[] = [
    { id: "f", communityId: "c", itemId: "1", url: items[0].url, signal: "like", dwellMs: null, createdAt: "2026-10-01T00:00:00.000Z" },
  ];
  const ranked = rankItems(items, feedback, community);
  assert.equal(ranked[0]?.id, "1");
  assert.equal(ranked.some((entry) => entry.id === "3"), false);
  assert.ok(displayScore(items[0], feedback, community, items) > items[0].score);
});

test("skips and kept links leave the page", () => {
  const url = "https://a.example/one";
  const skip: Feedback = {
    id: "f",
    communityId: "c",
    itemId: "1",
    url,
    signal: "skip",
    dwellMs: null,
    createdAt: "2026-10-01T00:00:00.000Z",
  };
  const block: Block = {
    id: "b",
    communityId: "c",
    position: 0,
    kind: "website",
    text: "",
    url: "https://kept.example",
    title: "",
  };
  assert.equal(offThePage(url, [skip], []), true);
  assert.equal(offThePage("https://kept.example", [], [block]), true);
  assert.equal(offThePage("https://still.example", [skip], [block]), false);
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
  const blocks: Block[] = [
    { id: "b1", communityId: community.id, position: 0, kind: "text", text: "Notes", url: "", title: "" },
    { id: "b2", communityId: community.id, position: 1, kind: "website", text: "", url: "http://Rauno.me/craft/", title: "" },
    { id: "b3", communityId: community.id, position: 2, kind: "clip", text: "Motion", url: "https://emilkowal.ski", title: "Emil" },
  ];
  const raw = serializeCommunity({
    community,
    sources: [source],
    items: [item("i", "https://rauno.me", "Rauno", "Craft", "portfolio", 0.8)],
    feedback: [],
    blocks,
  });
  const parsed = parseCommunityFile(raw);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.file.community.name, "Portfolios I like");
    assert.equal(parsed.file.community.emoji, "✨");
    assert.equal(parsed.file.community.color, "punch");
    assert.equal(parsed.file.blocks[1]?.url, "https://rauno.me/craft");
    assert.equal(parsed.file.blocks[2]?.text, "Motion");
  }
  const withoutIcon = JSON.parse(raw) as { community: { emoji?: string; color?: string }; blocks?: unknown };
  delete withoutIcon.community.emoji;
  delete withoutIcon.community.color;
  delete withoutIcon.blocks;
  const legacy = parseCommunityFile(JSON.stringify(withoutIcon));
  assert.equal(legacy.ok, true);
  if (legacy.ok) {
    assert.equal(legacy.file.community.emoji, "");
    assert.equal(legacy.file.community.color, undefined);
    assert.equal(legacy.file.blocks.length, 0);
  }
  assert.equal(parseCommunityFile("{").ok, false);
});

test("blocks keep text, pages, clips, and images", () => {
  const text = cleanBlock({ kind: "text", text: "Hello" });
  assert.equal(text.ok && text.block.text, "Hello");
  const image = cleanBlock({ kind: "image", url: "malo-media://asset/123e4567-e89b-12d3-a456-426614174000.png", title: "Still" });
  assert.equal(image.ok && image.block.title, "Still");
  const website = cleanBlock({ kind: "website", url: "https://www.metmuseum.org/art/collection/search/10481", title: "Wine cup" });
  assert.equal(website.ok && website.block.title, "Wine cup");
  assert.equal(cleanBlock({ kind: "website", url: "javascript:alert(1)" }).ok, false);
  assert.equal(cleanBlock({ kind: "image", url: "file:///tmp/a.png" }).ok, false);
  assert.equal(cleanBlock({ kind: "clip" }).ok, true);
  assert.equal(cleanBlock({ kind: "nope" }).ok, false);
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
    },
  });
  assert.deepEqual(result.items.map((entry) => entry.url), ["https://paco.me"]);
  assert.equal(result.items[0]?.score, 0.91);
  assert.equal(result.sourceUpdates.length, 0);
  assert.ok(result.costUsd > 0);
});

test("a sweep reports each kept item before the next source is read", async () => {
  const community = baseCommunity();
  let feedReads = 0;
  const reported: string[] = [];
  const result = await sweepCommunity({
    community,
    sources: [{
      id: "feed",
      communityId: community.id,
      kind: "rss",
      tier: 1,
      label: "Feed",
      config: { url: "https://news.example/rss" },
      health: "working",
      confirmed: true,
      lastError: null,
    }],
    existingUrls: [],
    onItem: (item) => {
      reported.push(item.url);
      if (item.url === "https://paco.me") assert.equal(feedReads, 0);
    },
    model: {
      id: "test-mini",
      async complete() {
        return {
          text: JSON.stringify({
            items: [{ url: "https://paco.me/", title: "Paco", summary: "Interface craft.", kind: "portfolio", score: 0.91 }],
          }),
          inputTokens: 10,
          outputTokens: 10,
        };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch: async (input) => {
        const url = String(input);
        if (url.startsWith("https://news.example/")) {
          feedReads += 1;
          return new Response(
            "<rss><channel><item><title>Later</title><link>https://news.example/later</link><description>Interface craft portfolio</description></item></channel></rss>",
          );
        }
        return new Response("missing", { status: 404 });
      },
      search: {
        id: "web",
        async search() {
          return [{ url: "https://paco.me/", title: "Paco", snippet: "Interfaces" }];
        },
      },
    },
  });
  assert.equal(reported[0], "https://paco.me");
  assert.ok(reported.includes("https://news.example/later"));
  assert.equal(result.items.length, reported.length);
});

test("a sweep searches from the name, taste, and community page", async () => {
  const community = { ...baseCommunity(), name: "Ethan Watson", type: "people" as const, description: "Public work from one person." };
  let seen = "";
  const similar: string[] = [];
  const blocks: Block[] = [
    { id: "b1", communityId: community.id, position: 0, kind: "text", text: "Ships interface craft", url: "", title: "" },
    { id: "b2", communityId: community.id, position: 1, kind: "website", text: "", url: "https://ethan.example", title: "" },
  ];
  const result = await sweepCommunity({
    community,
    sources: [{
      id: "search",
      communityId: community.id,
      kind: "search",
      tier: 1,
      label: "Ethan Watson",
      config: { query: "Ethan Watson personal website" },
      health: "working",
      confirmed: true,
      lastError: null,
    }],
    blocks,
    existingUrls: [],
    model: {
      id: "test-mini",
      async complete() {
        return {
          text: JSON.stringify({
            items: [
              { url: "https://ethan.example/about", title: "Ethan Watson", summary: "Public work.", kind: "portfolio", score: 0.82 },
              { url: "https://www.ethanallen.com/", title: "Ethan Allen", summary: "Furniture.", kind: "article", score: 0.05 },
            ],
          }),
          inputTokens: 10,
          outputTokens: 10,
        };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch,
      search: {
        id: "web",
        async search(query: string) {
          seen = query;
          return [
            { url: "https://ethan.example/about", title: "Ethan Watson", snippet: "Public work." },
            { url: "https://www.ethanallen.com/", title: "Ethan Allen", snippet: "Furniture." },
          ];
        },
        async findSimilar(url: string) {
          similar.push(url);
          return [];
        },
      },
    },
  });
  assert.equal(
    seen,
    'Name: "Ethan Watson"\nCommunity profile: Public work from one person. Interface craft on personal sites\nInclude: portfolio; case study\nExamples: https://rauno.me\nPage:\nShips interface craft\nhttps://ethan.example',
  );
  assert.deepEqual(similar, ["https://ethan.example", "https://rauno.me"]);
  assert.deepEqual(result.items.map((entry) => entry.url), ["https://ethan.example/about"]);
});

test("a sweep searches from the community profile when there are no sources", async () => {
  const community = {
    ...baseCommunity(),
    name: "Ethan Watson",
    type: "people" as const,
    description: "Direct, unfiltered archive of **Ethan Watson**, a **product designer at McGraw Hill**. He posts case studies on his own site.",
    taste: {
      ...emptyTaste(),
      about: "Direct, unfiltered archive of Ethan Watson, a product designer at McGraw Hill. He posts case studies on his own site.",
    },
  };
  let seen = "";
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks: [],
    existingUrls: [],
    model: {
      id: "test-mini",
      async complete() {
        return {
          text: 'Here are the scores:\n{"items":[{"url":"https://ethan.example","title":"","summary":"","kind":"website","score":"0.9"}]}',
          inputTokens: 10,
          outputTokens: 10,
        };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search(query: string) {
          seen = query;
          return [{ url: "https://ethan.example", title: "Ethan Watson", snippet: "Product designer at McGraw Hill." }];
        },
      },
    },
  });
  assert.match(seen, /Community profile: Direct, unfiltered archive of Ethan Watson/);
  assert.match(seen, /Look for: Ethan Watson; product designer at McGraw Hill/);
  assert.equal(result.errors.length, 0);
  assert.equal(result.items[0]?.url, "https://ethan.example");
  assert.equal(result.items[0]?.score, 0.9);
  assert.equal(result.items[0]?.kind, "post");
  assert.equal(result.items[0]?.title, "Ethan Watson");
});

test("search follows the page, likes, and skips", () => {
  const community = baseCommunity();
  const blocks: Block[] = [
    { id: "b", communityId: community.id, position: 0, kind: "website", text: "", url: "https://ethan.example", title: "" },
  ];
  const cues = cuesFromPage(
    [
      { url: "https://ethan.example/case", title: "SIMnet" },
      { url: "https://ethan.example/old", title: "Furniture" },
      { url: "https://x.com/ethanwatsup/status/1", title: "Snipsnap" },
    ],
    [
      { url: "https://ethan.example/case", signal: "like" },
      { url: "https://ethan.example/old", signal: "skip" },
    ],
  );
  const text = communitySearchText(community, blocks, cues);
  assert.match(text, /Already on the page:\nSnipsnap https:\/\/x.com\/ethanwatsup\/status\/1/);
  assert.match(text, /Liked:\nSIMnet https:\/\/ethan.example\/case/);
  assert.match(text, /Skipped:\nFurniture https:\/\/ethan.example\/old/);
  assert.deepEqual(communitySeedUrls(community, blocks, cues).slice(0, 3), [
    "https://ethan.example/case",
    "https://x.com/ethanwatsup/status/1",
    "https://ethan.example",
  ]);
});

test("a found personal site is read for case studies, accounts, and tweets", async () => {
  const community = {
    ...baseCommunity(),
    name: "Ethan Watson",
    type: "people" as const,
    description: "Ethan Watson's portfolio, case studies, and posts.",
    taste: { ...emptyTaste(), about: "Ethan Watson's portfolio, case studies, and posts." },
  };
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks: [],
    existingUrls: [],
    model: {
      id: "test-mini",
      async complete() {
        return {
          text: JSON.stringify({
            items: [
              { url: "https://ethanwatsup.com", title: "Ethan Watson", summary: "Portfolio.", kind: "post", score: 0.9 },
            ],
          }),
          inputTokens: 10,
          outputTokens: 10,
        };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch: async (input) => {
        const url = String(input);
        if (url === "https://ethanwatsup.com") {
          return new Response(
            '<a href="./assignment-manager">SIMnet</a><a href="https://x.com/ethanwatsup">X</a><a href="https://github.com/ethanwatsonj">GitHub</a><a href="https://www.linkedin.com/in/ethanjwatson/">LinkedIn</a>',
          );
        }
        if (url === "https://ethanwatsup.com/assignment-manager") {
          return new Response("<h1>SIMnet Assignment Manager</h1><p>For 40,000+ faculty each semester, specialists were the only way to manage assignments.</p>");
        }
        if (url === "https://x.com/ethanwatsup") {
          return new Response(
            '<title>Ethan Watson (@ethanwatsup) / X</title><div data-href="/ethanwatsup/status/2101353815878377649"><div dir="auto">Been making my own screen capture tool, Snipsnap.</div></div>',
          );
        }
        if (url === "https://github.com/ethanwatsonj") {
          return new Response("<title>ethanwatsonj</title><meta name=\"description\" content=\"GitHub account.\">");
        }
        return new Response("missing", { status: 404 });
      },
      search: {
        id: "web",
        async search() {
          return [{ url: "https://ethanwatsup.com/", title: "Ethan Watson", snippet: "Product designer portfolio." }];
        },
      },
    },
  });
  const byUrl = new Map(result.items.map((entry) => [entry.url, entry]));
  assert.equal(byUrl.get("https://ethanwatsup.com/assignment-manager")?.title, "SIMnet Assignment Manager");
  assert.equal(byUrl.get("https://x.com/ethanwatsup")?.kind, "tweet");
  assert.equal(byUrl.get("https://github.com/ethanwatsonj")?.kind, "post");
  assert.match(byUrl.get("https://x.com/ethanwatsup/status/2101353815878377649")?.title ?? "", /Snipsnap/);
  assert.equal(byUrl.has("https://www.linkedin.com/in/ethanjwatson"), false);
});

test("a sweep reads case studies and posts from the person's site", async () => {
  const community = { ...baseCommunity(), name: "Ethan Watson", type: "people" as const };
  const blocks: Block[] = [
    { id: "b", communityId: community.id, position: 0, kind: "website", text: "", url: "https://ethanwatsup.com", title: "" },
  ];
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks,
    existingUrls: ["https://ethanwatsup.com"],
    model: {
      id: "test-mini",
      async complete() {
        return { text: '{"items":[]}', inputTokens: 1, outputTokens: 1 };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch: async (input) => {
        const url = String(input);
        if (url === "https://ethanwatsup.com") {
          return new Response(
            '<a href="./about">About</a><a href="./assignment-manager">Designing</a><a href="https://x.com/ethanwatsup">X</a><a href="https://www.linkedin.com/in/ethanjwatson/">LinkedIn</a>',
          );
        }
        if (url === "https://ethanwatsup.com/assignment-manager") {
          return new Response("<h1>SIMnet Assignment Manager</h1><p>For 40,000+ faculty each semester, specialists were the only way to manage assignments.</p>");
        }
        if (url === "https://x.com/ethanwatsup") {
          return new Response(
            '<title>Ethan Watson (@ethanwatsup) / X</title><meta name="description" content="Designer at McGraw Hill"><div data-href="/ethanwatsup/status/2101353815878377649"><div dir="auto">Been making my own screen capture tool, Snipsnap.</div></div>',
          );
        }
        return new Response("missing", { status: 404 });
      },
      search: { id: "web", async search() { return []; } },
    },
  });
  const byUrl = new Map(result.items.map((entry) => [entry.url, entry]));
  assert.equal(byUrl.get("https://ethanwatsup.com/assignment-manager")?.title, "SIMnet Assignment Manager");
  assert.equal(byUrl.get("https://ethanwatsup.com/assignment-manager")?.kind, "post");
  assert.equal(byUrl.get("https://x.com/ethanwatsup")?.kind, "tweet");
  assert.equal(byUrl.get("https://x.com/ethanwatsup/status/2101353815878377649")?.kind, "tweet");
  assert.match(byUrl.get("https://x.com/ethanwatsup/status/2101353815878377649")?.title ?? "", /Snipsnap/);
  assert.equal(byUrl.has("https://www.linkedin.com/in/ethanjwatson"), false);
});

test("a portfolio already on the page is opened for case studies, accounts, and tweets", async () => {
  const community = { ...baseCommunity(), name: "Ethan Watson", type: "people" as const };
  const fetched: string[] = [];
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks: [],
    cues: [{ url: "https://ethanwatsup.com/", title: "Ethan Watson", mark: "page" }],
    existingUrls: ["https://ethanwatsup.com"],
    model: {
      id: "test-mini",
      async complete() {
        return { text: '{"items":[]}', inputTokens: 1, outputTokens: 1 };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch: async (input) => {
        const url = String(input);
        fetched.push(url);
        if (url === "https://ethanwatsup.com") {
          return new Response(
            '<title>Ethan Watson</title><a href="./assignment-manager">SIMnet</a><a href="./grabbit">Grabbit</a><a href="https://x.com/ethanwatsup">X</a><a href="https://github.com/ethanwatsonj">GitHub</a><a href="https://www.linkedin.com/in/ethanjwatson/">LinkedIn</a>',
          );
        }
        if (url === "https://ethanwatsup.com/assignment-manager") {
          return new Response("<h1>SIMnet Assignment Manager</h1><p>A case study about assignment tools for faculty.</p>");
        }
        if (url === "https://ethanwatsup.com/grabbit") {
          return new Response("<h1>Grabbit</h1><p>Annotation and organization for designers.</p>");
        }
        if (url === "https://x.com/ethanwatsup") {
          return new Response(
            '<title>Ethan Watson (@ethanwatsup) / X</title><div data-href="/ethanwatsup/status/2101353815878377649"><div dir="auto">Been making my own screen capture tool, Snipsnap.</div></div>',
          );
        }
        if (url === "https://github.com/ethanwatsonj") {
          return new Response('<title>ethanwatsonj</title><meta name="description" content="GitHub account.">');
        }
        return new Response("missing", { status: 404 });
      },
      search: { id: "web", async search() { return []; } },
    },
  });
  const byUrl = new Map(result.items.map((entry) => [entry.url, entry]));
  assert.equal(byUrl.get("https://ethanwatsup.com/assignment-manager")?.title, "SIMnet Assignment Manager");
  assert.equal(byUrl.get("https://ethanwatsup.com/grabbit")?.title, "Grabbit");
  assert.equal(byUrl.get("https://x.com/ethanwatsup")?.kind, "tweet");
  assert.equal(byUrl.get("https://github.com/ethanwatsonj")?.kind, "post");
  assert.match(byUrl.get("https://x.com/ethanwatsup/status/2101353815878377649")?.title ?? "", /Snipsnap/);
  assert.equal(byUrl.has("https://ethanwatsup.com"), false);
  assert.equal(byUrl.has("https://www.linkedin.com/in/ethanjwatson"), false);
  assert.equal(fetched.filter((url) => url === "https://ethanwatsup.com").length, 1);
});

test("a portfolio page yields its case studies and twitter account", () => {
  const html =
    '<a href="./about">About</a><a href="./archive">Archive</a><a href="./assignment-manager">Designing</a><a href="./grabbit">Grabbit</a><a href="https://x.com/ethanwatsup">X</a><a href="https://x.com/ethanwatsup/status/1">Post</a>';
  assert.deepEqual(
    workLinks(html, "https://ethanwatsup.com").map((link) => link.url),
    ["https://ethanwatsup.com/assignment-manager", "https://ethanwatsup.com/grabbit"],
  );
  assert.deepEqual(socialProfiles(html, "https://ethanwatsup.com"), ["https://x.com/ethanwatsup"]);
  assert.deepEqual(
    socialProfiles(
      `${html}<a href="https://github.com/ethanwatsonj">GitHub</a><a href="https://github.com/features">Features</a>`,
      "https://ethanwatsup.com",
    ),
    ["https://x.com/ethanwatsup", "https://github.com/ethanwatsonj"],
  );
  const posts = postsFromProfile(
    '<div data-href="/ethanwatsup/status/99"><div dir="auto">Sep 19</div><div dir="auto">Finally shipped the zoom tool.</div></div>',
    "https://x.com/ethanwatsup",
  );
  assert.equal(posts[0]?.url, "https://x.com/ethanwatsup/status/99");
  assert.equal(posts[0]?.title, "Finally shipped the zoom tool.");
});

test("a community profile is one paragraph drawn from the page", async () => {
  const community = { ...baseCommunity(), description: "Personal sites of interface designers." };
  const blocks: Block[] = [
    { id: "b1", communityId: community.id, position: 0, kind: "text", text: "Ships interface craft", url: "", title: "" },
    { id: "b2", communityId: community.id, position: 1, kind: "website", text: "", url: "https://rauno.me", title: "" },
  ];
  let user = "";
  const profile = await writeCommunityProfile(community, blocks, {
    id: "test",
    async complete(request) {
      user = request.user;
      return {
        text: '{"profile":"A community of **personal sites** and interface craft."}',
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  });
  assert.equal(profile, "A community of **personal sites** and interface craft.");
  assert.match(user, /Current profile: Personal sites of interface designers\./);
  assert.match(user, /Ships interface craft/);
  assert.match(user, /https:\/\/rauno\.me/);
  let called = false;
  const empty = await writeCommunityProfile(community, [], {
    id: "test",
    async complete() {
      called = true;
      return { text: "{}", inputTokens: 1, outputTokens: 1 };
    },
  });
  assert.equal(empty, null);
  assert.equal(called, false);
  const stored = applyCommunityProfile(community, profile ?? "");
  assert.equal(stored.description, "A community of **personal sites** and interface craft.");
  assert.equal(stored.taste.about, "A community of personal sites and interface craft.");
});

test("a renamed community drops the baked portfolio sources", () => {
  const community = { ...baseCommunity(), name: "Ethan Watson", type: "people" as const };
  const sources = sweepSources(community, [
    {
      id: "1",
      communityId: "c",
      kind: "search",
      tier: 1,
      label: "Design engineer portfolios",
      config: { query: "design engineer portfolio interface craft -dribbble -behance" },
      health: "working",
      confirmed: true,
      lastError: null,
    },
    {
      id: "2",
      communityId: "c",
      kind: "rss",
      tier: 1,
      label: "Sidebar",
      config: { url: "https://sidebar.io/feed.xml" },
      health: "working",
      confirmed: true,
      lastError: null,
    },
  ]);
  assert.equal(sources.length, 0);
});

test("the portfolios template keeps its baked sources", () => {
  const source: Source = {
    id: "1",
    communityId: "c",
    kind: "search",
    tier: 1,
    label: "Design engineer portfolios",
    config: { query: "design engineer portfolio interface craft -dribbble -behance" },
    health: "working",
    confirmed: true,
    lastError: null,
  };
  const sources = sweepSources(baseCommunity(), [source]);
  assert.equal(sources.length, 1);
  assert.equal(sources[0]?.config.query, source.config.query);
});

test("google search uses duckduckgo when gemini 2.5 is unavailable", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("generativelanguage.googleapis.com")) {
      return Response.json({ error: { message: "not found" } }, { status: 404 });
    }
    if (url.includes("duckduckgo.com")) {
      return new Response(
        '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fethan.example%2Fabout&amp;rut=1">Ethan Watson</a><a class="result__snippet">Personal site</a><a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.linkedin.com%2Fin%2Fx">Skip</a><a class="result__snippet">Profile</a>',
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    return new Response("<title>Ethan Watson</title><meta name=\"description\" content=\"Personal site\">", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-3.5-flash-lite",
    query: "Ethan Watson",
    limit: 3,
    fetchImpl,
  });
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]?.url, "https://ethan.example/about");
  assert.equal(result.hits[0]?.title, "Ethan Watson");
  assert.equal(calls.some((url) => url.includes("duckduckgo.com/html") && url.includes("Ethan%20Watson")), true);
});

test("google search uses brave when duckduckgo asks for a challenge", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("generativelanguage.googleapis.com")) {
      return Response.json({ error: { message: "not found" } }, { status: 404 });
    }
    if (url.includes("duckduckgo.com")) {
      return new Response('<div class="anomaly-modal"></div>', { status: 202, headers: { "content-type": "text/html" } });
    }
    if (url.includes("search.brave.com")) {
      return new Response(
        '<div class="result-content"><a href="https://rauno.me/"><div class="title search-snippet-title">Rauno Freiberg</div></a><div class="generic-snippet"><div class="content line-clamp-dynamic">Make it fast.</div></div></div><div class="result-content"><a href="https://www.linkedin.com/in/rauno"><div class="title search-snippet-title">Rauno on LinkedIn</div></a></div><div class="result-content"><a href="https://x.com/raunofreiberg"><div class="title search-snippet-title">Rauno on X</div></a></div>',
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    return new Response("<title>Rauno Freiberg</title><meta name=\"description\" content=\"Make it fast.\">", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-3.5-flash-lite",
    query: "pages similar to https://rauno.me",
    limit: 3,
    fetchImpl,
  });
  assert.deepEqual(result.hits.map((hit) => hit.url), ["https://rauno.me", "https://x.com/raunofreiberg"]);
  assert.equal(result.hits[0]?.title, "Rauno Freiberg");
  assert.equal(calls.some((url) => url.includes("search.brave.com/search") && url.includes("q=rauno.me")), true);
});

test("a similar-page search looks up the site, and a community search keeps the profile plus examples", () => {
  assert.equal(htmlSearchQuery("pages similar to https://rauno.me"), "rauno.me");
  assert.equal(
    htmlSearchQuery("Name: Portfolios I like\nCommunity profile: Interface craft on personal sites\nExamples: https://rauno.me https://emilkowal.ski"),
    "Interface craft on personal sites rauno.me emilkowal.ski",
  );
  assert.equal(htmlSearchQuery("Ethan Watson"), "Ethan Watson");
  assert.equal(
    htmlSearchQuery('Name: "Ethan Watson"\nCommunity profile: Direct archive of case studies and posts\nPage:\nhttps://ethanwatsup.com'),
    "Ethan Watson Direct archive of case studies and posts ethanwatsup.com",
  );
  assert.equal(
    htmlSearchQuery(
      'Name: "Ethan Watson"\nCommunity profile: Direct, unfiltered archive of Ethan Watson, a product designer at McGraw Hill. He has a twitter account.\nLook for: product designer at McGraw Hill; case studies',
    ),
    "Ethan Watson product designer at McGraw Hill case studies",
  );
  assert.equal(
    htmlSearchQuery(
      "Name: Product Design Portfolios\nCommunity profile: Find personal sites of interface designers. Leave out galleries and listicles.\nLook for: personal sites of interface designers; a case study of interface work",
    ),
    "personal sites of interface designers a case study of interface work",
  );
});

test("brave results keep the linked page and its snippet", () => {
  const hits = parseBrave(
    '<div class="result-content"><a href="https://rauno.me/craft/novelty"><div class="title search-snippet-title">Novelty - Rauno.me</div></a><div class="generic-snippet"><div class="content line-clamp-dynamic">A microsite on interviews.</div></div></div><div class="result-content"><a href="https://search.brave.com/search?q=rauno"><div class="title search-snippet-title">More</div></a></div>',
    3,
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.url, "https://rauno.me/craft/novelty");
  assert.equal(hits[0]?.title, "Novelty - Rauno.me");
  assert.equal(hits[0]?.snippet, "A microsite on interviews.");
});

test("duckduckgo results unwrap redirects and decode titles", () => {
  const hits = parseDuckDuckGo(
    '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fethan.example%2Fabout">Ethan &#x27;s site</a><td class="result__snippet">Personal &amp; work</td>',
    3,
  );
  assert.equal(hits[0]?.url, "https://ethan.example/about");
  assert.equal(hits[0]?.title, "Ethan 's site");
  assert.equal(hits[0]?.snippet, "Personal & work");
});

test("google search stays off gemini 3 when the free grounding model works", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("gemini-2.5-flash-lite")) {
      return Response.json({
        candidates: [{
          content: { parts: [{ text: "{\"results\":[{\"url\":\"https://ethan.example/about\",\"title\":\"Ethan Watson\",\"snippet\":\"Personal site\"}]}" }] },
        }],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 2 },
      });
    }
    if (url.includes("ethan.example")) {
      return new Response("<title>Ethan Watson</title>", { status: 200, headers: { "content-type": "text/html" } });
    }
    return Response.json({ error: { message: "quota" } }, { status: 429 });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-3.8-flash",
    query: "Ethan Watson",
    limit: 3,
    fetchImpl,
  });
  assert.equal(result.hits[0]?.url, "https://ethan.example/about");
  assert.equal(calls.some((url) => url.includes("gemini-3.8-flash")), false);
  assert.equal(calls.some((url) => url.includes("gemini-2.5-flash-lite")), true);
});

test("google search follows grounding redirects to the page", async () => {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("generateContent")) {
      return Response.json({
        candidates: [{
          content: { parts: [{ thought: true, text: "https://ignored.example/secret" }, { text: "See the site." }] },
          groundingMetadata: {
            groundingChunks: [{
              web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "Ethan" },
            }],
          },
        }],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
      });
    }
    const response = new Response("<title>Ethan Watson</title><meta name=\"description\" content=\"Personal site\">", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
    Object.defineProperty(response, "url", { value: "https://ethan.example/about/" });
    return response;
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-3.5-flash-lite",
    query: "Ethan Watson",
    limit: 3,
    fetchImpl,
  });
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]?.url, "https://ethan.example/about");
  assert.equal(result.hits[0]?.title, "Ethan Watson");
  assert.equal(result.hits[0]?.snippet, "Personal site");
});

test("search hits keep real urls from model json", () => {
  const hits = parseSearchHits(
    'Notes\n{"results":[{"url":"https://ethan.example/about/","title":"Ethan Watson","snippet":"Personal site"}]}',
    5,
  );
  assert.equal(hits[0]?.url, "https://ethan.example/about");
  assert.equal(hits[0]?.title, "Ethan Watson");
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
    color: "punch",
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

test("page order pins three and puts new info under them", () => {
  const first = pageOrder({
    blocks: [{ id: "b1" }],
    items: [
      { id: "i1", foundAt: "2026-10-01T00:00:00.000Z" },
      { id: "i2", foundAt: "2026-10-02T00:00:00.000Z" },
    ],
    layout: null,
  });
  assert.deepEqual(first.visual, ["block:b1", "item:i1", "item:i2"]);

  const pinned = pinEntry(first.visual, [], "block:b1");
  assert.equal(pinned.ok, true);
  if (!pinned.ok) return;
  assert.deepEqual(pinned.pinned, ["block:b1"]);

  const next = pageOrder({
    blocks: [{ id: "b1" }],
    items: [
      { id: "i1", foundAt: "2026-10-01T00:00:00.000Z" },
      { id: "i2", foundAt: "2026-10-02T00:00:00.000Z" },
      { id: "i3", foundAt: "2026-10-03T00:00:00.000Z" },
    ],
    layout: { pinned: pinned.pinned, order: pinned.order },
  });
  assert.deepEqual(next.visual, ["block:b1", "item:i3", "item:i1", "item:i2"]);

  const firstPin = pinEntry(["a", "b", "c", "d", "e"], [], "a");
  const secondPin = firstPin.ok ? pinEntry(firstPin.visual, firstPin.pinned, "b") : firstPin;
  const three = secondPin.ok ? pinEntry(secondPin.visual, secondPin.pinned, "c") : secondPin;
  assert.equal(three.ok, true);
  if (!three.ok) return;
  const fourth = pinEntry(three.visual, three.pinned, "d");
  assert.deepEqual(fourth, { ok: false, error: "You can pin three things." });

  const dropped = moveEntry(["block:a", "item:b", "item:c"], ["block:a"], "item:c", 1);
  assert.deepEqual(dropped.visual, ["block:a", "item:c", "item:b"]);
  assert.deepEqual(dropped.pinned, ["block:a"]);

  const intoPins = moveEntry(["block:a", "item:b", "item:c"], ["block:a"], "item:c", 0);
  assert.deepEqual(intoPins.visual, ["item:c", "block:a", "item:b"]);
  assert.deepEqual(intoPins.pinned, ["item:c", "block:a"]);

  const held = moveEntry(["a", "b", "c", "d", "e"], ["a", "b", "c"], "e", 0);
  assert.deepEqual(held.visual, ["a", "b", "c", "e", "d"]);
  assert.deepEqual(held.pinned, ["a", "b", "c"]);

  const released = moveEntry(["a", "b", "c", "d"], ["a", "b"], "a", 3);
  assert.deepEqual(released.visual, ["b", "c", "d", "a"]);
  assert.deepEqual(released.pinned, ["b"]);

  const unpinned = unpinEntry(pinned.visual, pinned.pinned, "block:b1");
  assert.deepEqual(unpinned.pinned, []);
  assert.equal(unpinned.visual[0], "block:b1");
});

test("a page dropped from a tab lands first", () => {
  const open = placeFirst(["block:a", "item:b"], ["block:a"], "block:new");
  assert.deepEqual(open.visual, ["block:new", "block:a", "item:b"]);
  assert.deepEqual(open.pinned, ["block:new", "block:a"]);

  const full = placeFirst(["a", "b", "c", "d"], ["a", "b", "c"], "e");
  assert.deepEqual(full.visual, ["e", "a", "b", "c", "d"]);
  assert.deepEqual(full.pinned, ["e", "a", "b"]);

  const again = pageOrder({
    blocks: [{ id: "new" }, { id: "a" }],
    items: [{ id: "b", foundAt: "2026-01-01T00:00:00.000Z" }],
    layout: open,
  });
  assert.deepEqual(again.visual, open.visual);
  assert.deepEqual(again.pinned, open.pinned);
});
