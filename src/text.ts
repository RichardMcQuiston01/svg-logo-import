import type { Font, Glyph } from 'opentype.js';
import {
  closeContours,
  fontCategory,
  fromOpentypeCommands,
  parseFont,
  type FallbackFontLoader,
} from './fonts.js';
import { flattenCommands, type Point } from './geometry.js';
import { err, ok, type Result } from './result.js';
import type { PathCommand } from './types.js';
import {
  fontFamilies,
  fontWeightNumber,
  parseLength,
  styleValue,
  type EmbeddedFont,
  type Style,
  type StyleSheet,
} from './style.js';

/** A font chosen for some logo text, or none. */
export interface ResolvedFont {
  /** Null when no font could be found; the text is skipped. */
  readonly font: Font | null;
  /** The family the logo asked for, when we drew it with another font. */
  readonly substitutedFrom: string | null;
  /** Name of the font we drew with, for messages. */
  readonly label: string;
}

/**
 * Finds fonts for logo text: an @font-face font embedded in the logo when
 * there is one, else the caller's fallback font. Results are cached per
 * family list and weight.
 */
export class LogoFontResolver {
  private readonly cache = new Map<string, Promise<Result<ResolvedFont>>>();

  private readonly sheet: StyleSheet;
  private readonly fallback: FallbackFontLoader | undefined;

  constructor(sheet: StyleSheet, fallback: FallbackFontLoader | undefined) {
    this.sheet = sheet;
    this.fallback = fallback;
  }

  /** The font for text with this style. */
  resolve(style: Style): Promise<Result<ResolvedFont>> {
    const families = fontFamilies(styleValue(style, 'font-family'));
    const weight = fontWeightNumber(styleValue(style, 'font-weight'));
    const key = `${families.join(',')}|${weight}`;
    let pending = this.cache.get(key);
    if (!pending) {
      pending = this.load(families, weight);
      this.cache.set(key, pending);
    }
    return pending;
  }

  private async load(
    families: readonly string[],
    weight: number,
  ): Promise<Result<ResolvedFont>> {
    const asked = families[0] ?? 'sans-serif';
    for (const family of families) {
      const embedded = this.closestEmbedded(family, weight);
      if (!embedded) continue;
      const font = await decodeEmbeddedFont(embedded);
      if (font.ok)
        return ok({ font: font.value, substitutedFrom: null, label: family });
      // A broken embedded font falls through to the fallback.
    }
    if (!this.fallback)
      return ok({ font: null, substitutedFrom: asked, label: '' });
    const fallback = await this.fallback({
      families: families.length > 0 ? families : [asked],
      category: fontCategory(families),
      weight,
    });
    if (!fallback.ok) return fallback;
    return ok({
      font: fallback.value.font,
      substitutedFrom: fallback.value.exact ? null : asked,
      label: fallback.value.label,
    });
  }

  private closestEmbedded(family: string, weight: number): EmbeddedFont | null {
    const matches = this.sheet.fonts.filter((f) => f.family === family);
    matches.sort(
      (a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight),
    );
    return matches[0] ?? null;
  }
}

/** Decodes a base64 font, unpacking WOFF2 first (loaded only when needed). */
async function decodeEmbeddedFont(
  embedded: EmbeddedFont,
): Promise<Result<Font>> {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(embedded.base64), (c) => c.charCodeAt(0));
  } catch {
    return err(`The embedded font “${embedded.family}” is not valid base64.`);
  }
  if (embedded.format === 'woff2') {
    try {
      const { default: decompress } = await import('woff2-encoder/decompress');
      bytes = await decompress(bytes);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return err(`Could not unpack the WOFF2 font: ${reason}`);
    }
  }
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return parseFont(buffer);
}

/** What laying out one <text> element produced. */
export interface TextOutlines {
  readonly commands: PathCommand[];
  /** Fonts we substituted, as "asked → used". */
  readonly substitutions: string[];
  /** Characters with no glyph in their font. */
  readonly missingGlyphs: string[];
  /** Families with no embedded font and no fallback; their text is skipped. */
  readonly skippedFonts: string[];
  /** True when a <textPath> pointed at nothing we could follow. */
  readonly brokenTextPath: boolean;
}

/** Hooks into the importer: styles and referenced paths. */
export interface TextContext {
  readonly styleOf: (element: Element, parent: Style) => Style;
  readonly fonts: LogoFontResolver;
  /** Path commands of the element with this id, in the text's coordinates. */
  readonly pathById: (id: string) => PathCommand[] | null;
}

interface Run {
  readonly text: string;
  readonly style: Style;
  /** Absolute position that starts a new chunk, if the run sets one. */
  readonly x: number | null;
  readonly y: number | null;
  readonly dx: number;
  readonly dy: number;
}

