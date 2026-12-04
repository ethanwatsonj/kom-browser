import assert from "node:assert/strict";
import test from "node:test";
import { shouldUseKernel } from "./kernel-route.ts";

const htmlHeaders = { accept: "text/html,application/xhtml+xml" };

test("routes HTML page loads to Kernel", () => {
  assert.equal(shouldUseKernel("https://example.com/post", { headers: htmlHeaders }), true);
});

test("keeps GitHub API and job boards on local fetch", () => {
  assert.equal(
    shouldUseKernel("https://api.github.com/repos/a/b/releases", {
      headers: { accept: "application/vnd.github+json", "user-agent": "Kom/0.1" },
    }),
    false,
  );
  assert.equal(
    shouldUseKernel("https://boards-api.greenhouse.io/v1/boards/acme/jobs", {
      headers: { "user-agent": "Kom/0.1" },
    }),
    false,
  );
});

test("skips sensitive and blocked hosts", () => {
  assert.equal(shouldUseKernel("https://mail.google.com/inbox", { headers: htmlHeaders }), false);
  assert.equal(shouldUseKernel("https://www.linkedin.com/in/someone", { headers: htmlHeaders }), false);
});

test("skips feeds and bare requests without HTML accept", () => {
  assert.equal(shouldUseKernel("https://example.com/feed.xml", { headers: { accept: "application/rss+xml" } }), false);
  assert.equal(shouldUseKernel("https://example.com/about", { headers: { "user-agent": "Kom/0.1" } }), false);
});
