export const windowMin = { width: 960, height: 640 };
export const windowDefault = { width: 1280, height: 860 };

export type WindowPlacement = {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
};

export type DisplayArea = { x: number; y: number; width: number; height: number };

export type WindowFrame = {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
};

const maxEdge = 20000;
const minVisibleWidth = 80;
const minVisibleHeight = 48;

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseWindowPlacement(value: unknown): WindowPlacement | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const x = finite(record.x);
  const y = finite(record.y);
  const width = finite(record.width);
  const height = finite(record.height);
  if (x === null || y === null || width === null || height === null) return null;
  if (width < 1 || height < 1 || width > maxEdge || height > maxEdge) return null;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    maximized: record.maximized === true,
    fullscreen: record.fullscreen === true,
  };
}

function overlap(start: number, length: number, areaStart: number, areaLength: number): number {
  const end = Math.min(start + length, areaStart + areaLength);
  const begin = Math.max(start, areaStart);
  return end - begin;
}

export function placementOnScreen(placement: Pick<WindowPlacement, "x" | "y" | "width" | "height">, displays: DisplayArea[]): boolean {
  return displays.some((display) => {
    return overlap(placement.x, placement.width, display.x, display.width) >= minVisibleWidth
      && overlap(placement.y, placement.height, display.y, display.height) >= minVisibleHeight;
  });
}

function clampSize(value: number | undefined, fallback: number, min: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(maxEdge, Math.max(min, Math.round(value)));
}

export function windowFrame(placement: WindowPlacement | null, displays: DisplayArea[]): WindowFrame {
  const width = clampSize(placement?.width, windowDefault.width, windowMin.width);
  const height = clampSize(placement?.height, windowDefault.height, windowMin.height);
  const positioned = placement !== null && placementOnScreen({ ...placement, width, height }, displays);
  return {
    x: positioned ? placement.x : undefined,
    y: positioned ? placement.y : undefined,
    width,
    height,
    maximized: Boolean(positioned && placement.maximized && !placement.fullscreen),
    fullscreen: Boolean(positioned && placement.fullscreen),
  };
}
