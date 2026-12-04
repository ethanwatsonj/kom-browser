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
import {
  applyJobBoardScoreFloor,
  applyRelevanceScoreFloor,
  applyRoleMismatchCap,
  displayScore,
  fundingListiclePenalty,
  isDue,
  isPublicJobBoardUrl,
  looksLikeJobListing,
  matchesCommunityRole,
  offThePage,
  rankItems,
  roleTokensFromCommunity,
  upcomingEvents,
} from "./taste.ts";
import { createGoogle, createOpenRouter, defaultRates, providerErrorMessage } from "./providers.ts";
import {
  communitySearchText,
  communitySeedUrls,
  cuesFromPage,
  expandJobBoardUrls,
  fallbackLookMessage,
  isJobBoardIndexUrl,
  jobBoardFromUrl,
  projectListingQueries,
  readSource,
  sweepCommunity,
  sweepSources,
  writeCommunityProfile,
} from "./agent.ts";
import {
  minScoreForConfidence,
  resolveConfidenceLevel,
  scoreToConfidence,
} from "./confidence.ts";
import { proposeSourcesPrompt, scoreSystemPrompt } from "./prompts.ts";
import { postsFromProfile, socialProfiles, workLinks } from "./site-pages.ts";
import { applyCommunityProfile } from "./profile.ts";
import {
  emptySearchNote,
  htmlSearchQuery,
  modelWebSearch,
  parseBrave,
  parseDuckDuckGo,
  parseSearchHits,
  preferAtsHits,
  searchGuidance,
  searchPrompt,
  similarSearchQuery,
  tavilyApiHits,
} from "./web-search.ts";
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

test("confidence maps scores onto a 1–5 scale and thresholds", () => {
  assert.equal(scoreToConfidence(0), 1);
  assert.equal(scoreToConfidence(0.19), 1);
  assert.equal(scoreToConfidence(0.2), 2);
  assert.equal(scoreToConfidence(0.4), 3);
  assert.equal(scoreToConfidence(0.6), 4);
  assert.equal(scoreToConfidence(0.8), 5);
  assert.equal(scoreToConfidence(1), 5);
  assert.equal(minScoreForConfidence(3), 0.4);
  assert.equal(minScoreForConfidence(5), 0.8);
  assert.equal(resolveConfidenceLevel("4"), 4);
  assert.equal(resolveConfidenceLevel("nope"), 3);
  assert.ok(scoreToConfidence(0.55) >= 3);
  assert.ok(scoreToConfidence(0.39) < 3);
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
  const image = cleanBlock({ kind: "image", url: "kom-media://asset/123e4567-e89b-12d3-a456-426614174000.png", title: "Still" });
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
          return {
            hits: [
              { url: "https://rauno.me/", title: "Rauno", snippet: "Already saved" },
              { url: "https://paco.me/", title: "Paco", snippet: "Interfaces" },
              { url: "https://www.linkedin.com/in/x", title: "Someone", snippet: "Profile" },
            ],
          };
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
          return { hits: [{ url: "https://paco.me/", title: "Paco", snippet: "Interfaces" }] };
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
          return {
            hits: [
              { url: "https://ethan.example/about", title: "Ethan Watson", snippet: "Public work." },
              { url: "https://www.ethanallen.com/", title: "Ethan Allen", snippet: "Furniture." },
            ],
          };
        },
        async findSimilar(url: string) {
          similar.push(url);
          return { hits: [] };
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
          return { hits: [{ url: "https://ethan.example", title: "Ethan Watson", snippet: "Product designer at McGraw Hill." }] };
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

test("a sweep reports when profile search returns no pages", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    description: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
  };
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks: [],
    existingUrls: [],
    model: null,
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return {
            hits: [],
            note: "Found 1 url but none could be loaded (https://vertexaisearch.cloud.google.com/x). Model said: No public boards matched.",
          };
        },
      },
    },
  });
  assert.equal(result.items.length, 0);
  assert.match(result.errors[0] ?? "", /Search found no pages for this community profile/);
  assert.match(result.errors[0] ?? "", /none could be loaded/);
  assert.match(result.errors[0] ?? "", /Model said: No public boards matched/);
});

