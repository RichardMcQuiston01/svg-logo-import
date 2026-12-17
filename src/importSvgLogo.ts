import {
  boundsOfCommands,
  ellipsePath,
  rectPath,
  roundedRectPath,
  scaleCommands,
  translateCommands,
} from './geometry.js';
import { closeContours, type FallbackFontLoader } from './fonts.js';
import { err, ok, type Result } from './result.js';
import type { PathCommand, Rect } from './types.js';
import {
  IDENTITY_MATRIX,
  multiplyMatrix,
  parsePathData,
  parseTransform,
  transformPath,
  type Matrix,
} from './path.js';
import type { FillItem, StrokeItem } from './strokeOutline.js';
import {
  computeStyle,
  isNoPaint,
  parseLength,
  readStyleSheet,
  styleValue,
  type Style,
} from './style.js';
import { LogoFontResolver, textToOutlines, type TextContext } from './text.js';

/** Default largest logo file accepted, in bytes. */
export const MAX_LOGO_BYTES = 200 * 1024;
/** Default most path commands accepted, to keep exports fast. */
export const MAX_LOGO_COMMANDS = 20_000;
/** Most elements visited, counting each <use> copy, to stop runaway files. */
const MAX_ELEMENTS = 50_000;
/** How deeply <use> may nest. */
const MAX_USE_DEPTH = 16;

/** A logo converted to outlines in its own coordinates. */
export interface ImportedLogo {
  /** Filled outlines that never overlap, in the SVG's user units. */
  readonly commands: PathCommand[];
  /** Plain-language notes about anything skipped or substituted. */
  readonly warnings: string[];
}

/** Parses SVG text into a document, like the browser's DOMParser. */
export interface SvgParser {
  parseFromString(source: string, type: 'image/svg+xml'): Document;
}

/** Options for {@link importSvgLogo}. */
export interface ImportOptions {
  /**
   * Supplies a font for text whose font isn't embedded in the SVG. Without
   * it, that text is skipped with a warning.
   */
  readonly fallbackFont?: FallbackFontLoader;
  /** Largest file accepted, in bytes. Defaults to {@link MAX_LOGO_BYTES}. */
  readonly maxBytes?: number;
  /** Most path commands accepted. Defaults to {@link MAX_LOGO_COMMANDS}. */
  readonly maxCommands?: number;
  /**
   * Parser to use where there is no global DOMParser, such as Node. Pass
   * `new JSDOM().window.DOMParser` or linkedom's DOMParser.
   */
  readonly parser?: SvgParser;
}

/** Containers whose children we walk. Everything else not drawable is dropped. */
const CONTAINERS = new Set(['svg', 'g', 'a', 'switch']);
const SHAPES = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polygon',
  'polyline',
]);

/** Something to paint: its outline in logo units, and how to paint it. */
interface Drawable {
  readonly commands: PathCommand[];
  readonly style: Style;
  /** How much the element's transform scales stroke widths. */
  readonly strokeScale: number;
  readonly isText: boolean;
}

interface PendingText {
  readonly element: Element;
  readonly style: Style;
  readonly matrix: Matrix;
}

/**
 * Reads an SVG logo and returns filled outlines that never overlap.
 * Shapes, lines and strokes become filled outlines; <use> copies are
 * expanded; text is drawn with the logo's embedded font, or the caller's
 * fallback font. Scripts, images and external references are dropped.
 * The file is parsed, never inserted into a page.
 */
