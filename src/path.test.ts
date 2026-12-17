import { describe, expect, it } from 'vitest';
import { boundsOfCommands, toSvgPathData } from './geometry.js';
import { parsePathData, parseTransform, transformPath } from './path.js';

function d(path: string): string {
  const result = parsePathData(path);
  if (!result.ok) throw new Error(result.error);
  return toSvgPathData(result.value);
}

describe('parsePathData', () => {
  it('makes relative, H/V and implicit commands absolute', () => {
    expect(d('m10 10 h5 v5 h-5 z m20 0 l1 1 2 2')).toBe(
      'M10 10L15 10L15 15L10 15ZM30 10L31 11L33 13',
    );
  });

  it('reflects control points for S and T', () => {
    expect(d('M0 0 C0 10 10 10 10 0 S20 -10 20 0')).toBe(
      'M0 0C0 10 10 10 10 0C10 -10 20 -10 20 0',
    );
    expect(d('M0 0 Q5 10 10 0 T20 0')).toBe('M0 0Q5 10 10 0Q15 -10 20 0');
  });

  it('reads packed numbers and exponents', () => {
    expect(d('M.5.5L1e1-2')).toBe('M0.5 0.5L10 -2');
  });

  it('turns a semicircle arc into Béziers that end in the right place', () => {
    const result = parsePathData('M0 0 A5 5 0 0 1 10 0');
    if (!result.ok) throw new Error(result.error);
    const b = boundsOfCommands(result.value)!;
    expect(b.width).toBeCloseTo(10, 2);
    expect(b.height).toBeCloseTo(5, 2);
    expect(b.y).toBeCloseTo(-5, 2); // sweep 1 goes up in y-down space
    expect(result.value.at(-1)).toMatchObject({ x: 10, y: 0 });
  });

  it('reads packed arc flags', () => {
    expect(parsePathData('M0 0a5 5 0 105 5').ok).toBe(true);
  });

  it('reports bad data', () => {
    expect(parsePathData('L1 1').ok).toBe(false);
    expect(parsePathData('M0 0 C1 1').ok).toBe(false);
  });
});

describe('parseTransform', () => {
  it('composes left to right like SVG', () => {
    const m = parseTransform('translate(10 0) scale(2)');
    if (!m.ok) throw new Error(m.error);
    const [p] = transformPath([{ type: 'M', x: 1, y: 1 }], m.value);
    expect(p).toEqual({ type: 'M', x: 12, y: 2 });
  });

  it('rotates about a point', () => {
    const m = parseTransform('rotate(90 5 5)');
    if (!m.ok) throw new Error(m.error);
    const [p] = transformPath([{ type: 'M', x: 10, y: 5 }], m.value);
    expect(p.type === 'M' && p.x).toBeCloseTo(5, 9);
    expect(p.type === 'M' && p.y).toBeCloseTo(10, 9);
  });

  it('rejects junk', () => {
    expect(parseTransform('wobble(3)').ok).toBe(false);
  });
});
