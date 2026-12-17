import { err, ok, type Result } from './result.js';
import type { PathCommand } from './types.js';

/** A 2D affine matrix [a, b, c, d, e, f] (SVG order). */
export type Matrix = readonly [number, number, number, number, number, number];

/** A point. */
type XY = { readonly x: number; readonly y: number };

export const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];

/** `m` applied after `n` (i.e. m × n). */
export function multiplyMatrix(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/** Parses an SVG `transform` attribute. */
export function parseTransform(value: string | null): Result<Matrix> {
  if (!value?.trim()) return ok(IDENTITY_MATRIX);
  let result: Matrix = IDENTITY_MATRIX;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let consumed = '';
  for (const match of value.matchAll(re)) {
    consumed += match[0];
    const args = (match[2].match(NUMBER) ?? []).map(Number);
    let m: Matrix;
    switch (match[1]) {
      case 'matrix':
        if (args.length !== 6) return err(`Bad transform: ${match[0]}`);
        m = args as unknown as Matrix;
        break;
      case 'translate':
        m = [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0];
        break;
      case 'scale':
        m = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const rad = ((args[0] ?? 0) * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const [cx = 0, cy = 0] = args.slice(1);
        m = multiplyMatrix(
          multiplyMatrix([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]),
          [1, 0, 0, 1, -cx, -cy],
        );
        break;
      }
      case 'skewX':
        m = [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      default:
        m = [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    }
    result = multiplyMatrix(result, m);
  }
  if (consumed.length === 0) return err(`Unsupported transform: ${value}`);
  return ok(result);
}

/** Applies a matrix to every point. */
export function transformPath(
  commands: readonly PathCommand[],
  m: Matrix,
): PathCommand[] {
  const p = (x: number, y: number): { x: number; y: number } => ({
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  });
  return commands.map((c): PathCommand => {
    switch (c.type) {
      case 'M':
      case 'L':
        return { type: c.type, ...p(c.x, c.y) };
      case 'Q': {
        const c1 = p(c.x1, c.y1);
        return { type: 'Q', x1: c1.x, y1: c1.y, ...p(c.x, c.y) };
      }
      case 'C': {
        const c1 = p(c.x1, c.y1);
        const c2 = p(c.x2, c.y2);
        return {
          type: 'C',
          x1: c1.x,
          y1: c1.y,
          x2: c2.x,
          y2: c2.y,
          ...p(c.x, c.y),
        };
      }
      case 'Z':
        return c;
    }
  });
}

const ARG_COUNTS: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/**
 * Parses SVG path data into absolute M/L/Q/C/Z commands. Handles relative
 * commands, implicit repeats, H/V, smooth curves and elliptical arcs
 * (converted to cubic Béziers).
 */
export function parsePathData(d: string): Result<PathCommand[]> {
  const tokens = d.match(
    /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g,
  );
  if (!tokens) return ok([]);
  if (tokens[0] !== 'M' && tokens[0] !== 'm') {
    return err('Path data must start with a move (M) command.');
  }
  const out: PathCommand[] = [];
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  // Last control point, for S and T reflection.
  let lastCubic: XY | null = null;
  let lastQuad: XY | null = null;

  const isCommand = (t: string): boolean => /^[A-Za-z]$/.test(t);
  // Arc flags may be packed ("a1 1 0 01 5 5"); split them on demand.
  const readFlag = (): number => {
    const t = tokens[i];
    if (t === '0' || t === '1') {
      i++;
      return Number(t);
    }
    if (/^[01]/.test(t)) {
      tokens[i] = t.slice(1);
      return Number(t[0]);
    }
    throw new Error(`Bad arc flag "${t}"`);
  };

  try {
    while (i < tokens.length) {
      if (isCommand(tokens[i])) {
        cmd = tokens[i++];
      } else if (!cmd) {
        return err('Path data must start with a command.');
      }
      const upper = cmd.toUpperCase();
      const relative = cmd !== upper;
      if (upper === 'Z') {
        out.push({ type: 'Z' });
        x = startX;
        y = startY;
        lastCubic = lastQuad = null;
        continue;
      }
      const count = ARG_COUNTS[upper];
      const args: number[] = [];
      for (let k = 0; k < count; k++) {
        if (upper === 'A' && (k === 3 || k === 4)) {
          args.push(readFlag());
          continue;
        }
        const t = tokens[i];
        if (t === undefined || isCommand(t)) {
          return err(`Path command ${cmd} is missing numbers.`);
        }
        args.push(Number(t));
        i++;
      }
      const ox = relative ? x : 0;
      const oy = relative ? y : 0;
      let nextCubic: XY | null = null;
      let nextQuad: XY | null = null;

      switch (upper) {
        case 'M':
          x = ox + args[0];
          y = oy + args[1];
          startX = x;
          startY = y;
          out.push({ type: 'M', x, y });
          // Further pairs after M are implicit lineto.
          cmd = relative ? 'l' : 'L';
          break;
        case 'L':
          x = ox + args[0];
          y = oy + args[1];
          out.push({ type: 'L', x, y });
          break;
        case 'H':
          x = ox + args[0];
          out.push({ type: 'L', x, y });
          break;
        case 'V':
          y = oy + args[0];
          out.push({ type: 'L', x, y });
          break;
        case 'C': {
          const c = {
            type: 'C' as const,
            x1: ox + args[0],
            y1: oy + args[1],
            x2: ox + args[2],
            y2: oy + args[3],
            x: ox + args[4],
            y: oy + args[5],
          };
          out.push(c);
          nextCubic = { x: c.x2, y: c.y2 };
          x = c.x;
          y = c.y;
          break;
        }
        case 'S': {
          const r: XY = lastCubic
            ? { x: 2 * x - lastCubic.x, y: 2 * y - lastCubic.y }
            : { x, y };
          const c: Extract<PathCommand, { type: 'C' }> = {
            type: 'C',
            x1: r.x,
            y1: r.y,
            x2: ox + args[0],
            y2: oy + args[1],
            x: ox + args[2],
            y: oy + args[3],
          };
          out.push(c);
          nextCubic = { x: c.x2, y: c.y2 };
          x = c.x;
          y = c.y;
          break;
        }
        case 'Q': {
          const q = {
            type: 'Q' as const,
            x1: ox + args[0],
            y1: oy + args[1],
            x: ox + args[2],
            y: oy + args[3],
          };
          out.push(q);
          nextQuad = { x: q.x1, y: q.y1 };
          x = q.x;
          y = q.y;
          break;
        }
        case 'T': {
          const r: XY = lastQuad
            ? { x: 2 * x - lastQuad.x, y: 2 * y - lastQuad.y }
            : { x, y };
          const q = {
            type: 'Q' as const,
            x1: r.x,
            y1: r.y,
            x: ox + args[0],
            y: oy + args[1],
          };
          out.push(q);
          nextQuad = r;
          x = q.x;
          y = q.y;
          break;
        }
        case 'A': {
          const ex = ox + args[5];
          const ey = oy + args[6];
          out.push(
            ...arcToCubics(
              x,
              y,
              args[0],
              args[1],
              args[2],
              args[3] === 1,
              args[4] === 1,
              ex,
              ey,
            ),
          );
          x = ex;
          y = ey;
          break;
        }
      }
      lastCubic = nextCubic;
      lastQuad = nextQuad;
    }
  } catch (error) {
    return err(
      `Could not read path data: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (
    out.some(
      (c) =>
        c.type !== 'Z' &&
        Object.values(c).some(
          (v) => typeof v === 'number' && !Number.isFinite(v),
        ),
    )
  ) {
    return err('Path data contains invalid numbers.');
  }
  return ok(out);
}

/**
 * Converts an SVG elliptical arc to cubic Béziers (SVG 1.1 implementation
 * notes F.6), at most 90° per segment.
 */
export function arcToCubics(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  angleDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
): PathCommand[] {
  if (x1 === x2 && y1 === y2) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [{ type: 'L', x: x2, y: y2 }];
  const phi = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (largeArc === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;

  const angle = (ux: number, uy: number, vx: number, vy: number): number => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry,
  );
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;

  const segments = Math.ceil(Math.abs(delta) / (Math.PI / 2));
  const step = delta / segments;
  const k = (4 / 3) * Math.tan(step / 4);
  const point = (t: number): { x: number; y: number } => ({
    x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin,
    y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos,
  });
  const deriv = (t: number): { x: number; y: number } => ({
    x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin,
    y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos,
  });
  const out: PathCommand[] = [];
  for (let s = 0; s < segments; s++) {
    const t0 = theta1 + s * step;
    const t1 = t0 + step;
    const p0 = point(t0);
    const p1 = s === segments - 1 ? { x: x2, y: y2 } : point(t1);
    const d0 = deriv(t0);
    const d1 = deriv(t1);
    out.push({
      type: 'C',
      x1: p0.x + k * d0.x,
      y1: p0.y + k * d0.y,
      x2: p1.x - k * d1.x,
      y2: p1.y - k * d1.y,
      x: p1.x,
      y: p1.y,
    });
  }
  return out;
}
