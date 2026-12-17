/**
 * Just enough of SVG styling to read logos: presentation attributes, the
 * style attribute, simple <style> rules (tag, .class and #id selectors)
 * and inheritance. Also collects embedded @font-face fonts.
 */

/** Properties we read. All but display are inherited. */
const PROPERTIES = [
  'display',
  'visibility',
  'fill',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'text-anchor',
] as const;

export type StyleProperty = (typeof PROPERTIES)[number];
export type Style = Readonly<Partial<Record<StyleProperty, string>>>;

const NOT_INHERITED = new Set<StyleProperty>(['display']);

/** Initial values, used when nothing sets a property. */
const INITIAL: Readonly<Record<StyleProperty, string>> = {
  display: 'inline',
  visibility: 'visible',
  fill: 'black',
  'fill-rule': 'nonzero',
  stroke: 'none',
  'stroke-width': '1',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'stroke-miterlimit': '4',
  'font-family': 'sans-serif',
  'font-size': '16',
  'font-weight': 'normal',
  'letter-spacing': '0',
  'text-anchor': 'start',
};

interface CssRule {
  readonly selector: string;
  readonly specificity: number;
  readonly order: number;
  readonly declarations: Style;
}

/** A font embedded in the SVG as a data: URL. */
export interface EmbeddedFont {
  readonly family: string;
  readonly weight: number;
  readonly format: 'truetype' | 'opentype' | 'woff' | 'woff2';
  readonly base64: string;
}

/** The style rules and fonts found in a document's <style> elements. */
export interface StyleSheet {
  readonly rules: readonly CssRule[];
  readonly fonts: readonly EmbeddedFont[];
}

/** Reads every <style> element in `root`. */
export function readStyleSheet(root: Element): StyleSheet {
  const rules: CssRule[] = [];
  const fonts: EmbeddedFont[] = [];
  for (const style of Array.from(root.getElementsByTagName('style'))) {
    let css = (style.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    css = css.replace(/@font-face\s*\{([^}]*)\}/g, (_, body: string) => {
      const font = parseFontFace(body);
      if (font) fonts.push(font);
      return '';
    });
    // Drop other at-rules (with or without a block).
    css = css.replace(/@[^{;]+(\{[^}]*\}|;)/g, '');
    for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const declarations = parseDeclarations(match[2]);
      for (const raw of match[1].split(',')) {
        const selector = raw.trim();
        const specificity = selectorSpecificity(selector);
        if (specificity === null) continue;
        rules.push({
          selector,
          specificity,
          order: rules.length,
          declarations,
        });
      }
    }
  }
  return { rules, fonts };
}

/**
 * The computed style of `element`: its own declarations over inherited
 * values. Precedence: style attribute, then <style> rules, then
 * presentation attributes, then the parent.
 */
export function computeStyle(
  element: Element,
  parent: Style | null,
  sheet: StyleSheet,
): Style {
  const own: Partial<Record<StyleProperty, string>> = {};
  for (const property of PROPERTIES) {
    const value = element.getAttribute(property);
    if (value !== null && value.trim() !== '') own[property] = value.trim();
  }
  const matching = sheet.rules
    .filter((rule) => matchesSelector(element, rule.selector))
    .sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  for (const rule of matching) Object.assign(own, rule.declarations);
  Object.assign(own, parseDeclarations(element.getAttribute('style') ?? ''));

  const result: Partial<Record<StyleProperty, string>> = {};
  for (const property of PROPERTIES) {
    const value = own[property];
    if (value !== undefined && value !== 'inherit') result[property] = value;
    else if (parent && !NOT_INHERITED.has(property))
      result[property] = parent[property];
  }
  return result;
}

/** A property's value, or its initial value when unset. */
export function styleValue(style: Style, property: StyleProperty): string {
  return style[property] ?? INITIAL[property];
}