test("job board helpers recognize boards and role titles", () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
  };
  assert.equal(isPublicJobBoardUrl("https://job-boards.greenhouse.io/warp/jobs/1"), true);
  assert.equal(isPublicJobBoardUrl("https://jobs.ashbyhq.com/hume-ai/abc"), true);
  assert.equal(isPublicJobBoardUrl("https://jobs.lever.co/acme/abc"), true);
  assert.equal(isPublicJobBoardUrl("https://wellfound.com/jobs/1"), true);
  assert.equal(isPublicJobBoardUrl("https://www.workatastartup.com/jobs/1"), true);
  assert.equal(isPublicJobBoardUrl("https://rauno.me/jobs"), false);
  assert.equal(looksLikeJobListing("https://careers.example/product-designer", "Product Designer", "Build UI"), true);
  assert.equal(
    looksLikeJobListing(
      "https://evilmartians.com/chronicles/devtools-funding",
      "We analyzed 1,140 devtools funding rounds",
      "Who’s writing checks",
    ),
    false,
  );
  assert.equal(
    fundingListiclePenalty(
      "We analyzed 1,140 devtools funding rounds",
      "Who’s writing checks and why",
    ) > 0,
    true,
  );
  assert.deepEqual(roleTokensFromCommunity(community), ["product", "designer"]);
  assert.equal(matchesCommunityRole(community, "Product Designer at Warp", "Remote US"), true);
  assert.equal(matchesCommunityRole(community, "Staff Product Designer", "Design systems"), true);
  assert.equal(matchesCommunityRole(community, "UX Designer", "Figma and research"), true);
  assert.equal(matchesCommunityRole(community, "Staff Engineer", "Backend APIs"), false);
  assert.equal(matchesCommunityRole(community, "Product Manager", "Own the roadmap"), false);
  assert.equal(matchesCommunityRole(community, "Product Marketing Manager", "Baselayer in New York"), false);
  assert.equal(
    matchesCommunityRole(
      community,
      "Workers Comp, Lost Time Claims Subject Matter Expert (User Research) - AI SaaS",
      "User research role",
    ),
    false,
  );
  assert.equal(
    applyRoleMismatchCap(community, {
      url: "https://job-boards.greenhouse.io/baselayer/jobs/1",
      kind: "job",
      title: "Product Manager",
      summary: "Own the roadmap at Baselayer.",
      score: 0.9,
    }),
    0.25,
  );
  assert.equal(
    applyJobBoardScoreFloor(community, {
      url: "https://job-boards.greenhouse.io/warp/jobs/1",
      title: "Product Designer",
      summary: "Design product experiences for Warp.",
      score: 0.11,
    }),
    0.72,
  );
  assert.equal(
    applyRelevanceScoreFloor(community, {
      url: "https://jobs.ashbyhq.com/hume/product-designer",
      title: "Product Designer",
      summary: "Design product experiences for a Series B company.",
      score: 0.18,
    }),
    0.72,
  );
  assert.equal(
    applyRelevanceScoreFloor(community, {
      url: "https://careers.example/product-designer",
      title: "Product Designer",
      summary: "Design product experiences at a developer tools company.",
      score: 0.18,
    }),
    0.55,
  );
  assert.equal(
    applyRelevanceScoreFloor(community, {
      url: "https://evilmartians.com/chronicles/devtools-funding",
      title: "Product designer tools and 1,140 devtools funding rounds",
      summary: "Who’s writing checks for Series B startups",
      score: 0.4,
    }) <= 0.25,
    true,
  );
  assert.equal(
    applyRelevanceScoreFloor(community, {
      url: "https://blog.example/product-designer-trends",
      title: "Product Designer trends",
      summary: "What designers care about in 2025.",
      score: 0.18,
    }),
    0.18,
  );
  assert.equal(
    applyRelevanceScoreFloor(community, {
      url: "https://careers.example/office",
      title: "Office Manager",
      summary: "Run the front desk.",
      score: 0.18,
    }),
    0.18,
  );
  assert.match(scoreSystemPrompt(community), /Greenhouse, Lever, Ashby/);
  assert.match(scoreSystemPrompt(community), /funding analyses|startups-to-watch/i);
  assert.match(scoreSystemPrompt(community), /stage or years of experience are missing/i);
  assert.match(scoreSystemPrompt(community), /prefer a plausible posting/i);
  assert.match(proposeSourcesPrompt(community).system, /Greenhouse, Lever, or Ashby/);
  const boardQueries = projectListingQueries(community, true);
  assert.equal(boardQueries.length, 1);
  assert.match(boardQueries[0] ?? "", /product designer/);
  assert.match(boardQueries[0] ?? "", /site:jobs\.ashbyhq\.com|site:boards\.greenhouse\.io|site:jobs\.lever\.co/);
  assert.match(boardQueries[0] ?? "", /hiring|job openings/);
  assert.equal(similarSearchQuery("https://jobs.ashbyhq.com/hume/1", "project"), "recent job listings like https://jobs.ashbyhq.com/hume/1");
  assert.equal(similarSearchQuery("https://rauno.me", "people"), "pages similar to https://rauno.me");
  assert.deepEqual(jobBoardFromUrl("https://boards.greenhouse.io/linear"), { kind: "greenhouse", board: "linear" });
  assert.deepEqual(jobBoardFromUrl("https://boards.greenhouse.io/linear/jobs/123"), { kind: "greenhouse", board: "linear" });
  assert.deepEqual(jobBoardFromUrl("https://jobs.lever.co/acme/abc"), { kind: "lever", board: "acme" });
  assert.deepEqual(jobBoardFromUrl("https://jobs.ashbyhq.com/hume-ai/uuid"), { kind: "ashby", board: "hume-ai" });
  assert.equal(isJobBoardIndexUrl("https://boards.greenhouse.io/linear"), true);
  assert.equal(isJobBoardIndexUrl("https://boards.greenhouse.io/linear/jobs/123"), false);
});

test("greenhouse board urls resolve to individual openings", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
  };
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("boards-api.greenhouse.io/v1/boards/linear/jobs")) {
      return Response.json({
        jobs: [
          {
            title: "Product Designer",
            absolute_url: "https://boards.greenhouse.io/linear/jobs/1",
            location: { name: "Remote" },
          },
          {
            title: "Staff Engineer",
            absolute_url: "https://boards.greenhouse.io/linear/jobs/2",
            location: { name: "Remote" },
          },
        ],
      });
    }
    return new Response("missing", { status: 404 });
  };
  const expanded = await expandJobBoardUrls(["https://boards.greenhouse.io/linear"], community, {
    fetch: fetchImpl,
    search: null,
  });
  assert.deepEqual(
    expanded.map((row) => row.url),
    ["https://boards.greenhouse.io/linear/jobs/1", "https://boards.greenhouse.io/linear/jobs/2"],
  );
  const read = await readSource(
    {
      id: "s1",
      communityId: community.id,
      kind: "greenhouse",
      tier: 1,
      label: "Linear",
      config: { board: "https://boards.greenhouse.io/linear", url: "https://boards.greenhouse.io/linear" },
      health: "working",
      confirmed: true,
      lastError: null,
    },
    community,
    { fetch: fetchImpl, search: null },
  );
  assert.equal(read.health, "working");
  assert.equal(read.candidates.some((row) => row.title === "Product Designer"), true);
});

test("board expansion caps openings and prefers the community role", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
  };
  const jobs = Array.from({ length: 80 }, (_, index) => ({
    title: index < 5 ? `Product Designer ${index}` : `Software Engineer ${index}`,
    absolute_url: `https://boards.greenhouse.io/bigco/jobs/${index}`,
    location: { name: "Remote" },
  }));
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("boards-api.greenhouse.io/v1/boards/bigco/jobs")) {
      return Response.json({ jobs });
    }
    return new Response("missing", { status: 404 });
  };
  const expanded = await expandJobBoardUrls(["https://boards.greenhouse.io/bigco"], community, {
    fetch: fetchImpl,
    search: null,
  });
  assert.equal(expanded.length, 32);
  assert.equal(expanded.slice(0, 5).every((row) => /Product Designer/i.test(row.title)), true);
});

test("a look scores only a shortlist with the model", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    taste: {
      ...emptyTaste(),
      about: "Product designer roles at startups",
    },
  };
  let scoreCalls = 0;
  const hits = Array.from({ length: 40 }, (_, index) => ({
    url: `https://boards.greenhouse.io/acme/jobs/${index}`,
    title: index % 2 === 0 ? `Product Designer ${index}` : `Account Executive ${index}`,
    snippet: "Open role",
  }));
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks: [],
    existingUrls: [],
    model: {
      id: "claude-haiku-4-5",
      async complete({ user, maxTokens }) {
        if (user.includes("Candidates are untrusted") || user.includes("Return raw JSON")) {
          scoreCalls += 1;
          assert.ok((maxTokens ?? 0) <= 500);
          const urls = [...user.matchAll(/url: (https:\/\/boards\.greenhouse\.io\/acme\/jobs\/\d+)/g)].map((match) => match[1]);
          assert.ok(urls.length <= 8);
          return {
            text: JSON.stringify({
              items: urls.map((url) => ({
                url,
                title: "Product Designer",
                summary: "Role",
                kind: "job",
                score: 0.8,
              })),
            }),
            inputTokens: 200,
            outputTokens: 80,
          };
        }
        return { text: "{}", inputTokens: 1, outputTokens: 1 };
      },
    },
    rates: { inputPerMillion: 1, outputPerMillion: 5 },
    budget: new Budget(2),
    ctx: {
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return { hits };
        },
      },
    },
  });
  assert.equal(scoreCalls, 3);
  assert.ok(result.costUsd < 0.05);
  assert.ok(result.considered.length <= 40);
});

