export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

export const DEFAULT_WINDOW_WIDTH = 1280;
export const DEFAULT_WINDOW_HEIGHT = 860;
export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 680;

function finiteInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined;
}

export function sanitizeWindowState(raw: unknown): WindowBounds {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT, maximized: false };
  }
  const obj = raw as Record<string, unknown>;
  const rawWidth = finiteInt(obj.width);
  const rawHeight = finiteInt(obj.height);
  const width = rawWidth !== undefined ? Math.max(MIN_WINDOW_WIDTH, rawWidth) : DEFAULT_WINDOW_WIDTH;
  const height = rawHeight !== undefined ? Math.max(MIN_WINDOW_HEIGHT, rawHeight) : DEFAULT_WINDOW_HEIGHT;
  const x = finiteInt(obj.x);
  const y = finiteInt(obj.y);
  const maximized = obj.maximized === true;
  if (x !== undefined && y !== undefined) {
    return { x, y, width, height, maximized };
  }
  return { width, height, maximized };
}

export function rectIntersection(
  a: { x: number; y: number; width: number; height: number },
  b: DisplayWorkArea,
): { width: number; height: number; area: number } {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return { width, height, area: width * height };
}

function clampSizeToWorkArea(width: number, height: number, area: DisplayWorkArea): { width: number; height: number } {
  const maxWidth = Math.max(1, Math.round(area.width));
  const maxHeight = Math.max(1, Math.round(area.height));
  const nextWidth = maxWidth >= MIN_WINDOW_WIDTH
    ? Math.max(MIN_WINDOW_WIDTH, Math.min(width, maxWidth))
    : Math.min(width, maxWidth);
  const nextHeight = maxHeight >= MIN_WINDOW_HEIGHT
    ? Math.max(MIN_WINDOW_HEIGHT, Math.min(height, maxHeight))
    : Math.min(height, maxHeight);
  return { width: nextWidth, height: nextHeight };
}

function isRectVisibleOnWorkArea(
  rect: { x: number; y: number; width: number; height: number },
  area: DisplayWorkArea,
): boolean {
  const overlap = rectIntersection(rect, area);
  const minVisibleW = Math.min(120, Math.max(40, Math.floor(rect.width / 2)));
  const minVisibleH = Math.min(60, Math.max(30, Math.floor(rect.height / 2)));
  if (overlap.width < minVisibleW || overlap.height < minVisibleH) return false;
  // Title bar top must remain reachable on screen.
  return rect.y >= area.y - 12 && rect.y <= area.y + area.height - 48;
}

export function resolveWindowBounds(
  savedRaw: unknown,
  displays: readonly DisplayWorkArea[],
  primaryWorkArea?: DisplayWorkArea,
  matchedWorkArea?: DisplayWorkArea,
): WindowBounds {
  const saved = sanitizeWindowState(savedRaw);
  const fallbackArea = primaryWorkArea ?? displays[0];
  if (!fallbackArea) return saved;

  if (saved.x === undefined || saved.y === undefined) {
    const sized = clampSizeToWorkArea(saved.width, saved.height, fallbackArea);
    return { width: sized.width, height: sized.height, maximized: saved.maximized };
  }

  const savedRect = { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
  const candidates = matchedWorkArea ? [matchedWorkArea, ...displays] : [...displays];
  let chosenArea: DisplayWorkArea | null = null;
  let bestArea = 0;

  for (const area of candidates) {
    if (!isRectVisibleOnWorkArea(savedRect, area)) continue;
    const overlap = rectIntersection(savedRect, area).area;
    if (overlap > bestArea) {
      bestArea = overlap;
      chosenArea = area;
    }
  }

  if (chosenArea) {
    const sized = clampSizeToWorkArea(saved.width, saved.height, chosenArea);
    const maxX = chosenArea.x + Math.max(0, chosenArea.width - sized.width);
    const maxY = chosenArea.y + Math.max(0, chosenArea.height - sized.height);
    const x = Math.min(Math.max(saved.x, chosenArea.x), maxX);
    const y = Math.min(Math.max(saved.y, chosenArea.y), maxY);
    return { x, y, width: sized.width, height: sized.height, maximized: saved.maximized };
  }

  // Saved monitor disappeared or window was off-screen: recenter safely on primary display.
  const sized = clampSizeToWorkArea(saved.width, saved.height, fallbackArea);
  return {
    x: fallbackArea.x + Math.round((fallbackArea.width - sized.width) / 2),
    y: fallbackArea.y + Math.round((fallbackArea.height - sized.height) / 2),
    width: sized.width,
    height: sized.height,
    maximized: saved.maximized,
  };
}