export async function importSvgLogo(
  source: string,
  options: ImportOptions = {},
): Promise<Result<ImportedLogo>> {
  const maxBytes = options.maxBytes ?? MAX_LOGO_BYTES;
  const maxCommands = options.maxCommands ?? MAX_LOGO_COMMANDS;
  if (new TextEncoder().encode(source).length > maxBytes) {
    return err(
      `The logo is larger than ${formatBytes(maxBytes)}. Simplify it or save it as an optimized SVG.`,
    );
  }
  const parser =
    options.parser ??
    (typeof DOMParser === 'undefined' ? null : new DOMParser());
  if (!parser) {
    return err(
      'No DOMParser is available. In Node, pass one from jsdom or linkedom as the parser option.',
    );
  }
  let doc: Document;
  try {
    doc = parser.parseFromString(source, 'image/svg+xml');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return err(`That file is not a valid SVG: ${reason}`);
  }
  const root = doc.documentElement;
  if (
    !root ||
    doc.getElementsByTagName('parsererror').length > 0 ||
    root.localName !== 'svg'
  ) {
    return err('That file is not a valid SVG.');
  }

  const ids = new Map<string, Element>();
  for (const element of Array.from(root.getElementsByTagName('*'))) {
    const id = element.getAttribute('id');
    if (id && !ids.has(id)) ids.set(id, element);
  }

  const sheet = readStyleSheet(root);
  const warnings = new Set<string>();
  const drawables: Drawable[] = [];
  const texts: PendingText[] = [];
  let commandCount = 0;
  let elementCount = 0;
  let error: string | null = null;
  const tooDetailed = 'The logo is too detailed. Simplify it and try again.';
  // <use> elements being expanded, to catch loops.
  const expanding = new Set<Element>();

  const add = (drawable: Drawable): void => {
    drawables.push(drawable);
    commandCount += drawable.commands.length;
    if (commandCount > maxCommands) error = tooDetailed;
  };

  const walk = (
    element: Element,
    parent: Matrix,
    parentStyle: Style | null,
  ): void => {
    if (error) return;
    if (++elementCount > MAX_ELEMENTS) {
      error = tooDetailed;
      return;
    }
    const name = element.localName;
    if (
      !CONTAINERS.has(name) &&
      !SHAPES.has(name) &&
      name !== 'text' &&
      name !== 'use'
    ) {
      if (name === 'image')
        warnings.add(
          'Images inside the logo were skipped. Use vector shapes only.',
        );
      return;
    }
    const style = computeStyle(element, parentStyle, sheet);
    if (styleValue(style, 'display') === 'none') return;
    const transform = parseTransform(element.getAttribute('transform'));
    if (!transform.ok) {
      error = transform.error;
      return;
    }
    // The root <svg>'s own viewBox/size scaling doesn't matter: callers fit.
    const matrix = multiplyMatrix(parent, transform.value);

    if (name === 'use') {
      const target = ids.get(hrefId(element));
      if (!target || target === root) {
        warnings.add(
          'A linked (<use>) shape points at nothing and was skipped.',
        );
        return;
      }
      if (expanding.has(element) || expanding.size >= MAX_USE_DEPTH) {
        warnings.add(
          'A linked (<use>) shape refers to itself or nests too deeply, so it was skipped.',
        );
        return;
      }
      const placed = multiplyMatrix(matrix, [
        1,
        0,
        0,
        1,
        num(element, 'x'),
        num(element, 'y'),
      ]);
      expanding.add(element);
      // A <symbol> is a group here; its own viewBox is not applied.
      if (target.localName === 'symbol') {
        const symbolStyle = computeStyle(target, style, sheet);
        for (const child of Array.from(target.children))
          walk(child, placed, symbolStyle);
      } else {
        walk(target, placed, style);
      }
      expanding.delete(element);
      return;
    }

    if (CONTAINERS.has(name)) {
      for (const child of Array.from(element.children))
        walk(child, matrix, style);
      return;
    }
    if (isHidden(style)) return;
    if (name === 'text') {
      texts.push({ element, style, matrix });
      return;
    }
    const shape = shapeCommands(element);
    if (!shape.ok) {
      error = shape.error;
      return;
    }
    add({
      commands: transformPath(shape.value, matrix),
      style,
      strokeScale: matrixScale(matrix),
      isText: false,
    });
  };

  walk(root, IDENTITY_MATRIX, null);
  if (error) return err(error);

  if (texts.length > 0) {
    const context: TextContext = {
      styleOf: (element, parentStyle) =>
        computeStyle(element, parentStyle, sheet),
      fonts: new LogoFontResolver(sheet, options.fallbackFont),
      pathById: (id) => {
        const element = ids.get(id);
        if (!element || !SHAPES.has(element.localName)) return null;
        const shape = shapeCommands(element);
        const transform = parseTransform(element.getAttribute('transform'));
        return shape.ok && transform.ok
          ? transformPath(shape.value, transform.value)
          : null;
      },
    };
    for (const text of texts) {
      const outlines = await textToOutlines(text.element, text.style, context);
      if (!outlines.ok) {
        warnings.add(`Some logo text was skipped: ${outlines.error}`);
        continue;
      }
      const { substitutions, missingGlyphs, skippedFonts, brokenTextPath } =
        outlines.value;
      for (const family of skippedFonts)
        warnings.add(
          `Logo text in “${family}” was skipped, because that font isn’t in the file. Convert text to outlines first.`,
        );
      for (const substitution of substitutions) {
        const [asked, used] = substitution.split('|');
        warnings.add(
          `Logo text in “${asked}” was drawn with ${used}, because that font isn’t in the file. For exact lettering, convert text to outlines first.`,
        );
      }
      if (missingGlyphs.length > 0)
        warnings.add(
          `These characters aren’t in the logo’s font and show as boxes: ${missingGlyphs.join(' ')}`,
        );
      if (brokenTextPath)
        warnings.add('Text on a path was skipped because its path is missing.');
      add({
        commands: transformPath(outlines.value.commands, text.matrix),
        style: text.style,
        strokeScale: matrixScale(text.matrix),
        isText: true,
      });
      if (error) return err(error);
    }
  }

  const fills: FillItem[] = [];
  const strokes: StrokeItem[] = [];
  for (const { commands, style, strokeScale, isText } of drawables) {
    if (commands.length === 0) continue;
    if (!isNoPaint(styleValue(style, 'fill'))) {
      fills.push({
        commands: closeContours(commands),
        fillRule:
          !isText && styleValue(style, 'fill-rule') === 'evenodd'
            ? 'evenodd'
            : 'nonzero',
      });
    }
    const width =
      parseLength(styleValue(style, 'stroke-width'), 1) * strokeScale;
    if (!isNoPaint(styleValue(style, 'stroke')) && width > 0) {
      strokes.push({
        commands,
        width,
        cap: oneOf(
          styleValue(style, 'stroke-linecap'),
          ['butt', 'round', 'square'],
          'butt',
        ),
        join: oneOf(
          styleValue(style, 'stroke-linejoin'),
          ['miter', 'round', 'bevel'],
          'miter',
        ),
        miterLimit: parseLength(styleValue(style, 'stroke-miterlimit'), 4),
      });
    }
  }

  let commands: PathCommand[];
  if (strokes.length > 0) {
    // Loaded only for logos with strokes.
    const { outlineAndMerge } = await import('./strokeOutline.js');
    commands = outlineAndMerge(fills, strokes);
  } else {
    commands = fills.flatMap((fill) => fill.commands);
  }
  if (commands.length > maxCommands) return err(tooDetailed);
  if (commands.length === 0 || !boundsOfCommands(commands)) {
    return err('No shapes, lines or text were found in that SVG.');
  }
  return ok({ commands, warnings: [...warnings] });
}