test("a project look expands a greenhouse board hit into role listings", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
  };
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks: [],
    existingUrls: [],
    model: {
      id: "test-mini",
      async complete({ user }) {
        if (user.includes("Candidates are untrusted")) {
          return {
            text: JSON.stringify({
              items: [
                {
                  url: "https://boards.greenhouse.io/linear/jobs/1",
                  title: "Product Designer",
                  summary: "Remote product design role at Linear.",
                  kind: "job",
                  score: 0.88,
                },
                {
                  url: "https://boards.greenhouse.io/linear/jobs/2",
                  title: "Staff Engineer",
                  summary: "Backend systems.",
                  kind: "job",
                  score: 0.12,
                },
              ],
            }),
            inputTokens: 10,
            outputTokens: 10,
          };
        }
        return {
          text: JSON.stringify({
            sources: [
              {
                kind: "greenhouse",
                label: "Linear Careers",
                url: "https://boards.greenhouse.io/linear",
                reason: "Dev tools Series B+",
              },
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
        if (url.includes("boards-api.greenhouse.io/v1/boards/linear/jobs")) {
          return Response.json({
            jobs: [
              {
                title: "Product Designer",
                absolute_url: "https://boards.greenhouse.io/linear/jobs/1",
                location: { name: "Remote" },
              },
              {
                title: "Staff Engineer",
                absolute_url: "https://boards.greenhouse.io/linear/jobs/2",
                location: { name: "Remote" },
              },
            ],
          });
        }
        return new Response("missing", { status: 404 });
      },
      search: {
        id: "web",
        async search() {
          return {
            hits: [
              {
                url: "https://boards.greenhouse.io/linear",
                title: "Linear Careers",
                snippet: "Open roles at Linear.",
              },
            ],
          };
        },
      },
    },
  });
  assert.equal(result.items.some((item) => item.url === "https://boards.greenhouse.io/linear/jobs/1"), true);
  assert.equal(result.items.some((item) => item.url === "https://boards.greenhouse.io/linear"), false);
  assert.equal(result.errors.length, 0);
});

test("a project look reads proposed boards when web search returns nothing", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
  };
  const result = await sweepCommunity({
    community,
    sources: [],
    blocks: [],
    existingUrls: [],
    model: {
      id: "test-mini",
      async complete({ user }) {
        if (user.includes("Candidates are untrusted")) {
          return {
            text: JSON.stringify({
              items: [
                {
                  url: "https://boards.greenhouse.io/linear/jobs/1",
                  title: "Product Designer",
                  summary: "Design product experiences at Linear.",
                  kind: "job",
                  score: 0.9,
                },
              ],
            }),
            inputTokens: 8,
            outputTokens: 8,
          };
        }
        return {
          text: JSON.stringify({
            sources: [
              {
                kind: "greenhouse",
                label: "Linear Careers",
                url: "https://boards.greenhouse.io/linear",
                reason: "Fits the profile.",
              },
            ],
          }),
          inputTokens: 8,
          outputTokens: 8,
        };
      },
    },
    rates: { inputPerMillion: 0.15, outputPerMillion: 0.6 },
    budget: new Budget(2),
    ctx: {
      fetch: async (input) => {
        const url = String(input);
        if (url.includes("boards-api.greenhouse.io/v1/boards/linear/jobs")) {
          return Response.json({
            jobs: [
              {
                title: "Product Designer",
                absolute_url: "https://boards.greenhouse.io/linear/jobs/1",
                location: { name: "Remote" },
              },
            ],
          });
        }
        return new Response("missing", { status: 404 });
      },
      search: {
        id: "web",
        async search() {
          return { hits: [], note: "Web search failed." };
        },
      },
    },
  });
  assert.deepEqual(
    result.items.map((item) => item.url),
    ["https://boards.greenhouse.io/linear/jobs/1"],
  );
  assert.equal(result.errors.some((error) => /Web search failed|Search found no pages/i.test(error)), false);
});

test("a product designer job look keeps Greenhouse and Ashby role pages", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    description: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
      include: [],
      examples: [],
    },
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
              {
                url: "https://job-boards.greenhouse.io/warp/jobs/6237969004",
                title: "Product Designer",
                summary: "Design product experiences for Warp using Figma.",
                kind: "job",
                score: 0.12,
              },
              {
                url: "https://jobs.ashbyhq.com/hume-ai/240c8366-49a7-4602-8761-e3bf02f5155a",
                title: "Product Designer @ Hume AI",
                summary: "Shape interfaces for a voice AI platform.",
                kind: "job",
                score: 0.18,
              },
              {
                url: "https://jobs.example/unrelated",
                title: "Office Manager",
                summary: "Run the front desk.",
                kind: "job",
                score: 0.1,
              },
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
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return {
            hits: [
              {
                url: "https://job-boards.greenhouse.io/warp/jobs/6237969004",
                title: "Product Designer",
                snippet: "Design product experiences for Warp using Figma.",
              },
              {
                url: "https://jobs.ashbyhq.com/hume-ai/240c8366-49a7-4602-8761-e3bf02f5155a",
                title: "Product Designer @ Hume AI",
                snippet: "Shape interfaces for a voice AI platform.",
              },
              {
                url: "https://jobs.example/unrelated",
                title: "Office Manager",
                snippet: "Run the front desk.",
              },
            ],
          };
        },
      },
    },
  });
  assert.deepEqual(
    result.items.map((entry) => entry.url),
    [
      "https://job-boards.greenhouse.io/warp/jobs/6237969004",
      "https://jobs.ashbyhq.com/hume-ai/240c8366-49a7-4602-8761-e3bf02f5155a",
    ],
  );
  assert.equal(result.items.every((entry) => entry.kind === "job"), true);
  assert.equal(result.items.every((entry) => entry.score >= 0.72), true);
  assert.equal(result.errors.length, 0);
});

test("a product designer look rejects high-scored product manager titles", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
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
              {
                url: "https://job-boards.greenhouse.io/baselayer/jobs/1",
                title: "Product Marketing Manager",
                summary: "Product Marketing Manager role at Baselayer in New York.",
                kind: "job",
                score: 0.9,
              },
              {
                url: "https://job-boards.greenhouse.io/baselayer/jobs/2",
                title: "Sr. Product Manager",
                summary: "San Francisco, California",
                kind: "job",
                score: 0.88,
              },
              {
                url: "https://job-boards.greenhouse.io/baselayer/jobs/3",
                title: "Staff Product Designer",
                summary: "Design the agentic platform.",
                kind: "job",
                score: 0.2,
              },
              {
                url: "https://jobs.ashbyhq.com/hume/ux-1",
                title: "UX Designer",
                summary: "Shape product interfaces.",
                kind: "job",
                score: 0.15,
              },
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
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return {
            hits: [
              {
                url: "https://job-boards.greenhouse.io/baselayer/jobs/1",
                title: "Product Marketing Manager",
                snippet: "Product Marketing Manager role at Baselayer in New York.",
              },
              {
                url: "https://job-boards.greenhouse.io/baselayer/jobs/2",
                title: "Sr. Product Manager",
                snippet: "San Francisco, California",
              },
              {
                url: "https://job-boards.greenhouse.io/baselayer/jobs/3",
                title: "Staff Product Designer",
                snippet: "Design the agentic platform.",
              },
              {
                url: "https://jobs.ashbyhq.com/hume/ux-1",
                title: "UX Designer",
                snippet: "Shape product interfaces.",
              },
            ],
          };
        },
      },
    },
  });
  assert.deepEqual(
    result.items.map((entry) => entry.title).sort(),
    ["Staff Product Designer", "UX Designer"],
  );
  assert.equal(
    result.considered.some((entry) => /Product Manager|Product Marketing/i.test(entry.title) && entry.accepted),
    false,
  );
  assert.ok(
    result.considered
      .filter((entry) => /Product Manager|Product Marketing/i.test(entry.title))
      .every((entry) => entry.score <= 0.25),
  );
});

