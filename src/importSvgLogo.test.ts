import { describe, expect, it, vi } from 'vitest';
import { boundsOfCommands } from './geometry.js';
import type { PathCommand } from './types.js';
import { readTestFontBytes, testFallback } from './test/fonts.js';
import {
  MAX_LOGO_BYTES,
  fitLogo,
  importSvgLogo,
  type ImportedLogo,
} from './importSvgLogo.js';

const svg = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;

const testLoader = vi.fn(testFallback);

async function load(source: string): Promise<ImportedLogo> {
  const result = await importSvgLogo(source, { fallbackFont: testLoader });
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function boundsOf(logo: ImportedLogo): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const bounds = boundsOfCommands(logo.commands);
  if (!bounds) throw new Error('empty logo');
  return bounds;
}

const subpaths = (commands: readonly PathCommand[]): number =>
  commands.filter((c) => c.type === 'M').length;

function base64(bytes: ArrayBuffer | Uint8Array): string {
  return Buffer.from(
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
  ).toString('base64');
}

describe('importSvgLogo: shapes', () => {
  it('keeps filled shapes and applies group transforms', async () => {
    const logo = await load(
      svg(
        '<g transform="translate(10 20)"><rect width="10" height="5"/><circle cx="30" cy="0" r="5"/></g>' +
          '<polygon points="0,0 4,0 2,3"/><ellipse cx="50" cy="50" rx="4" ry="2"/>',
      ),
    );
    expect(logo.warnings).toEqual([]);
    const b = boundsOf(logo);
    expect(b.x).toBeCloseTo(0, 5);
    expect(b.y).toBeCloseTo(0, 5);
    expect(b.x + b.width).toBeCloseTo(54, 3);
    expect(b.y + b.height).toBeCloseTo(52, 3);
  });

  it('closes every filled subpath', async () => {
    const logo = await load(
      svg('<path d="M0 0H10V10"/><polyline points="20,0 30,0 30,10"/>'),
    );
    expect(logo.commands.filter((c) => c.type === 'Z')).toHaveLength(2);
  });

  it('drops scripts, images, <use>, defs and foreign content', async () => {
    const logo = await load(
      svg(
        '<script>alert(1)</script>' +
          '<image href="https://evil.example/x.png" width="10" height="10"/>' +
          '<use href="#nope"/>' +
          '<defs><path id="a" d="M0 0L90 90"/></defs>' +
          '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>' +
          '<path style="fill:#000" d="M1 1H3V3H1Z" onclick="alert(1)"/>',
      ),
    );
    expect(boundsOf(logo)).toEqual({ x: 1, y: 1, width: 2, height: 2 });
    expect(logo.warnings).toHaveLength(2);
  });

  it('skips hidden elements', async () => {
    const logo = await load(
      svg(
        '<rect width="1" height="1"/><rect display="none" width="90" height="90"/>' +
          '<rect visibility="hidden" width="80" height="80"/>',
      ),
    );
    expect(boundsOf(logo).width).toBe(1);
  });

  it('rejects non-SVG, empty and oversized files', async () => {
    expect((await importSvgLogo('<html><body/></html>')).ok).toBe(false);
    expect((await importSvgLogo('not xml')).ok).toBe(false);
    expect(
      (await importSvgLogo(svg('<path fill="none" d="M0 0L1 1"/>'))).ok,
    ).toBe(false);
    expect((await importSvgLogo(svg(' '.repeat(MAX_LOGO_BYTES)))).ok).toBe(
      false,
    );
  });
});