/** Scales and centers logo outlines to fit inside `box`, keeping proportions. */
export function fitLogo(
  commands: readonly PathCommand[],
  box: Rect,
): PathCommand[] {
  const b = boundsOfCommands(commands);
  if (!b || b.width + b.height === 0) return [];
  const scale = Math.min(
    b.width > 0 ? box.width / b.width : Infinity,
    b.height > 0 ? box.height / b.height : Infinity,
  );
  const scaled = scaleCommands(translateCommands(commands, -b.x, -b.y), scale);
  return translateCommands(
    scaled,
    box.x + (box.width - b.width * scale) / 2,
    box.y + (box.height - b.height * scale) / 2,
  );
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024)
    return `${Math.round(bytes / 1024 / 102.4) / 10} MB`;
  return bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} bytes`;
}

/** The id an element's href (or xlink:href) points at, without the #. */
function hrefId(element: Element): string {
  return (
    element.getAttribute('href') ??
    element.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
    ''
  )
    .trim()
    .replace(/^#/, '');
}

function isHidden(style: Style): boolean {
  const visibility = styleValue(style, 'visibility');
  return visibility === 'hidden' || visibility === 'collapse';
}

/** How much a matrix scales lengths (exact for uniform scaling). */
function matrixScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

function oneOf<T extends string>(
  value: string,
  options: readonly T[],
  fallback: T,
): T {
  return (options as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function num(element: Element, attribute: string): number {
  const value = Number.parseFloat(element.getAttribute(attribute) ?? '0');
  return Number.isFinite(value) ? value : 0;
}

function shapeCommands(element: Element): Result<PathCommand[]> {
  switch (element.localName) {
    case 'path':
      return parsePathData(element.getAttribute('d') ?? '');
    case 'rect': {
      const rect = {
        x: num(element, 'x'),
        y: num(element, 'y'),
        width: num(element, 'width'),
        height: num(element, 'height'),
      };
      if (rect.width <= 0 || rect.height <= 0) return ok([]);
      const r = num(element, 'rx') || num(element, 'ry');
      return ok(r > 0 ? roundedRectPath(rect, r) : rectPath(rect));
    }
    case 'circle': {
      const r = num(element, 'r');
      return ok(
        r > 0 ? ellipsePath(num(element, 'cx'), num(element, 'cy'), r, r) : [],
      );
    }
    case 'ellipse': {
      const rx = num(element, 'rx');
      const ry = num(element, 'ry');
      return ok(
        rx > 0 && ry > 0
          ? ellipsePath(num(element, 'cx'), num(element, 'cy'), rx, ry)
          : [],
      );
    }
    case 'line':
      return ok([
        { type: 'M', x: num(element, 'x1'), y: num(element, 'y1') },
        { type: 'L', x: num(element, 'x2'), y: num(element, 'y2') },
      ]);
    default: {
      // A polygon is closed; a polyline is closed only when filled.
      const values =
        (element.getAttribute('points') ?? '')
          .match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)
          ?.map(Number) ?? [];
      if (values.length < 4) return ok([]);
      const out: PathCommand[] = [{ type: 'M', x: values[0], y: values[1] }];
      for (let i = 2; i + 1 < values.length; i += 2)
        out.push({ type: 'L', x: values[i], y: values[i + 1] });
      if (element.localName === 'polygon') out.push({ type: 'Z' });
      return ok(out);
    }
  }
}