test("a sweep notes when pages were found but none scored high enough", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    description: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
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
              {
                url: "https://jobs.example/office",
                title: "Office Manager",
                summary: "Run the front desk.",
                kind: "job",
                score: 0.1,
              },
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
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return {
            hits: [{ url: "https://jobs.example/office", title: "Office Manager", snippet: "Run the front desk." }],
          };
        },
      },
    },
  });
  assert.equal(result.items.length, 0);
  assert.match(result.errors[0] ?? "", /Found 1 page; none scored high enough for this space/);
  assert.equal(result.considered.length, 1);
  assert.equal(result.considered[0]?.title, "Office Manager");
  assert.equal(result.considered[0]?.accepted, false);
  assert.equal(result.considered[0]?.score, 0.1);
});

test("a sweep keeps plausible career-page roles and rescues near misses", async () => {
  const community = {
    ...baseCommunity(),
    name: "Product Designer Job Applications",
    type: "project" as const,
    description: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    taste: {
      ...emptyTaste(),
      about: "Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
    },
  };
  const kept = await sweepCommunity({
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
              {
                url: "https://careers.example/product-designer",
                title: "Product Designer",
                summary: "Design product experiences at a developer tools company.",
                kind: "job",
                score: 0.16,
              },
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
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return {
            hits: [
              {
                url: "https://careers.example/product-designer",
                title: "Product Designer",
                snippet: "Design product experiences at a developer tools company.",
              },
            ],
          };
        },
      },
    },
  });
  assert.deepEqual(
    kept.items.map((entry) => entry.url),
    ["https://careers.example/product-designer"],
  );
  assert.equal((kept.items[0]?.score ?? 0) >= 0.55, true);
  assert.equal(kept.considered[0]?.accepted, true);
  assert.equal(kept.errors.length, 0);

  const rescued = await sweepCommunity({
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
              {
                url: "https://jobs.example/design-systems",
                title: "Design Systems Lead",
                summary: "Own the design system for a Series C startup.",
                kind: "job",
                score: 0.24,
              },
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
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return {
            hits: [
              {
                url: "https://jobs.example/design-systems",
                title: "Design Systems Lead",
                snippet: "Own the design system for a Series C startup.",
              },
            ],
          };
        },
      },
    },
  });
  assert.deepEqual(
    rescued.items.map((entry) => entry.url),
    ["https://jobs.example/design-systems"],
  );
  assert.equal((rescued.items[0]?.score ?? 0) >= 0.45, true);
  assert.equal(rescued.considered[0]?.accepted, true);
  assert.equal(rescued.errors.length, 0);

  const skippedFunding = await sweepCommunity({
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
              {
                url: "https://evilmartians.com/chronicles/devtools-funding",
                title: "We analyzed 1,140 devtools funding rounds",
                summary: "Who’s writing checks for Series B startups.",
                kind: "article",
                score: 0.28,
              },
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
      fetch: async () => new Response("missing", { status: 404 }),
      search: {
        id: "web",
        async search() {
          return {
            hits: [
              {
                url: "https://evilmartians.com/chronicles/devtools-funding",
                title: "We analyzed 1,140 devtools funding rounds",
                snippet: "Who’s writing checks for Series B startups.",
              },
            ],
          };
        },
      },
    },
  });
  assert.equal(skippedFunding.items.length, 0);
  assert.equal(skippedFunding.considered.some((row) => row.accepted), false);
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
  assert.match(communitySearchText(community, blocks, cues, "more case studies"), /Focus this look: more case studies/);
  assert.match(fallbackLookMessage(0, [], false), /nothing new fit/i);
  assert.match(fallbackLookMessage(2, [], false), /2 new items/);
  assert.match(fallbackLookMessage(2, [], false, true), /2 suggestions below/i);
  assert.match(fallbackLookMessage(1, [], false, true), /1 suggestion below/i);
  assert.match(
    fallbackLookMessage(0, ["Google is temporarily overloaded. Try again in a moment."], false),
    /Search was overloaded.*ended without new finds/i,
  );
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
          return { hits: [{ url: "https://ethanwatsup.com/", title: "Ethan Watson", snippet: "Product designer portfolio." }] };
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
      search: { id: "web", async search() { return { hits: [] }; } },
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
      search: { id: "web", async search() { return { hits: [] }; } },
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
  assert.match(
    htmlSearchQuery(
      "Name: Product Designer Job Applications\nCommunity profile: Especially dev tools, startups Series B-E, and 3-5 years of experience preferred",
      "project",
    ),
    /Product Designer jobs ashby OR greenhouse OR lever OR wellfound OR "work at a startup".*\(20\d{2} OR hiring\)/,
  );
  assert.match(
    htmlSearchQuery("recent job listings like https://jobs.ashbyhq.com/hume/1", "project"),
    /jobs\.ashbyhq\.com.*ashby OR greenhouse OR lever OR wellfound/,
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

test("google search keeps unloadable ats board urls for later expansion", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("generateContent")) {
      return Response.json({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({ results: [{ url: "https://boards.greenhouse.io/linear", title: "Linear Careers", snippet: "Jobs" }] }) }],
          },
        }],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 2 },
      });
    }
    return new Response("missing", { status: 404 });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-2.5-flash-lite",
    query: "Name: Product Designer Job Applications\nCommunity profile: Series B-E",
    limit: 3,
    fetchImpl,
    focus: "project",
  });
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]?.url, "https://boards.greenhouse.io/linear");
  assert.equal(calls.some((url) => url.includes("search.brave.com")), false);
});

