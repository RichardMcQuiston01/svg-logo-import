import {
  EndType,
  FillRule,
  JoinType,
  inflatePathsD,
  unionD,
  type PathD,
  type PathsD,
} from 'clipper2-ts';
import { boundsOfCommands, flattenCommands } from './geometry.js';
import type { PathCommand } from './types.js';

/** A filled shape, in logo units. */
export interface FillItem {
  readonly commands: readonly PathCommand[];
  readonly fillRule: 'nonzero' | 'evenodd';
}

/** A stroked shape, in logo units. */
export interface StrokeItem {
  readonly commands: readonly PathCommand[];
  readonly width: number;
  readonly cap: 'butt' | 'round' | 'square';
  readonly join: 'miter' | 'round' | 'bevel';
  readonly miterLimit: number;
}

/** Work at this size, so tolerances don't depend on the logo's units. */
const WORK_SIZE = 1000;
/** Curve and round-join accuracy at WORK_SIZE (1/4000 of the logo). */
const TOLERANCE = 0.25;
const PRECISION = 3;

const JOINS: Readonly<Record<StrokeItem['join'], JoinType>> = {
  miter: JoinType.Miter,
  round: JoinType.Round,
  bevel: JoinType.Bevel,
};
const CAPS: Readonly<Record<StrokeItem['cap'], EndType>> = {
  butt: EndType.Butt,
  round: EndType.Round,
  square: EndType.Square,
};

/**
 * Turns strokes into filled outlines and merges them with the fills into
 * one set of shapes that don't overlap. Laser software often fills
 * overlapping shapes even-odd, which would leave holes where a stroke
 * crosses a fill. Curves come out as short straight segments.
 */
export function outlineAndMerge(
  fills: readonly FillItem[],
  strokes: readonly StrokeItem[],
): PathCommand[] {
  const bounds = boundsOfCommands([
    ...fills.flatMap((f) => f.commands),
    ...strokes.flatMap((s) => s.commands),
  ]);
  if (!bounds) return [];
  const scale = WORK_SIZE / Math.max(bounds.width, bounds.height, 1e-9);
  const toWork = (commands: readonly PathCommand[]): PathCommand[] =>
    commands.map((c): PathCommand => {
      const p = (x: number, y: number): { x: number; y: number } => ({
        x: (x - bounds.x) * scale,
        y: (y - bounds.y) * scale,
      });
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

  const shapes: PathsD = [];
  for (const fill of fills) {
    // Every subpath of a fill is closed, whether or not it ends in Z.
    const paths = flattenCommands(toWork(fill.commands), TOLERANCE).map(
      (line): PathD => line.points.map((p) => ({ x: p.x, y: p.y })),
    );
    const rule =
      fill.fillRule === 'evenodd' ? FillRule.EvenOdd : FillRule.NonZero;
    shapes.push(...unionD(paths, rule, PRECISION));
  }
  for (const stroke of strokes) {
    const delta = (stroke.width * scale) / 2;
    if (!(delta > 0)) continue;
    const lines = flattenCommands(toWork(stroke.commands), TOLERANCE);
    const closed = lines.filter((l) => l.closed).map(toPathD);
    const open = lines.filter((l) => !l.closed).map(toPathD);
    const join = JOINS[stroke.join];
    const miterLimit = Math.max(stroke.miterLimit, 1);
    if (closed.length > 0)
      shapes.push(
        ...inflatePathsD(
          closed,
          delta,
          join,
          EndType.Joined,
          miterLimit,
          PRECISION,
          TOLERANCE,
        ),
      );
    if (open.length > 0)
      shapes.push(
        ...inflatePathsD(
          open,
          delta,
          join,
          CAPS[stroke.cap],
          miterLimit,
          PRECISION,
          TOLERANCE,
        ),
      );
  }

  const merged = unionD(shapes, FillRule.NonZero, PRECISION);
  const commands: PathCommand[] = [];
  for (const path of merged) {
    if (path.length < 3) continue;
    path.forEach((point, i) =>
      commands.push({
        type: i === 0 ? 'M' : 'L',
        x: point.x / scale + bounds.x,
        y: point.y / scale + bounds.y,
      }),
    );
    commands.push({ type: 'Z' });
  }
  return commands;
}

function toPathD(line: { points: readonly { x: number; y: number }[] }): PathD {
  return line.points.map((p) => ({ x: p.x, y: p.y }));
}
