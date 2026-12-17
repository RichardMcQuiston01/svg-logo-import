import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Font } from 'opentype.js';
import { parseFont, type FallbackFontLoader } from '../fonts.js';
import { err, ok } from '../result.js';

/** Test fonts from Fontsource, metric-compatible with the classic families. */
const TEST_FONTS = {
  arial: { package: 'arimo', label: 'Arial' },
  times: { package: 'tinos', label: 'Times New Roman' },
  courier: { package: 'cousine', label: 'Courier New' },
} as const;

export type TestFontId = keyof typeof TEST_FONTS;

/** Families each test font matches exactly. */
const EXACT: Readonly<Record<string, TestFontId>> = {
  arial: 'arial',
  arimo: 'arial',
  helvetica: 'arial',
  'sans-serif': 'arial',
  'times new roman': 'times',
  times: 'times',
  tinos: 'times',
  serif: 'times',
  'courier new': 'courier',
  courier: 'courier',
  cousine: 'courier',
  monospace: 'courier',
};

/** Raw WOFF (or WOFF2) bytes from node_modules. */
export function readTestFontBytes(
  id: TestFontId,
  bold = false,
  format: 'woff' | 'woff2' = 'woff',
): Uint8Array {
  const name = TEST_FONTS[id].package;
  return readFileSync(
    resolve(
      'node_modules/@fontsource',
      name,
      'files',
      `${name}-latin-${bold ? 700 : 400}-normal.${format}`,
    ),
  );
}

/** Loads and parses a test font, throwing on failure. */
export function requireTestFont(id: TestFontId, bold = false): Font {
  const bytes = readTestFontBytes(id, bold);
  const result = parseFont(
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer,
  );
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/**
 * A fallback loader like an app would write: the first family it knows
 * is drawn without a warning; anything else gets the closest category.
 */
export const testFallback: FallbackFontLoader = async (request) => {
  try {
    const knownIndex = request.families.findIndex((f) => f in EXACT);
    const id: TestFontId =
      knownIndex >= 0
        ? EXACT[request.families[knownIndex]]
        : request.category === 'serif'
          ? 'times'
          : request.category === 'monospace'
            ? 'courier'
            : 'arial';
    return ok({
      font: requireTestFont(id, request.weight >= 600),
      label: TEST_FONTS[id].label,
      exact: knownIndex === 0,
    });
  } catch (error) {
    return err(`Could not load a test font: ${String(error)}`);
  }
};