interface PlacedGlyph {
  readonly glyph: Glyph;
  readonly font: Font;
  readonly size: number;
  /** Position along the line (or path) and baseline offset. */
  readonly x: number;
  readonly y: number;
  readonly advance: number;
}

/**
 * Converts a <text> element to outlines in its own user units. Handles
 * text nodes, <tspan> (x, y, dx, dy), letter-spacing, text-anchor and
 * <textPath> (href, startOffset). rotate, textLength and vertical text
 * are ignored.
 */
export async function textToOutlines(
  text: Element,
  style: Style,
  context: TextContext,
): Promise<Result<TextOutlines>> {
  const substitutions = new Set<string>();
  const missing = new Set<string>();
  const skipped = new Set<string>();
  const commands: PathCommand[] = [];
  let brokenTextPath = false;

  const textPath = Array.from(text.children).find(
    (child) => child.localName === 'textPath',
  );
  if (textPath) {
    const pathStyle = context.styleOf(textPath, style);
    const id = (
      textPath.getAttribute('href') ??
      textPath.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
      ''
    ).replace(/^#/, '');
    const path = id ? context.pathById(id) : null;
    const sampler = path ? new PathSampler(path) : null;
    if (!sampler || sampler.length === 0) {
      brokenTextPath = true;
    } else {
      const runs = collectRuns(textPath, pathStyle, context, true);
      const placed = await placeRuns(runs, context, {
        substitutions,
        missing,
        skipped,
      });
      if (!placed.ok) return placed;
      const width = lineWidth(placed.value);
      const offsetValue = textPath.getAttribute('startOffset') ?? '0';
      const startOffset = offsetValue.trim().endsWith('%')
        ? (Number.parseFloat(offsetValue) / 100) * sampler.length
        : parseLength(offsetValue, 0);
      const start =
        startOffset - anchorShift(styleValue(pathStyle, 'text-anchor'), width);
      for (const g of placed.value) {
        const mid = start + g.x + g.advance / 2;
        if (mid < 0 || mid > sampler.length) continue;
        const { point, angle } = sampler.at(mid);
        const outline = glyphOutline(g, -g.advance / 2, g.y);
        commands.push(...rotateTranslate(outline, angle, point));
      }
    }
  } else {
    const runs = collectRuns(text, style, context, false);
    // Split into chunks at absolute positions; each is anchored on its own.
    let chunk: Run[] = [];
    let pen: Point = { x: 0, y: 0 };
    const flush = async (): Promise<Result<null>> => {
      if (chunk.length === 0) return ok(null);
      const placed = await placeRuns(chunk, context, {
        substitutions,
        missing,
        skipped,
      });
      if (!placed.ok) return placed;
      const width = lineWidth(placed.value);
      const shift = anchorShift(
        styleValue(chunk[0].style, 'text-anchor'),
        width,
      );
      for (const g of placed.value)
        commands.push(...glyphOutline(g, pen.x + g.x - shift, pen.y + g.y));
      pen = { x: pen.x + width, y: pen.y + (placed.value.at(-1)?.y ?? 0) };
      chunk = [];
      return ok(null);
    };
    for (const run of runs) {
      if (run.x !== null || run.y !== null) {
        const flushed = await flush();
        if (!flushed.ok) return flushed;
        pen = { x: run.x ?? pen.x, y: run.y ?? pen.y };
      }
      chunk.push(run);
    }
    const flushed = await flush();
    if (!flushed.ok) return flushed;
  }

  return ok({
    commands: closeContours(commands),
    substitutions: [...substitutions],
    missingGlyphs: [...missing],
    skippedFonts: [...skipped],
    brokenTextPath,
  });
}

/** Flattens the text content of `element` into runs, collapsing spaces. */
function collectRuns(
  element: Element,
  style: Style,
  context: TextContext,
  onPath: boolean,
): Run[] {
  const runs: Run[] = [];
  const visit = (node: Element, nodeStyle: Style, isRoot: boolean): void => {
    let first = true;
    const position = (attr: string): number | null => {
      if (onPath && (attr === 'x' || attr === 'y')) return null;
      const value = node.getAttribute(attr);
      if (value === null) return null;
      const n = parseLength(value.trim().split(/[\s,]+/)[0] ?? '', Number.NaN);
      return Number.isFinite(n) ? n : null;
    };
    const take = (): Pick<Run, 'x' | 'y' | 'dx' | 'dy'> => {
      if (!first) return { x: null, y: null, dx: 0, dy: 0 };
      first = false;
      return {
        x: position('x') ?? (isRoot && !onPath ? 0 : null),
        y: position('y') ?? (isRoot && !onPath ? 0 : null),
        dx: position('dx') ?? 0,
        dy: position('dy') ?? 0,
      };
    };
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        const text = (child.textContent ?? '').replace(/\s+/g, ' ');
        if (text) runs.push({ text, style: nodeStyle, ...take() });
      } else if (
        child.nodeType === 1 &&
        (child as Element).localName === 'tspan'
      ) {
        const tspan = child as Element;
        if (first) {
          // An empty text node before the tspan still owns the position.
          const start = take();
          if (start.x !== null || start.y !== null || start.dx || start.dy)
            runs.push({ text: '', style: nodeStyle, ...start });
        }
        visit(tspan, context.styleOf(tspan, nodeStyle), false);
      }
    }
  };
  visit(element, style, true);
  // Trim leading and trailing spaces of the whole element.
  const firstText = runs.findIndex((r) => r.text.trim() !== '');
  if (firstText < 0) return [];
  const lastText =
    runs.length -
    1 -
    [...runs].reverse().findIndex((r) => r.text.trim() !== '');
  return runs.map((run, i) => ({
    ...run,
    text:
      i < firstText || i > lastText
        ? ''
        : i === firstText && i === lastText
          ? run.text.trim()
          : i === firstText
            ? run.text.trimStart()
            : i === lastText
              ? run.text.trimEnd()
              : run.text,
  }));
}