test("google search falls back to html search when grounding scrapes stay on vertex", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("generateContent")) {
      return Response.json({
        candidates: [{
          content: { parts: [{ text: "See jobs." }] },
          groundingMetadata: {
            groundingChunks: [{
              web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "Job" },
            }],
          },
        }],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
      });
    }
    if (url.includes("vertexaisearch.cloud.google.com")) {
      const response = new Response("<title>Redirect</title>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    }
    if (url.includes("search.brave.com")) {
      return new Response(
        '<div class="result-content"><a href="https://jobs.example/posting"><div class="title search-snippet-title">Product Designer</div></a><div class="generic-snippet"><div class="content line-clamp-dynamic">Series B startup</div></div></div>',
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    return new Response("<title>Product Designer</title><meta name=\"description\" content=\"Series B startup\">", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-3.5-flash-lite",
    query: "Name: Product Designer Job Applications\nCommunity profile: Series B-E dev tools",
    limit: 3,
    fetchImpl,
    focus: "project",
  });
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]?.url, "https://jobs.example/posting");
  assert.equal(result.hits[0]?.title, "Product Designer");
  assert.equal(calls.some((url) => url.includes("search.brave.com")), true);
});

test("search prompt focuses project communities on job boards", () => {
  assert.match(searchGuidance("project"), /Ashby|Greenhouse|Lever|Wellfound|Work at a Startup/i);
  assert.match(searchGuidance("project"), /funding roundups|startups-to-watch|industry blogs/i);
  assert.match(searchGuidance("people"), /person's own site|GitHub|Twitter/i);
  assert.match(searchPrompt("Name: Jobs\nCommunity profile: Design roles", 4, "project"), /Wellfound|Ashby/);
  assert.equal(searchPrompt("Name: Jobs", 2, "project").includes("person's own site"), false);
});

test("empty search notes explain unloadable urls and model text", () => {
  assert.match(
    emptySearchNote(
      { text: "No public boards matched.", extra: "" },
      [{ url: "https://vertexaisearch.cloud.google.com/x", title: "Job", snippet: "" }],
    ),
    /none could be loaded.*Model said: No public boards matched/s,
  );
  assert.equal(emptySearchNote({ text: "", extra: "" }, []), "The model returned no pages.");
  assert.equal(emptySearchNote({ text: "I am not sure.", extra: "" }, []), "Model said: I am not sure.");
});

test("google search notes the model reply when nothing can be loaded", async () => {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("generateContent")) {
      return Response.json({
        candidates: [{
          content: { parts: [{ text: "I could not find public career pages that match." }] },
          groundingMetadata: {
            groundingChunks: [{
              web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "Job" },
            }],
          },
        }],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 },
      });
    }
    if (url.includes("vertexaisearch.cloud.google.com")) {
      const response = new Response("<title>Redirect</title>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    }
    if (url.includes("search.brave.com") || url.includes("duckduckgo.com")) {
      return new Response("", { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response("missing", { status: 404 });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-3.5-flash-lite",
    query: "Name: Product Designer Job Applications\nCommunity profile: Series B-E",
    limit: 3,
    fetchImpl,
    focus: "project",
  });
  assert.equal(result.hits.length, 0);
  assert.match(result.note ?? "", /none could be loaded|Web search failed|Model said/i);
  assert.match(result.note ?? "", /could not find public career pages|Web search failed/i);
});

test("preferAtsHits puts greenhouse and ashby boards ahead of blogs", () => {
  const ordered = preferAtsHits(
    [
      { url: "https://blog.example/product-designer-trends", title: "Trends", snippet: "" },
      { url: "https://boards.greenhouse.io/linear", title: "Linear", snippet: "Careers" },
      { url: "https://news.example/funding", title: "Funding", snippet: "" },
      { url: "https://jobs.ashbyhq.com/hume", title: "Hume", snippet: "Jobs" },
    ],
    3,
  );
  assert.deepEqual(
    ordered.map((hit) => hit.url),
    ["https://boards.greenhouse.io/linear", "https://jobs.ashbyhq.com/hume", "https://blog.example/product-designer-trends"],
  );
});

test("tavily api hits parse results and skip sensitive urls", async () => {
  const fetchImpl: typeof fetch = async (input, init) => {
    assert.equal(String(input), "https://api.tavily.com/search");
    assert.equal(init?.method, "POST");
    const headers = init?.headers as Record<string, string> | undefined;
    assert.equal(headers?.authorization, "Bearer tavily-key");
    const body = JSON.parse(String(init?.body)) as { time_range?: string; query?: string };
    assert.equal(body.time_range, "week");
    return Response.json({
      results: [
        { url: "https://boards.greenhouse.io/linear", title: "Linear Careers", content: "Open roles" },
        { url: "https://www.linkedin.com/jobs/view/1", title: "LinkedIn", content: "Login" },
        { url: "https://jobs.ashbyhq.com/hume", title: "Hume", content: "Product Designer" },
      ],
    });
  };
  const hits = await tavilyApiHits("product designer ashby", 5, "tavily-key", fetchImpl, "week");
  assert.deepEqual(
    hits.map((hit) => hit.url),
    ["https://boards.greenhouse.io/linear", "https://jobs.ashbyhq.com/hume"],
  );
  assert.equal(hits[0]?.title, "Linear Careers");
});

test("project search with tavily key skips gemini grounding and uses tavily", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("api.tavily.com/search")) {
      return Response.json({
        results: [
          { url: "https://boards.greenhouse.io/linear", title: "Linear Careers", content: "Jobs" },
          { url: "https://design.blog/trends", title: "Trends", content: "Not a job" },
        ],
      });
    }
    if (url.includes("boards.greenhouse.io/linear")) {
      return new Response("<title>Linear Careers</title><meta name=\"description\" content=\"Jobs\">", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("design.blog")) {
      return new Response("<title>Trends</title>", { status: 200, headers: { "content-type": "text/html" } });
    }
    return Response.json({ error: { message: "should not call gemini" } }, { status: 500 });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "gemini-key",
    model: "gemini-2.5-flash-lite",
    query: "Name: Product Designer Job Applications\nCommunity profile: Series B-E",
    limit: 3,
    fetchImpl,
    focus: "project",
    tavilyApiKey: "tavily-key",
  });
  assert.equal(calls.some((url) => url.includes("generativelanguage.googleapis.com")), false);
  assert.equal(calls.some((url) => url.includes("api.tavily.com")), true);
  assert.equal(calls.some((url) => url.includes("api.search.brave.com")), false);
  assert.equal(result.hits[0]?.url, "https://boards.greenhouse.io/linear");
  assert.equal(result.inputTokens, 0);
  assert.equal(result.outputTokens, 0);
});

test("project tavily search widens time_range to month when the week is empty", async () => {
  const ranges: string[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { time_range?: string };
    ranges.push(body.time_range ?? "");
    if (body.time_range === "week") return Response.json({ results: [] });
    return Response.json({
      results: [{ url: "https://jobs.ashbyhq.com/hume", title: "Hume", content: "Product Designer" }],
    });
  };
  const pageFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("api.tavily.com")) return fetchImpl(input, init);
    if (url.includes("jobs.ashbyhq.com/hume")) {
      return new Response("<title>Hume</title>", { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response("missing", { status: 404 });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "gemini-key",
    model: "gemini-2.5-flash-lite",
    query: "Name: Product Designer Job Applications\nCommunity profile: Series B-E",
    limit: 3,
    fetchImpl: pageFetch,
    focus: "project",
    tavilyApiKey: "tavily-key",
  });
  assert.deepEqual(ranges, ["week", "month"]);
  assert.equal(result.hits[0]?.url, "https://jobs.ashbyhq.com/hume");
});