describe('importSvgLogo: strokes', () => {
  it('turns a line into a filled bar as wide as the stroke', async () => {
    const logo = await load(
      svg(
        '<line x1="0" y1="0" x2="100" y2="0" stroke="#fff" stroke-width="10"/>',
      ),
    );
    expect(logo.warnings).toEqual([]);
    const b = boundsOf(logo);
    expect(b.x).toBeCloseTo(0, 2);
    expect(b.width).toBeCloseTo(100, 2);
    expect(b.y).toBeCloseTo(-5, 2);
    expect(b.height).toBeCloseTo(10, 2);
  });

  it('honours round and square caps', async () => {
    for (const cap of ['round', 'square']) {
      const logo = await load(
        svg(
          `<line x1="0" y1="0" x2="100" y2="0" stroke="#000" stroke-width="10" stroke-linecap="${cap}"/>`,
        ),
      );
      const b = boundsOf(logo);
      expect(b.x).toBeCloseTo(-5, 1);
      expect(b.width).toBeCloseTo(110, 1);
    }
  });

  it('strokes an outline-only shape as a ring', async () => {
    const logo = await load(
      svg(
        '<circle cx="50" cy="50" r="40" fill="none" stroke="black" stroke-width="4"/>',
      ),
    );
    const b = boundsOf(logo);
    expect(b.width).toBeCloseTo(84, 1);
    // An outer and an inner contour.
    expect(subpaths(logo.commands)).toBe(2);
  });

  it('scales stroke width with transforms', async () => {
    const logo = await load(
      svg(
        '<g transform="scale(2)"><line x1="0" y1="0" x2="10" y2="0" stroke="#000" stroke-width="3"/></g>',
      ),
    );
    expect(boundsOf(logo).height).toBeCloseTo(6, 2);
  });

  it('reads stroke styles from <style> classes', async () => {
    const logo = await load(
      svg(
        '<defs><style>.cls-1{fill:none;stroke:#231f20;stroke-width:6px}</style></defs>' +
          '<rect class="cls-1" x="10" y="10" width="20" height="20"/>',
      ),
    );
    const b = boundsOf(logo);
    expect(b.x).toBeCloseTo(7, 2);
    expect(b.width).toBeCloseTo(26, 2);
    expect(subpaths(logo.commands)).toBe(2);
  });

  it('merges strokes and fills so nothing overlaps', async () => {
    const logo = await load(
      svg(
        '<rect x="10" y="10" width="20" height="20" stroke="#000" stroke-width="4"/>' +
          '<line x1="0" y1="20" x2="40" y2="20" stroke="#000" stroke-width="2"/>',
      ),
    );
    // One solid shape: filled square, its border and the crossing line.
    expect(subpaths(logo.commands)).toBe(1);
  });

  it('keeps holes in even-odd fills when merging', async () => {
    const logo = await load(
      svg(
        '<path fill-rule="evenodd" d="M0 0H30V30H0Z M10 10H20V20H10Z"/>' +
          '<line x1="50" y1="0" x2="60" y2="0" stroke="#000"/>',
      ),
    );
    // Square, its hole and the line.
    expect(subpaths(logo.commands)).toBe(3);
  });
});

