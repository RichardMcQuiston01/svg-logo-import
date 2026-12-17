/**
 * Turns SVG logos into clean, filled outlines for laser, CNC and vinyl
 * work: strokes become shapes, text becomes outlines, and everything is
 * merged so nothing overlaps.
 */
export {
  MAX_LOGO_BYTES,
  MAX_LOGO_COMMANDS,
  fitLogo,
  importSvgLogo,
  type ImportOptions,
  type ImportedLogo,
  type SvgParser,
} from './importSvgLogo.js';
export {
  fontCategory,
  parseFont,
  type FallbackFont,
  type FallbackFontLoader,
  type FallbackFontRequest,
  type FontCategory,
} from './fonts.js';
export {
  boundsOfCommands,
  flattenCommands,
  scaleCommands,
  toSvgPathData,
  translateCommands,
  type Point,
  type Polyline,
} from './geometry.js';
export { parsePathData } from './path.js';
export {
  toCoreVectorCommands,
  type CoreVectorCommand,
  type CoreVectorPoint,
} from './coreVector.js';
export { err, ok, type Result } from './result.js';
export type { PathCommand, Rect } from './types.js';
