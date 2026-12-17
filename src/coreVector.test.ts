import { describe, expect, it } from 'vitest';
import { toCoreVectorCommands } from './coreVector.js';

describe('toCoreVectorCommands', () => {
  it('nests points the way core-vector expects', () => {
    expect(
      toCoreVectorCommands([
        { type: 'M', x: 0, y: 1 },
        { type: 'Q', x1: 2, y1: 3, x: 4, y: 5 },
        { type: 'C', x1: 6, y1: 7, x2: 8, y2: 9, x: 10, y: 11 },
        { type: 'L', x: 12, y: 13 },
        { type: 'Z' },
      ]),
    ).toEqual([
      { type: 'M', point: { x: 0, y: 1 } },
      { type: 'Q', control: { x: 2, y: 3 }, point: { x: 4, y: 5 } },
      {
        type: 'C',
        control1: { x: 6, y: 7 },
        control2: { x: 8, y: 9 },
        point: { x: 10, y: 11 },
      },
      { type: 'L', point: { x: 12, y: 13 } },
      { type: 'Z' },
    ]);
  });
});