describe('importSvgLogo: text', () => {
  it('draws text in a font the app has, without a warning', async () => {
    const logo = await load(
      svg('<text x="10" y="50" font-family="Arial" font-size="20">Hi</text>'),
    );
    expect(logo.warnings).toEqual([]);
    const b = boundsOf(logo);
    expect(b.x).toBeGreaterThanOrEqual(10);
    expect(b.y + b.height).toBeCloseTo(50, 0);
    expect(b.height).toBeGreaterThan(10);
  });

  it('centres text with text-anchor="middle"', async () => {
    const logo = await load(
      svg(
        '<text x="50" y="50" font-family="Arial" font-size="20" text-anchor="middle">HOH</text>',
      ),
    );
    const b = boundsOf(logo);
    expect(b.x + b.width / 2).toBeCloseTo(50, 0);
  });

  it('uses bold for heavy weights', async () => {
    testLoader.mockClear();
    await load(svg('<text font-family="Arial" font-weight="700">A</text>'));
    expect(testLoader).toHaveBeenCalledWith({
      families: ['arial'],
      category: 'sans-serif',
      weight: 700,
    });
  });

  it('substitutes the closest font for one it doesn’t have, and says so', async () => {
    const logo = await load(
      svg('<text x="0" y="20" font-family="Garamond, serif">A</text>'),
    );
    expect(logo.warnings).toEqual([
      expect.stringMatching(/“garamond” was drawn with Times New Roman/),
    ]);
  });

  it('lays out <tspan> pieces after one another and at their own positions', async () => {
    const inline = boundsOf(
      await load(
        svg(
          '<text font-family="Arial" font-size="10">A<tspan>B</tspan></text>',
        ),
      ),
    );
    const single = boundsOf(
      await load(svg('<text font-family="Arial" font-size="10">AB</text>')),
    );
    expect(inline.width).toBeCloseTo(single.width, 3);
    const moved = boundsOf(
      await load(
        svg(
          '<text font-family="Arial" font-size="10">A<tspan x="0" y="40">B</tspan></text>',
        ),
      ),
    );
    expect(moved.height).toBeGreaterThan(40);
  });

  it('adds letter-spacing between characters', async () => {
    const plain = boundsOf(
      await load(svg('<text font-family="Arial" font-size="10">II</text>')),
    );
    const spaced = boundsOf(
      await load(
        svg(
          '<text font-family="Arial" font-size="10" letter-spacing="5">II</text>',
        ),
      ),
    );
    expect(spaced.width - plain.width).toBeCloseTo(5, 3);
  });

  it('strokes outline-only text', async () => {
    const filled = boundsOf(
      await load(svg('<text font-family="Arial" font-size="20">O</text>')),
    );
    const outlined = boundsOf(
      await load(
        svg(
          '<text font-family="Arial" font-size="20" fill="none" stroke="#000" stroke-width="2">O</text>',
        ),
      ),
    );
    expect(outlined.width - filled.width).toBeCloseTo(2, 1);
  });

  it('places <textPath> text along its path, centred with startOffset', async () => {
    const logo = await load(
      svg(
        '<defs><path id="arc" d="M 10 50 A 40 40 0 0 1 90 50"/></defs>' +
          '<text font-family="Arial" font-size="8" text-anchor="middle">' +
          '<textPath href="#arc" startOffset="50%">ON THE ARC</textPath></text>',
      ),
    );
    expect(logo.warnings).toEqual([]);
    const b = boundsOf(logo);
    // Centred on the top of the arc, sitting above it.
    expect(b.x + b.width / 2).toBeCloseTo(50, 0);
    expect(b.y).toBeGreaterThan(0);
    expect(b.y).toBeLessThan(10);
    // Wider than tall: it follows the curve rather than a straight line.
    expect(b.height).toBeGreaterThan(8);
  });

  it('warns when a <textPath> points at nothing', async () => {
    const result = await importSvgLogo(
      svg(
        '<rect width="1" height="1"/><text font-family="Arial"><textPath href="#nope">X</textPath></text>',
      ),
      { fallbackFont: testLoader },
    );
    expect(result.ok && result.value.warnings).toEqual([
      expect.stringMatching(/path is missing/),
    ]);
  });

  it('uses a font embedded in the file instead of substituting', async () => {
    testLoader.mockClear();
    const tinos = base64(readTestFontBytes('times'));
    const logo = await load(
      svg(
        `<style>@font-face{font-family:"Brand Serif";src:url(data:font/woff;base64,${tinos}) format("woff")}</style>` +
          '<text font-family="Brand Serif" font-size="20" y="20">Hi</text>',
      ),
    );
    expect(logo.warnings).toEqual([]);
    expect(testLoader).not.toHaveBeenCalled();
    // Same outlines as Times New Roman drawn the usual way.
    const viaApp = await load(
      svg(
        '<text font-family="Times New Roman" font-size="20" y="20">Hi</text>',
      ),
    );
    expect(boundsOf(logo)).toEqual(boundsOf(viaApp));
  });

  it('unpacks embedded WOFF2 fonts', async () => {
    testLoader.mockClear();
    const woff2 = readTestFontBytes('courier', false, 'woff2');
    const logo = await load(
      svg(
        `<style>@font-face{font-family:Packed;font-weight:600;src:url("data:font/woff2;base64,${base64(woff2)}") format("woff2")}</style>` +
          '<text font-family="Packed" font-weight="600" font-size="20" y="20">Mm</text>',
      ),
    );
    expect(logo.warnings).toEqual([]);
    expect(testLoader).not.toHaveBeenCalled();
    expect(boundsOf(logo).width).toBeGreaterThan(10);
  }, 20_000);

  it('falls back to a substitute when an embedded font is broken', async () => {
    const logo = await load(
      svg(
        '<style>@font-face{font-family:Broken;src:url(data:font/ttf;base64,AAAA)}</style>' +
          '<text font-family="Broken" y="20">A</text>',
      ),
    );
    expect(logo.warnings).toEqual([
      expect.stringMatching(/“broken” was drawn with Arial/),
    ]);
  });
});

