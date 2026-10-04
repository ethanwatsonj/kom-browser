import assert from "node:assert/strict";
import test from "node:test";
import { parseWindowPlacement, placementOnScreen, windowDefault, windowFrame, windowMin } from "./window-state.ts";

const laptop = { x: 0, y: 0, width: 1512, height: 982 };

test("restores a saved frame that still fits a display", () => {
  const frame = windowFrame(
    { x: 40, y: 80, width: 1100, height: 700, maximized: false, fullscreen: false },
    [laptop],
  );
  assert.deepEqual(frame, { x: 40, y: 80, width: 1100, height: 700, maximized: false, fullscreen: false });
});

test("keeps size and drops position when the display is gone", () => {
  const frame = windowFrame(
    { x: 4000, y: 100, width: 1400, height: 900, maximized: true, fullscreen: false },
    [laptop],
  );
  assert.equal(frame.x, undefined);
  assert.equal(frame.y, undefined);
  assert.equal(frame.width, 1400);
  assert.equal(frame.height, 900);
  assert.equal(frame.maximized, false);
});

test("uses the default size when nothing was saved", () => {
  const frame = windowFrame(null, [laptop]);
  assert.equal(frame.width, windowDefault.width);
  assert.equal(frame.height, windowDefault.height);
  assert.equal(frame.x, undefined);
});

test("clamps a saved size up to the minimum", () => {
  const frame = windowFrame(
    { x: 10, y: 10, width: 100, height: 100, maximized: false, fullscreen: false },
    [laptop],
  );
  assert.equal(frame.width, windowMin.width);
  assert.equal(frame.height, windowMin.height);
});

test("rejects a corrupt placement", () => {
  assert.equal(parseWindowPlacement(null), null);
  assert.equal(parseWindowPlacement({ x: 0, y: 0, width: 0, height: 800 }), null);
  assert.equal(parseWindowPlacement({ x: "0", y: 0, width: 1200, height: 800 }), null);
});

test("treats a window that only clips the display as off-screen", () => {
  assert.equal(placementOnScreen({ x: 1500, y: 0, width: 1280, height: 860 }, [laptop]), false);
  assert.equal(placementOnScreen({ x: -1200, y: 40, width: 1280, height: 860 }, [laptop]), true);
});