/** Lays glyphs out along a line starting at 0, applying dx/dy. */
async function placeRuns(
  runs: readonly Run[],
  context: TextContext,
  notes: {
    readonly substitutions: Set<string>;
    readonly missing: Set<string>;
    readonly skipped: Set<string>;
  },
): Promise<Result<PlacedGlyph[]>> {
  const placed: PlacedGlyph[] = [];
  let x = 0;
  let y = 0;
  for (const run of runs) {
    x += run.dx;
    y += run.dy;
    if (!run.text) continue;
    const resolved = await context.fonts.resolve(run.style);
    if (!resolved.ok) return resolved;
    const { font, substitutedFrom, label } = resolved.value;
    if (!font) {
      notes.skipped.add(substitutedFrom ?? '');
      continue;
    }
    if (substitutedFrom) notes.substitutions.add(`${substitutedFrom}|${label}`);
    const size = parseLength(styleValue(run.style, 'font-size'), 16);
    const spacingValue = styleValue(run.style, 'letter-spacing');
    const spacing =
      spacingValue === 'normal' ? 0 : parseLength(spacingValue, 0);
    const scale = size / font.unitsPerEm;
    const glyphs = font.stringToGlyphs(run.text);
    const chars = [...run.text];
    glyphs.forEach((glyph, i) => {
      const char = chars[i] ?? '';
      if (glyph.index === 0 && !/\s/.test(char)) notes.missing.add(char);
      const next = glyphs[i + 1];
      const kerning = next ? font.getKerningValue(glyph, next) * scale : 0;
      const advance = (glyph.advanceWidth ?? 0) * scale + kerning + spacing;
      placed.push({ glyph, font, size, x, y, advance });
      x += advance;
    });
  }
  return ok(placed);
}

function lineWidth(glyphs: readonly PlacedGlyph[]): number {
  const last = glyphs.at(-1);
  return last ? last.x + last.advance : 0;
}

function anchorShift(anchor: string, width: number): number {
  if (anchor === 'middle') return width / 2;
  if (anchor === 'end') return width;
  return 0;
}

function glyphOutline(g: PlacedGlyph, x: number, y: number): PathCommand[] {
  return closeContours(
    fromOpentypeCommands(g.glyph.getPath(x, y, g.size, {}, g.font).commands),
  );
}

function rotateTranslate(
  commands: readonly PathCommand[],
  angle: number,
  origin: Point,
): PathCommand[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const p = (x: number, y: number): Point => ({
    x: origin.x + x * cos - y * sin,
    y: origin.y + x * sin + y * cos,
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

/** Finds points and directions at distances along a path. */
export class PathSampler {
  private readonly segments: { a: Point; b: Point; start: number }[] = [];
  readonly length: number;

  constructor(commands: readonly PathCommand[]) {
    let total = 0;
    const bounds = commands.reduce(
      (size, c) =>
        c.type === 'Z' ? size : Math.max(size, Math.abs(c.x), Math.abs(c.y)),
      1,
    );
    for (const line of flattenCommands(commands, bounds / 20_000)) {
      const points = line.closed
        ? [...line.points, line.points[0]]
        : line.points;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length === 0) continue;
        this.segments.push({ a, b, start: total });
        total += length;
      }
    }
    this.length = total;
  }

  /** Point and tangent angle (radians) at `distance` along the path. */
  at(distance: number): { point: Point; angle: number } {
    let low = 0;
    let high = this.segments.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.segments[mid].start <= distance) low = mid;
      else high = mid - 1;
    }
    const { a, b, start } = this.segments[low];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const t = Math.min(1, Math.max(0, (distance - start) / length));
    return {
      point: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
      angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }
}