/** True when a fill or stroke value paints nothing. */
export function isNoPaint(value: string): boolean {
  const v = value.trim().toLowerCase();
  return v === 'none' || v === 'transparent';
}

/** Parses a length in user units; px, pt and mm are converted. */
export function parseLength(value: string, fallback: number): number {
  const match =
    /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z%]*)/i.exec(value);
  if (!match) return fallback;
  const n = Number(match[1]);
  const unit = match[2].toLowerCase();
  const scale: Record<string, number> = {
    '': 1,
    px: 1,
    pt: 4 / 3,
    pc: 16,
    mm: 96 / 25.4,
    cm: 96 / 2.54,
    in: 96,
  };
  const factor = scale[unit];
  return factor === undefined || !Number.isFinite(n) ? fallback : n * factor;
}

/** Numeric font weight: normal is 400, bold is 700. */
export function fontWeightNumber(value: string): number {
  const v = value.trim().toLowerCase();
  if (v === 'bold' || v === 'bolder') return 700;
  if (v === 'normal' || v === 'lighter') return 400;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : 400;
}

/** Splits a font-family list into lowercase names without quotes. */
export function fontFamilies(value: string): string[] {
  return value
    .split(',')
    .map((name) =>
      name
        .trim()
        .replace(/^["']|["']$/g, '')
        .toLowerCase(),
    )
    .filter(Boolean);
}

function parseDeclarations(
  text: string,
): Partial<Record<StyleProperty, string>> {
  const result: Partial<Record<StyleProperty, string>> = {};
  for (const part of text.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const value = part
      .slice(colon + 1)
      .replace(/!important/i, '')
      .trim();
    if ((PROPERTIES as readonly string[]).includes(key) && value)
      result[key as StyleProperty] = value;
  }
  return result;
}

/** Only `tag`, `.class` and `#id`, optionally combined (`path.cls-1`). */
const SIMPLE_SELECTOR = /^([a-z][\w-]*)?((?:[.#][\w-]+)*)$/i;

function selectorSpecificity(selector: string): number | null {
  const match = SIMPLE_SELECTOR.exec(selector);
  if (!match || selector === '') return null;
  const parts = match[2].match(/[.#][\w-]+/g) ?? [];
  const ids = parts.filter((p) => p.startsWith('#')).length;
  return ids * 100 + (parts.length - ids) * 10 + (match[1] ? 1 : 0);
}

function matchesSelector(element: Element, selector: string): boolean {
  const match = SIMPLE_SELECTOR.exec(selector);
  if (!match) return false;
  if (match[1] && match[1].toLowerCase() !== element.localName.toLowerCase())
    return false;
  const classes = (element.getAttribute('class') ?? '').split(/\s+/);
  for (const part of match[2].match(/[.#][\w-]+/g) ?? []) {
    const name = part.slice(1);
    if (
      part.startsWith('#')
        ? element.getAttribute('id') !== name
        : !classes.includes(name)
    )
      return false;
  }
  return true;
}

function parseFontFace(body: string): EmbeddedFont | null {
  const family = /font-family\s*:\s*([^;]+)/i.exec(body)?.[1];
  const src =
    /url\(\s*["']?data:([^;,]*)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)["']?\s*\)\s*(?:format\(\s*["']?([\w-]+)["']?\s*\))?/i.exec(
      body,
    );
  if (!family || !src) return null;
  const hint = `${src[3] ?? ''} ${src[1]}`.toLowerCase();
  const format = hint.includes('woff2')
    ? 'woff2'
    : hint.includes('woff')
      ? 'woff'
      : hint.includes('otf') || hint.includes('opentype')
        ? 'opentype'
        : 'truetype';
  return {
    family: fontFamilies(family)[0] ?? '',
    weight: fontWeightNumber(
      /font-weight\s*:\s*([^;]+)/i.exec(body)?.[1] ?? 'normal',
    ),
    format,
    base64: src[2].replace(/\s+/g, ''),
  };
}
