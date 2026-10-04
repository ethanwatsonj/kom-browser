import assert from "node:assert/strict";
import test from "node:test";
import { previewFromHtml, readPagePreview } from "./page-preview.ts";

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