describe('fitLogo', () => {
  it('scales to fit and centers in the box', () => {
    const fitted = fitLogo(
      [
        { type: 'M', x: 100, y: 100 },
        { type: 'L', x: 300, y: 100 },
        { type: 'L', x: 300, y: 200 },
        { type: 'Z' },
      ],
      { x: 0, y: 0, width: 20, height: 20 },
    );
    expect(boundsOfCommands(fitted)).toEqual({
      x: 0,
      y: 5,
      width: 20,
      height: 10,
    });
  });
});

describe('importSvgLogo: <use>', () => {
  it('copies the shape it points at, moved by x, y and transform', async () => {
    const logo = await load(
      svg(
        '<defs><rect id="box" width="10" height="10"/></defs>' +
          '<use href="#box"/>' +
          '<use xlink:href="#box" x="20" xmlns:xlink="http://www.w3.org/1999/xlink"/>' +
          '<use href="#box" transform="translate(0 40) scale(2)"/>',
      ),
    );
    expect(logo.warnings).toEqual([]);
    expect(subpaths(logo.commands)).toBe(3);
    expect(boundsOf(logo)).toEqual({ x: 0, y: 0, width: 30, height: 60 });
  });

  it('expands a <symbol> as a group and inherits the <use> style', async () => {
    const logo = await load(
      svg(
        '<symbol id="mark"><line x1="0" y1="0" x2="10" y2="0"/></symbol>' +
          '<use href="#mark" stroke="#000" stroke-width="2"/>',
      ),
    );
    const b = boundsOf(logo);
    expect(b.width).toBeCloseTo(10, 2);
    expect(b.height).toBeCloseTo(2, 2);
  });

  it('skips a <use> that refers to itself, with a warning', async () => {
    const logo = await load(
      svg(
        '<g id="loop"><rect width="1" height="1"/><use href="#loop" x="5"/></g>',
      ),
    );
    expect(logo.warnings).toEqual([expect.stringMatching(/refers to itself/)]);
    expect(boundsOf(logo).width).toBeLessThan(20);
  });

  it('stops files that multiply <use> copies without end', async () => {
    let body = '<defs><rect id="l0" width="1" height="1"/>';
    for (let i = 1; i <= 12; i++)
      body += `<g id="l${i}"><use href="#l${i - 1}"/><use href="#l${i - 1}" x="1"/><use href="#l${i - 1}" y="1"/><use href="#l${i - 1}" x="1" y="1"/></g>`;
    body += '</defs><use href="#l12"/>';
    const result = await importSvgLogo(svg(body));
    expect(result).toEqual({
      ok: false,
      error: expect.stringMatching(/too detailed/),
    });
  });
});

describe('importSvgLogo: options', () => {
  it('skips text with no embedded font when there is no fallback', async () => {
    const result = await importSvgLogo(
      svg(
        '<rect width="1" height="1"/><text font-family="Brand, sans-serif">Hi</text>',
      ),
    );
    expect(result.ok && result.value.warnings).toEqual([
      expect.stringMatching(/“brand” was skipped/),
    ]);
  });

  it('honours maxBytes and maxCommands', async () => {
    const big = await importSvgLogo(svg('<rect width="1" height="1"/>'), {
      maxBytes: 50,
    });
    expect(big).toEqual({
      ok: false,
      error: expect.stringMatching(/larger than 50 bytes/),
    });
    const detailed = await importSvgLogo(
      svg('<rect width="1" height="1"/><rect x="5" width="1" height="1"/>'),
      { maxCommands: 6 },
    );
    expect(detailed).toEqual({
      ok: false,
      error: expect.stringMatching(/too detailed/),
    });
  });

  it('uses the parser it is given', async () => {
    const parseFromString = vi.fn((source: string, type: 'image/svg+xml') =>
      new DOMParser().parseFromString(source, type),
    );
    const result = await importSvgLogo(svg('<rect width="2" height="1"/>'), {
      parser: { parseFromString },
    });
    expect(parseFromString).toHaveBeenCalledOnce();
    expect(result.ok).toBe(true);
  });
});
