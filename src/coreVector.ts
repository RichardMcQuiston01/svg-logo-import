import type { PathCommand } from './types.js';

/** A point in `@richardmcquiston01/core-vector`'s format. */
export interface CoreVectorPoint {
  x: number;
  y: number;
}

/** A path command in `@richardmcquiston01/core-vector`'s format. */
export type CoreVectorCommand =
  | { type: 'M' | 'L'; point: CoreVectorPoint }
  | {
      type: 'C';
      control1: CoreVectorPoint;
      control2: CoreVectorPoint;
      point: CoreVectorPoint;
    }
  | { type: 'Q'; control: CoreVectorPoint; point: CoreVectorPoint }
  | { type: 'Z' };

/**
 * Converts commands to `@richardmcquiston01/core-vector`'s format, so a
 * logo can be used as a core-vector `VectorPath`.
 */
export function toCoreVectorCommands(
  commands: readonly PathCommand[],
): CoreVectorCommand[] {
  return commands.map((c): CoreVectorCommand => {
    switch (c.type) {
      case 'M':
      case 'L':
        return { type: c.type, point: { x: c.x, y: c.y } };
      case 'Q':
        return {
          type: 'Q',
          control: { x: c.x1, y: c.y1 },
          point: { x: c.x, y: c.y },
        };
      case 'C':
        return {
          type: 'C',
          control1: { x: c.x1, y: c.y1 },
          control2: { x: c.x2, y: c.y2 },
          point: { x: c.x, y: c.y },
        };
      case 'Z':
        return { type: 'Z' };
    }
  });
}
