import type { PathCommand, Rect } from './types.js';

/** A 2D point. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A polyline from flattening one subpath. */
export interface Polyline {
  readonly points: readonly Point[];
  readonly closed: boolean;
}

/** Moves every point in `commands` by (dx, dy). */
export function translateCommands(
  commands: readonly PathCommand[],
  dx: number,
  dy: number,
): PathCommand[] {
  return transformCommands(commands, (p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** Scales every point in `commands` about the origin. */
export function scaleCommands(
  commands: readonly PathCommand[],
  sx: number,
  sy: number = sx,
): PathCommand[] {
  return transformCommands(commands, (p) => ({ x: p.x * sx, y: p.y * sy }));
}

/** Applies `map` to every point (end and control points) in `commands`. */
export function transformCommands(
  commands: readonly PathCommand[],
  map: (point: Point) => Point,
): PathCommand[] {
  return commands.map((command): PathCommand => {
    switch (command.type) {
      case 'M':
      case 'L':
        return { type: command.type, ...map(command) };
      case 'Q': {
        const c1 = map({ x: command.x1, y: command.y1 });
        return { type: 'Q', x1: c1.x, y1: c1.y, ...map(command) };
      }
      case 'C': {
        const c1 = map({ x: command.x1, y: command.y1 });
        const c2 = map({ x: command.x2, y: command.y2 });
        return {
          type: 'C',
          x1: c1.x,
          y1: c1.y,
          x2: c2.x,
          y2: c2.y,
          ...map(command),
        };
      }
      case 'Z':
        return command;
    }
  });
}

/** Maximum recursion depth when subdividing curves. */
const MAX_SUBDIVISION_DEPTH = 16;

/**
 * Converts path commands to polylines. Curves are split until each straight
 * segment is within `tolerance` of the true curve.
 */
export function flattenCommands(
  commands: readonly PathCommand[],
  tolerance = 0.02,
): Polyline[] {
  const polylines: Polyline[] = [];
  let current: Point[] = [];
  let start: Point = { x: 0, y: 0 };
  let pen: Point = { x: 0, y: 0 };

  const finish = (closed: boolean): void => {
    if (current.length > 1) polylines.push({ points: current, closed });
    current = [];
  };

  for (const command of commands) {
    switch (command.type) {
      case 'M':
        finish(false);
        pen = { x: command.x, y: command.y };
        start = pen;
        current = [pen];
        break;
      case 'L':
        pen = { x: command.x, y: command.y };
        if (!samePoint(current.at(-1), pen)) current.push(pen);
        break;
      case 'Q': {
        const end = { x: command.x, y: command.y };
        // Elevate to a cubic so one subdivision routine handles both.
        const c1 = lerp(pen, { x: command.x1, y: command.y1 }, 2 / 3);
        const c2 = lerp(end, { x: command.x1, y: command.y1 }, 2 / 3);
        subdivideCubic(pen, c1, c2, end, tolerance, current, 0);
        pen = end;
        break;
      }
      case 'C': {
        const end = { x: command.x, y: command.y };
        subdivideCubic(
          pen,
          { x: command.x1, y: command.y1 },
          { x: command.x2, y: command.y2 },
          end,
          tolerance,
          current,
          0,
        );
        pen = end;
        break;
      }
      case 'Z':
        finish(true);
        pen = start;
        break;
    }
  }
  finish(false);
  return polylines;
}

/** Appends points approximating a cubic Bézier (excluding `p0`) to `out`. */
function subdivideCubic(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  tolerance: number,
  out: Point[],
  depth: number,
): void {
  const flatEnough =
    distanceToLine(p1, p0, p3) <= tolerance &&
    distanceToLine(p2, p0, p3) <= tolerance;
  if (flatEnough || depth >= MAX_SUBDIVISION_DEPTH) {
    out.push(p3);
    return;
  }
  // de Casteljau split at t = 0.5.
  const p01 = lerp(p0, p1, 0.5);
  const p12 = lerp(p1, p2, 0.5);
  const p23 = lerp(p2, p3, 0.5);
  const p012 = lerp(p01, p12, 0.5);
  const p123 = lerp(p12, p23, 0.5);
  const mid = lerp(p012, p123, 0.5);
  subdivideCubic(p0, p01, p012, mid, tolerance, out, depth + 1);
  subdivideCubic(mid, p123, p23, p3, tolerance, out, depth + 1);
}

function samePoint(a: Point | undefined, b: Point): boolean {
  return a !== undefined && a.x === b.x && a.y === b.y;
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** Distance from `p` to the segment a–b (to `a` when a and b coincide). */
function distanceToLine(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / length;
}

/**
 * Tight bounding box of `commands` (curves are flattened finely), or `null`
 * when there are no points.
 */
export function boundsOfCommands(
  commands: readonly PathCommand[],
): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const polyline of flattenCommands(commands, 0.005)) {
    for (const p of polyline.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Closed rectangle outline. */
export function rectPath(rect: Rect): PathCommand[] {
  const { x, y, width, height } = rect;
  return [
    { type: 'M', x, y },
    { type: 'L', x: x + width, y },
    { type: 'L', x: x + width, y: y + height },
    { type: 'L', x, y: y + height },
    { type: 'Z' },
  ];
}

/** Cubic-Bézier circle-quadrant constant. */
const KAPPA = 0.5522847498;

/** Closed rounded-rectangle outline; the radius is clamped to fit. */
export function roundedRectPath(rect: Rect, radius: number): PathCommand[] {
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
  if (r === 0) return rectPath(rect);
  const { x, y, width: w, height: h } = rect;
  const k = r * KAPPA;
  return [
    { type: 'M', x: x + r, y },
    { type: 'L', x: x + w - r, y },
    {
      type: 'C',
      x1: x + w - r + k,
      y1: y,
      x2: x + w,
      y2: y + r - k,
      x: x + w,
      y: y + r,
    },
    { type: 'L', x: x + w, y: y + h - r },
    {
      type: 'C',
      x1: x + w,
      y1: y + h - r + k,
      x2: x + w - r + k,
      y2: y + h,
      x: x + w - r,
      y: y + h,
    },
    { type: 'L', x: x + r, y: y + h },
    {
      type: 'C',
      x1: x + r - k,
      y1: y + h,
      x2: x,
      y2: y + h - r + k,
      x,
      y: y + h - r,
    },
    { type: 'L', x, y: y + r },
    { type: 'C', x1: x, y1: y + r - k, x2: x + r - k, y2: y, x: x + r, y },
    { type: 'Z' },
  ];
}

/** Closed ellipse (or circle) outline from four cubic arcs. */
export function ellipsePath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): PathCommand[] {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return [
    { type: 'M', x: cx + rx, y: cy },
    {
      type: 'C',
      x1: cx + rx,
      y1: cy + ky,
      x2: cx + kx,
      y2: cy + ry,
      x: cx,
      y: cy + ry,
    },
    {
      type: 'C',
      x1: cx - kx,
      y1: cy + ry,
      x2: cx - rx,
      y2: cy + ky,
      x: cx - rx,
      y: cy,
    },
    {
      type: 'C',
      x1: cx - rx,
      y1: cy - ky,
      x2: cx - kx,
      y2: cy - ry,
      x: cx,
      y: cy - ry,
    },
    {
      type: 'C',
      x1: cx + kx,
      y1: cy - ry,
      x2: cx + rx,
      y2: cy - ky,
      x: cx + rx,
      y: cy,
    },
    { type: 'Z' },
  ];
}

/** Open straight line from (x1, y1) to (x2, y2). */
export function linePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): PathCommand[] {
  return [
    { type: 'M', x: x1, y: y1 },
    { type: 'L', x: x2, y: y2 },
  ];
}

/** Formats a number for SVG output: fixed precision, no trailing zeros. */
export function formatNumber(value: number, precision = 3): string {
  const rounded = Number(value.toFixed(precision));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/** Serializes commands as an SVG path `d` attribute. */
export function toSvgPathData(
  commands: readonly PathCommand[],
  precision = 3,
): string {
  const n = (value: number): string => formatNumber(value, precision);
  return commands
    .map((command) => {
      switch (command.type) {
        case 'M':
        case 'L':
          return `${command.type}${n(command.x)} ${n(command.y)}`;
        case 'Q':
          return `Q${n(command.x1)} ${n(command.y1)} ${n(command.x)} ${n(command.y)}`;
        case 'C':
          return `C${n(command.x1)} ${n(command.y1)} ${n(command.x2)} ${n(command.y2)} ${n(command.x)} ${n(command.y)}`;
        case 'Z':
          return 'Z';
      }
    })
    .join('');
}
