import * as opentype from 'opentype.js';
import type { Font } from 'opentype.js';
import { err, ok, type Result } from './result.js';
import type { PathCommand } from './types.js';

/** A generic font category, used to pick a stand-in font. */
export type FontCategory = 'sans-serif' | 'serif' | 'monospace';

/** What the importer asks for when a font isn't embedded in the SVG. */
export interface FallbackFontRequest {
  /** The font families the text asks for, lowercased, in order. */
  readonly families: readonly string[];
  /** The closest generic category for those families. */
  readonly category: FontCategory;
  /** CSS font weight, 100 to 900. */
  readonly weight: number;
}

/** A font supplied for text whose font isn't embedded in the SVG. */
export interface FallbackFont {
  readonly font: Font;
  /** The font's name, for warnings, e.g. "Arial". */
  readonly label: string;
  /**
   * True when this font is the one the text asks for first (or has the
   * same metrics), so no substitution warning is needed.
   */
  readonly exact?: boolean;
}

/** Supplies a font for text whose font isn't embedded in the SVG. */
export type FallbackFontLoader = (
  request: FallbackFontRequest,
) => Promise<Result<FallbackFont>>;

/** Common families and the category each belongs to. */
const KNOWN_CATEGORIES: Readonly<Record<string, FontCategory>> = {
  'sans-serif': 'sans-serif',
  serif: 'serif',
  monospace: 'monospace',
  arial: 'sans-serif',
  arimo: 'sans-serif',
  helvetica: 'sans-serif',
  'liberation sans': 'sans-serif',
  verdana: 'sans-serif',
  'times new roman': 'serif',
  times: 'serif',
  tinos: 'serif',
  'liberation serif': 'serif',
  georgia: 'serif',
  gelasio: 'serif',
  'courier new': 'monospace',
  courier: 'monospace',
  cousine: 'monospace',
  'liberation mono': 'monospace',
};

const SERIF_HINTS =
  /serif|roman|garamond|baskerville|cinzel|playfair|merriweather|caslon|bodoni|didot|minion|copperplate|trajan|book|slab/;

/**
 * The closest generic category for a font-family list: the first family
 * whose category is known, else a guess from the first family's name.
 */
export function fontCategory(families: readonly string[]): FontCategory {
  for (const family of families) {
    const known = KNOWN_CATEGORIES[family.toLowerCase()];
    if (known) return known;
  }
  const first = (families[0] ?? '').toLowerCase();
  if (/mono|code|consol|courier|typewriter/.test(first)) return 'monospace';
  if (/sans/.test(first)) return 'sans-serif';
  if (SERIF_HINTS.test(first)) return 'serif';
  return 'sans-serif';
}

// opentype.js ships UMD for Node and ESM for bundlers; accept both shapes.
const parseOpentype: typeof opentype.parse =
  opentype.parse ??
  (opentype as unknown as { default: typeof opentype }).default.parse;

/** Parses a TTF, OTF or WOFF font. */
export function parseFont(buffer: ArrayBuffer): Result<Font> {
  try {
    return ok(parseOpentype(buffer));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return err(`Could not parse font data: ${reason}`);
  }
}

/** The shape of opentype.js path commands. */
type OpentypeCommand = Font['getPath'] extends (...args: never[]) => {
  commands: (infer C)[];
}
  ? C
  : never;

/** Converts opentype.js path commands to ours. */
export function fromOpentypeCommands(
  commands: readonly OpentypeCommand[],
): PathCommand[] {
  return commands.map((command): PathCommand => {
    switch (command.type) {
      case 'M':
      case 'L':
        return { type: command.type, x: command.x, y: command.y };
      case 'Q':
        return {
          type: 'Q',
          x1: command.x1,
          y1: command.y1,
          x: command.x,
          y: command.y,
        };
      case 'C':
        return {
          type: 'C',
          x1: command.x1,
          y1: command.y1,
          x2: command.x2,
          y2: command.y2,
          x: command.x,
          y: command.y,
        };
      default:
        return { type: 'Z' };
    }
  });
}

/**
 * Makes every contour end with Z. SVG fills close contours implicitly;
 * DXF and LightBurn do not, so make it explicit: a Z before every M that
 * follows an open contour, and at the end.
 */
export function closeContours(commands: readonly PathCommand[]): PathCommand[] {
  const closed: PathCommand[] = [];
  let open = false;
  for (const command of commands) {
    if (command.type === 'M' && open) closed.push({ type: 'Z' });
    if (command.type === 'Z') {
      if (!open) continue;
      open = false;
    } else {
      open = true;
    }
    closed.push(command);
  }
  if (open) closed.push({ type: 'Z' });
  return closed;
}
