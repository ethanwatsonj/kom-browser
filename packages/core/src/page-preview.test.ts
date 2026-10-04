import assert from "node:assert/strict";
import test from "node:test";
import { previewFromDocument, previewFromHtml, readPagePreview } from "./page-preview.ts";

const PAGE = "https://rauno.me/craft";

test("page preview reads open graph tags in either attribute order", () => {
  const preview = previewFromHtml(
    `<html><head>
      <title>Ignored</title>
      <meta content="A studio site" name="description">
      <meta content="Craft &amp; care" property="og:title">
      <meta property="og:description" content="Interfaces, slowly.">
      <meta property="og:image" content="/og.png">
      <meta property="og:site_name" content="Rauno">
      <link rel="icon" href="/favicon.png">
    </head></html>`,
    PAGE,
  );
  assert.equal(preview.title, "Craft & care");
  assert.equal(preview.description, "Interfaces, slowly.");
  assert.equal(preview.image, "https://rauno.me/og.png");
  assert.equal(preview.icon, "https://rauno.me/favicon.png");
  assert.equal(preview.site, "Rauno");
});

test("page preview decodes a named dash in the title", () => {
  const preview = previewFromHtml(
    `<title>Bibliography &mdash; Hudson River Art Trail</title><meta property="og:site_name" content="Hudson River Art Trail">`,
    "https://www.hudsonriverschool.org/bibliography",
  );
  assert.equal(preview.title, "Bibliography — Hudson River Art Trail");
  assert.equal(preview.site, "Hudson River Art Trail");
});

test("page preview reads a label from the open document", () => {
  const preview = previewFromDocument(
    {
      title: "Wine cup",
      description: "A ceramic cup.",
      image: "https://images.metmuseum.org/cup.jpg",
      imageWidth: "1200",
      imageHeight: "800",
      icon: "https://www.metmuseum.org/icon.png",
      site: "The Met",
    },
    "https://www.metmuseum.org/art/collection/search/10481",
  );
  assert.equal(preview.title, "Wine cup");
  assert.equal(preview.description, "A ceramic cup.");
  assert.equal(preview.image, "https://images.metmuseum.org/cup.jpg");
  assert.equal(preview.imageWidth, 1200);
  assert.equal(preview.imageHeight, 800);
  assert.equal(preview.icon, "https://www.metmuseum.org/icon.png");
  assert.equal(preview.site, "The Met");
});

test("page preview falls back to the document title and favicon", () => {
  const preview = previewFromHtml(`<title>Notes &#8212; Studio</title>`, PAGE);
  assert.equal(preview.title, "Notes — Studio");
  assert.equal(preview.site, "rauno.me");
  assert.equal(preview.icon, "https://rauno.me/favicon.ico");
  assert.equal(preview.image, "");
});

test("page preview drops private and non-https images", () => {
  const preview = previewFromHtml(
    `<meta property="og:image" content="http://192.168.1.4/secret.png">
     <link rel="icon" href="javascript:alert(1)">`,
    PAGE,
  );
  assert.equal(preview.image, "");
  assert.equal(preview.icon, "https://rauno.me/favicon.ico");
});

test("page preview does not fetch a sensitive host", async () => {
  let called = false;
  const preview = await readPagePreview("https://chase.com/account", async () => {
    called = true;
    return new Response("<title>Nope</title>");
  });
  assert.equal(called, false);
  assert.equal(preview.title, "");
});

test("page preview uses the fetched title", async () => {
  const preview = await readPagePreview(PAGE, async () => {
    return new Response(`<meta property="og:title" content="Craft">`, {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  });
  assert.equal(preview.title, "Craft");
  assert.equal(preview.site, "rauno.me");
});

const CASE_STUDY = `<html><head>
  <title>Ethan Watson</title>
  <meta property="og:title" content="Ethan Watson">
  <meta property="og:description" content="A pragmatic-yet-playful product designer and systems thinker.">
  <meta property="og:image" content="https://framerusercontent.com/images/logo.png">
  <link rel="icon" href="/favicon.png">
</head><body>
  <h1>SIMnet <span>Assignment</span> Manager</h1>
  <p>For 40,000+ faculty each semester, specialists were the only way to manage assignments.</p>
  <img width="1280" height="1280" sizes="(min-width: 1000px) 24px, (max-width: 809.98px) 24px" src="https://framerusercontent.com/images/avatar.png">
  <img width="3820" height="1612" sizes="(min-width: 1000px) min(100vw, 1400px)" srcset="https://framerusercontent.com/images/hero.png?scale-down-to=512 512w, https://framerusercontent.com/images/hero.png 3820w">
  <video src="https://framerusercontent.com/assets/demo.mp4"></video>
  <video src="http://192.168.1.4/private.mp4"></video>
</body></html>`;

test("page preview keeps the open graph image size", () => {
  const preview = previewFromHtml(
    `<meta property="og:image" content="/og.png">
     <meta property="og:image:width" content="1200">
     <meta property="og:image:height" content="630">`,
    PAGE,
  );
  assert.equal(preview.image, "https://rauno.me/og.png");
  assert.equal(preview.imageWidth, 1200);
  assert.equal(preview.imageHeight, 630);
});

test("page preview uses the page heading, image, and video when open graph is only the site", () => {
  const preview = previewFromHtml(CASE_STUDY, "https://ethanwatsup.com/assignment-manager");
  assert.equal(preview.title, "SIMnet Assignment Manager");
  assert.match(preview.description, /40,000\+ faculty/);
  assert.equal(preview.image, "https://framerusercontent.com/images/hero.png");
  assert.equal(preview.imageWidth, 3820);
  assert.equal(preview.imageHeight, 1612);
  assert.equal(preview.video, "https://framerusercontent.com/assets/demo.mp4");
  assert.equal(preview.site, "ethanwatsup.com");
  assert.equal(preview.icon, "https://ethanwatsup.com/favicon.png");
});

test("page preview keeps the site card on the home page", () => {
  const preview = previewFromHtml(CASE_STUDY, "https://ethanwatsup.com/");
  assert.equal(preview.title, "Ethan Watson");
  assert.equal(preview.image, "https://framerusercontent.com/images/logo.png");
  assert.equal(preview.video, "");
});

test("page preview keeps a title written for that page", () => {
  const preview = previewFromHtml(
    `<title>Ethan Watson (@ethanwatsup) / X</title>
     <meta property="og:title" content="Ethan Watson (@ethanwatsup) on X">
     <meta property="og:image" content="https://pbs.twimg.com/corgi.jpg">
     <h1>Ethan Watson</h1>
     <video src="https://cdn.example/loop.mp4"></video>`,
    "https://x.com/ethanwatsup",
  );
  assert.equal(preview.title, "Ethan Watson (@ethanwatsup) on X");
  assert.equal(preview.image, "https://pbs.twimg.com/corgi.jpg");
  assert.equal(preview.video, "");
});

test("page preview reads the body past a large stylesheet", async () => {
  const css = "a".repeat(160_000);
  const preview = await readPagePreview("https://ethanwatsup.com/grabbit", async () => {
    return new Response(`<style>${css}</style><title>Ethan Watson</title><meta property="og:title" content="Ethan Watson"><h1>Grabbit</h1><p>Raising the bar on how designers organize themselves and communicate with others.</p><video src="https://framerusercontent.com/assets/grabbit.mp4"></video>`, {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  });
  assert.equal(preview.title, "Grabbit");
  assert.match(preview.description, /designers organize/);
  assert.equal(preview.video, "https://framerusercontent.com/assets/grabbit.mp4");
});