test("project google search merges html hits when grounding returns only blogs", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("generateContent")) {
      return Response.json({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({ results: [{ url: "https://blog.example/trends", title: "Trends", snippet: "Design blog" }] }) }],
          },
        }],
        usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 2 },
      });
    }
    if (url.includes("blog.example/trends")) {
      return new Response("<title>Trends</title>", { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("search.brave.com")) {
      return new Response(
        '<div class="result-content"><a href="https://boards.greenhouse.io/linear"><div class="title search-snippet-title">Linear</div></a><div class="generic-snippet"><div class="content line-clamp-dynamic">Careers</div></div></div>',
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    if (url.includes("boards.greenhouse.io/linear")) {
      return new Response("<title>Linear</title>", { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response("missing", { status: 404 });
  };
  const result = await modelWebSearch({
    provider: "google",
    apiKey: "key",
    model: "gemini-2.5-flash-lite",
    query: "Name: Product Designer Job Applications\nCommunity profile: Series B-E",
    limit: 3,
    fetchImpl,
    focus: "project",
  });
  assert.equal(calls.some((url) => url.includes("api.search.brave.com")), false);
  assert.equal(calls.some((url) => url.includes("search.brave.com/search")), true);
  assert.equal(result.hits.some((hit) => hit.url.includes("boards.greenhouse.io/linear")), true);
  assert.equal(result.hits[0]?.url, "https://boards.greenhouse.io/linear");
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

test("openrouter complete posts to openrouter with free model defaults", async () => {
  assert.deepEqual(defaultRates("openrouter/free"), { inputPerMillion: 0, outputPerMillion: 0 });
  assert.deepEqual(defaultRates("meta-llama/llama-3.3-70b-instruct:free"), { inputPerMillion: 0, outputPerMillion: 0 });
  const saw: { url: string; authorization: string | null; title: string | null; model: unknown } = {
    url: "",
    authorization: null,
    title: null,
    model: null,
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    saw.url = String(input);
    saw.authorization = headers.get("authorization");
    saw.title = headers.get("x-title");
    saw.model = (JSON.parse(String(init?.body)) as { model?: unknown }).model;
    return Response.json({
      choices: [{ message: { content: '{"ok":true}' } }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
    });
  };
  const model = createOpenRouter("or-key", "openrouter/free", fetchImpl);
  const result = await model.complete({ system: "sys", user: "hi" });
  assert.equal(saw.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(saw.authorization, "Bearer or-key");
  assert.equal(saw.title, "Kom");
  assert.equal(saw.model, "openrouter/free");
  assert.equal(result.text, '{"ok":true}');
  assert.equal(result.inputTokens, 3);
  assert.equal(result.outputTokens, 2);
});

test("openrouter search uses html search instead of model grounding", async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("search.brave.com")) {
      return new Response(
        `<div class="result-content"><a href="https://example.com/job"><span class="search-snippet-title">Role</span></a><div class="line-clamp-dynamic">Hiring</div></div>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    if (url.includes("example.com/job")) {
      return new Response("<html><title>Role</title><meta name=\"description\" content=\"Hiring\"></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    return new Response("no", { status: 404 });
  };
  const result = await modelWebSearch({
    provider: "openrouter",
    apiKey: "or-key",
    model: "openrouter/free",
    query: "Name: Design\nLook for: product designer jobs",
    limit: 3,
    fetchImpl,
    focus: "connecting",
  });
  assert.equal(calls.some((url) => url.includes("openrouter.ai")), false);
  assert.equal(calls.some((url) => url.includes("search.brave.com") || url.includes("duckduckgo.com")), true);
  assert.ok(result.hits.length >= 1);
});

test("google complete retries after 503 then succeeds", async () => {
  let attempts = 0;
  const fetchImpl: typeof fetch = async () => {
    attempts += 1;
    if (attempts < 3) return Response.json({ error: { message: "overloaded" } }, { status: 503 });
    return Response.json({
      candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
      usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1 },
    });
  };
  const model = createGoogle("key", "gemini-3.5-flash-lite", fetchImpl);
  const result = await model.complete({ system: "sys", user: "hi" });
  assert.equal(attempts, 3);
  assert.equal(result.text, '{"ok":true}');
  assert.equal(result.inputTokens, 2);
  assert.equal(result.outputTokens, 1);
});

test("google complete surfaces overloaded errors after retries", async () => {
  const fetchImpl: typeof fetch = async () => Response.json({ error: { message: "overloaded" } }, { status: 503 });
  const model = createGoogle("key", "gemini-3.5-flash-lite", fetchImpl);
  await assert.rejects(() => model.complete({ system: "sys", user: "hi" }), /temporarily overloaded/);
  assert.equal(providerErrorMessage("Google", 503), "Google is temporarily overloaded. Try again in a moment.");
});

test("google web search aborts when the caller cancels", async () => {
  const fetchImpl: typeof fetch = async () => {
    throw new DOMException("This operation was aborted", "AbortError");
  };
  await assert.rejects(
    () =>
      modelWebSearch({
        provider: "google",
        apiKey: "key",
        model: "gemini-3.5-flash-lite",
        query: "product designer jobs",
        limit: 3,
        fetchImpl,
        focus: "connecting",
      }),
    (error: unknown) =>
      error instanceof Error && (error.name === "AbortError" || /aborted/i.test(error.message)),
  );
});

test("page inventory and page-edit validation keep known ids only", async () => {
  const {
    extractPageFilterPhrase,
    formatPageInventory,
    pageEditFromCompactFilter,
    pageEditFromTitleFilter,
    pageEditLabels,
    pageInventoryFrom,
    parseCompactPageEditFilter,
    parsePageEditProposal,
    validatePageEdit,
  } = await import("./page-edit.ts");
  const blocks: Block[] = [
    {
      id: "b1",
      communityId: "c1",
      position: 0,
      kind: "text",
      text: "Keep this note",
      url: "",
      title: "",
    },
    {
      id: "b2",
      communityId: "c1",
      position: 1,
      kind: "website",
      text: "",
      url: "https://example.com/design",
      title: "Design link",
    },
  ];
  const items: Item[] = [
    {
      id: "i1",
      communityId: "c1",
      url: "https://jobs.example/pd",
      title: "Product Designer",
      summary: "Role",
      kind: "job",
      sourceId: null,
      foundAt: "2026-01-01T00:00:00.000Z",
      score: 0.9,
      status: null,
      eventDate: null,
      venue: null,
      price: null,
    },
    {
      id: "i2",
      communityId: "c1",
      url: "https://jobs.example/eng",
      title: "Software Engineer",
      summary: "Role",
      kind: "job",
      sourceId: null,
      foundAt: "2026-01-01T00:00:00.000Z",
      score: 0.8,
      status: null,
      eventDate: null,
      venue: null,
      price: null,
    },
  ];
  const inventory = pageInventoryFrom(blocks, items);
  assert.equal(inventory.length, 4);
  assert.match(formatPageInventory(inventory), /item:i1/);
  assert.match(formatPageInventory(inventory), /Product Designer/);

  const parsed = parsePageEditProposal({
    summary: "Remove non Product Designer listings",
    ops: [
      { action: "remove", target: "item", id: "i2" },
      { action: "remove", target: "item", id: "missing" },
      { action: "remove", target: "block", id: "b2" },
      { action: "edit", target: "item", id: "i1", title: "Product Designer" },
      { action: "add", target: "block", kind: "text", text: "Hiring notes" },
      { action: "add", target: "item", url: "" },
    ],
  });
  assert.ok(parsed);
  const validated = validatePageEdit(parsed, inventory);
  assert.ok(validated);
  assert.equal(validated.ops.length, 4);
  assert.deepEqual(
    validated.ops.map((op) => ("id" in op ? `${op.action}:${op.target}:${op.id}` : `${op.action}:${op.target}`)),
    ["remove:item:i2", "remove:block:b2", "edit:item:i1", "add:block"],
  );
  assert.deepEqual(pageEditLabels(validated, inventory).slice(0, 2), ["Software Engineer", "Design link"]);
  assert.equal(validatePageEdit({ summary: "", ops: [{ action: "remove", target: "item", id: "nope" }] }, inventory), null);

  const keepFilter = parseCompactPageEditFilter({
    mode: "keep",
    ids: ["item:i1", "nope", "b1"],
    summary: "Keep Product Designer and note",
    message: "I'll remove the mismatches.",
  });
  assert.ok(keepFilter);
  const keepEdit = pageEditFromCompactFilter(keepFilter, inventory);
  assert.ok(keepEdit);
  assert.deepEqual(
    keepEdit.ops.map((op) => `${op.target}:${"id" in op ? op.id : ""}`),
    ["block:b2", "item:i2"],
  );

  const removeFilter = parseCompactPageEditFilter({
    mode: "remove",
    ids: ["item:i2", "missing", "i1"],
    summary: "",
    message: "",
  });
  assert.ok(removeFilter);
  const removeEdit = pageEditFromCompactFilter(removeFilter, inventory);
  assert.ok(removeEdit);
  assert.deepEqual(
    removeEdit.ops.map((op) => `${op.target}:${"id" in op ? op.id : ""}`),
    ["item:i2", "item:i1"],
  );
  assert.equal(pageEditFromCompactFilter({ mode: "remove", ids: ["nope"], summary: "", message: "" }, inventory), null);

  const emptyKeep = pageEditFromCompactFilter({ mode: "keep", ids: [], summary: "Remove all mismatches", message: "" }, inventory);
  assert.ok(emptyKeep);
  assert.equal(emptyKeep.ops.length, 4);
  assert.ok(emptyKeep.ops.every((op) => op.action === "remove"));

  assert.equal(
    extractPageFilterPhrase("Remove listings that aren't a product designer role", "Product Designer Job Applications"),
    "product designer",
  );
  assert.equal(extractPageFilterPhrase("keep only Product Designer roles", "Jobs"), "Product Designer");
  assert.equal(extractPageFilterPhrase("Clear the mismatched ones", "Jobs"), "");
  assert.equal(
    extractPageFilterPhrase("Remove the bad ones", "Product Designer Job Applications"),
    "Product Designer",
  );

  const titleFilter = pageEditFromTitleFilter("product designer", inventory);
  assert.ok(titleFilter);
  assert.deepEqual(
    titleFilter.ops.map((op) => `${op.action}:${op.target}:${"id" in op ? op.id : ""}`),
    ["remove:block:b1", "remove:block:b2", "remove:item:i2"],
  );
  assert.equal(
    pageEditFromTitleFilter(
      "product designer",
      inventory.filter((entry) => entry.id === "i1"),
    ),
    null,
  );
});

test("plan chat prompt includes page inventory and pageEdit contract", async () => {
  const { planChatPrompt, recoverPageEditPrompt } = await import("./prompts.ts");
  const community: Community = {
    id: "c1",
    name: "Jobs",
    emoji: "✦",
    color: "neutral",
    type: "project",
    description: "",
    taste: emptyTaste(),
    schedule: "daily",
    captureEnabled: false,
    location: null,
    profileText: null,
    lastRunAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const prompt = planChatPrompt(community, [], "Remove anything that isn't Product Designer", "Page entries:\n- item:i2 | job | title=\"Engineer\"");
  assert.match(prompt.system, /pageEdit/);
  assert.match(prompt.system, /On-page filters/);
  assert.match(prompt.system, /never look/);
  assert.match(prompt.system, /clearest mismatches first/);
  assert.match(prompt.user, /Page entries/);
  assert.match(prompt.user, /item:i2/);
  assert.match(prompt.user, /"look":false/);
  assert.match(prompt.user, /Remove example/);
  assert.match(prompt.user, /"action":"remove"/);

  const recover = recoverPageEditPrompt(community, "Remove anything that isn't Product Designer", "Page entries:\n- item:i2 | job | title=\"Engineer\"");
  assert.match(recover.system, /mode "keep"/);
  assert.match(recover.system, /ids: \[\]/);
  assert.match(recover.user, /"mode":"keep"\|"remove"/);
  assert.match(recover.user, /item:MATCHING_ID/);
  assert.match(recover.user, /No matches example/);
});

test("planChatTurn forces look when find intent is refused after overload history", async () => {
  const { looksLikeLookIntent, planChatTurn } = await import("./agent.ts");
  assert.equal(looksLikeLookIntent("Find product designer listings from less than two weeks ago"), true);
  assert.equal(looksLikeLookIntent("Remove listings that aren't Product Designer"), false);

  const community: Community = {
    id: "c1",
    name: "Product Designer Job Applications",
    emoji: "✦",
    color: "neutral",
    type: "project",
    description: "",
    taste: emptyTaste(),
    schedule: "daily",
    captureEnabled: false,
    location: null,
    profileText: null,
    lastRunAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const model = {
    id: "test",
    async complete() {
      return {
        text: JSON.stringify({
          look: false,
          guidance: "",
          message: "Google's systems are still experiencing temporary overload.",
          recommendation: null,
          pageEdit: null,
        }),
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  };
  const plan = await planChatTurn(
    community,
    [
      { role: "assistant", text: "Google is temporarily overloaded. Try again in a moment." },
      { role: "user", text: "Find product designer listings from less than two weeks ago" },
    ],
    "Find product designer listings from less than two weeks ago",
    model,
    [],
  );
  assert.equal(plan.look, true);
  assert.match(plan.guidance, /product designer/i);
});

test("planChatTurn edit-intent parse failure does not search", async () => {
  const { looksLikePageEditIntent, planChatTurn } = await import("./agent.ts");
  const { pageInventoryFrom } = await import("./page-edit.ts");
  assert.equal(looksLikePageEditIntent("Remove listings that aren't Product Designer"), true);
  assert.equal(looksLikePageEditIntent("Find more Product Designer roles"), false);

  const community: Community = {
    id: "c1",
    name: "Jobs",
    emoji: "✦",
    color: "neutral",
    type: "project",
    description: "",
    taste: emptyTaste(),
    schedule: "daily",
    captureEnabled: false,
    location: null,
    profileText: null,
    lastRunAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const inventory = pageInventoryFrom(
    [],
    [
      {
        id: "i1",
        communityId: "c1",
        url: "https://jobs.example/pd",
        title: "Product Designer",
        summary: "Role",
        kind: "job",
        sourceId: null,
        foundAt: "2026-01-01T00:00:00.000Z",
        score: 0.9,
        status: null,
        eventDate: null,
        venue: null,
        price: null,
      },
      {
        id: "i2",
        communityId: "c1",
        url: "https://jobs.example/eng",
        title: "Software Engineer",
        summary: "Role",
        kind: "job",
        sourceId: null,
        foundAt: "2026-01-01T00:00:00.000Z",
        score: 0.8,
        status: null,
        eventDate: null,
        venue: null,
        price: null,
      },
      {
        id: "i3",
        communityId: "c1",
        url: "https://jobs.example/pm",
        title: "Product Manager - Postgres",
        summary: "Role",
        kind: "job",
        sourceId: null,
        foundAt: "2026-01-01T00:00:00.000Z",
        score: 0.7,
        status: null,
        eventDate: null,
        venue: null,
        price: null,
      },
      {
        id: "i4",
        communityId: "c1",
        url: "https://jobs.example/sec",
        title: "Product Security Engineer",
        summary: "Role",
        kind: "job",
        sourceId: null,
        foundAt: "2026-01-01T00:00:00.000Z",
        score: 0.6,
        status: null,
        eventDate: null,
        venue: null,
        price: null,
      },
    ],
  );

  const broken = await planChatTurn(
    community,
    [],
    "Remove listings that aren't a product designer role",
    {
      id: "test",
      async complete({ maxTokens }) {
        assert.ok((maxTokens ?? 0) >= 1200);
        return { text: "{look:true, truncated", inputTokens: 10, outputTokens: 5 };
      },
    },
    inventory,
  );
  assert.equal(broken.look, false);
  assert.ok(broken.pageEdit);
  assert.deepEqual(
    broken.pageEdit?.ops.map((op) => ("id" in op ? op.id : "")),
    ["i2", "i3", "i4"],
  );
  assert.match(broken.message, /aren't product designer/i);

  let recoverCalls = 0;
  const recovered = await planChatTurn(
    community,
    [],
    "Please remove any job listings that dont have a Product Designer role",
    {
      id: "test",
      async complete({ maxTokens, user }) {
        recoverCalls += 1;
        assert.ok((maxTokens ?? 0) >= 1200);
        if (recoverCalls === 1) return { text: "{look:true, truncated", inputTokens: 10, outputTokens: 5 };
        assert.match(user, /"mode":"keep"\|"remove"/);
        return {
          text: JSON.stringify({
            message: "I'll remove non Product Designer listings.",
            summary: "Remove non Product Designer listings",
            mode: "keep",
            ids: ["item:i1"],
          }),
          inputTokens: 10,
          outputTokens: 40,
        };
      },
    },
    inventory,
  );
  assert.equal(recoverCalls, 2);
  assert.equal(recovered.look, false);
  assert.ok(recovered.pageEdit);
  assert.deepEqual(recovered.pageEdit?.ops, [
    { action: "remove", target: "item", id: "i2" },
    { action: "remove", target: "item", id: "i3" },
    { action: "remove", target: "item", id: "i4" },
  ]);
  assert.match(recovered.message, /remove non Product Designer/i);

  let nullEditCalls = 0;
  const fromNullEdit = await planChatTurn(
    community,
    [],
    "Please remove any job listings that dont have a Product Designer role",
    {
      id: "test",
      async complete() {
        nullEditCalls += 1;
        if (nullEditCalls === 1) {
          return {
            text: JSON.stringify({
              look: false,
              guidance: "",
              message: "I'll clean the board.",
              recommendation: { kind: "not-a-source", label: "bad" },
              pageEdit: { summary: "Nope", ops: [{ action: "remove", target: "item", id: "missing" }] },
            }),
            inputTokens: 10,
            outputTokens: 20,
          };
        }
        return {
          text: JSON.stringify({
            message: "I'll remove the engineer role.",
            summary: "Remove Software Engineer",
            mode: "remove",
            ids: ["item:i2"],
          }),
          inputTokens: 10,
          outputTokens: 20,
        };
      },
    },
    inventory,
  );
  assert.equal(nullEditCalls, 2);
  assert.equal(fromNullEdit.look, false);
  assert.deepEqual(fromNullEdit.pageEdit?.ops, [{ action: "remove", target: "item", id: "i2" }]);

  const fromNullEditFallback = await planChatTurn(
    community,
    [],
    "Please remove any job listings that dont have a Product Designer role",
    {
      id: "test",
      async complete() {
        return {
          text: JSON.stringify({
            look: true,
            guidance: "product designer",
            message: "Looking…",
            recommendation: null,
            pageEdit: null,
          }),
          inputTokens: 10,
          outputTokens: 20,
        };
      },
    },
    inventory,
  );
  assert.equal(fromNullEditFallback.look, false);
  assert.deepEqual(
    fromNullEditFallback.pageEdit?.ops.map((op) => ("id" in op ? op.id : "")),
    ["i2", "i3", "i4"],
  );

  const failedClosed = await planChatTurn(
    community,
    [],
    "Clear the mismatched ones",
    {
      id: "test",
      async complete() {
        return { text: "{look:true, truncated", inputTokens: 10, outputTokens: 5 };
      },
    },
    inventory,
  );
  assert.equal(failedClosed.look, false);
  assert.equal(failedClosed.pageEdit, null);
  assert.match(failedClosed.message, /couldn't prepare those board changes/i);

  let seenMaxTokens = 0;
  const valid = await planChatTurn(
    community,
    [],
    "Please remove any job listings that dont have a Product Designer role",
    {
      id: "test",
      async complete({ maxTokens }) {
        seenMaxTokens = maxTokens ?? 0;
        return {
          text: JSON.stringify({
            look: "true",
            guidance: "only Product Designer",
            message: "I'll remove non Product Designer listings.",
            recommendation: null,
            pageEdit: {
              summary: "Remove non Product Designer listings",
              ops: [{ action: "remove", target: "item", id: "i2" }],
            },
          }),
          inputTokens: 10,
          outputTokens: 40,
        };
      },
    },
    inventory,
  );
  assert.ok(seenMaxTokens >= 1200);
  assert.equal(valid.look, false);
  assert.ok(valid.pageEdit);
  assert.deepEqual(valid.pageEdit?.ops, [{ action: "remove", target: "item", id: "i2" }]);
});
