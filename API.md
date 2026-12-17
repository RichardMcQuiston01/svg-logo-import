# API

[Back to README](./README.md)

| [importSvgLogo](#importsvglogo) | [Options](#options) | [Fallback Fonts](#fallback-fonts) | [Helpers](#helpers) | [Types](#types) | [Warnings](#warnings) |

## importSvgLogo

```ts
importSvgLogo(source: string, options?: ImportOptions): Promise<Result<ImportedLogo>>
```

Reads SVG text and returns filled outlines. The file is parsed, never added to a page, so scripts in it never run.

On success, `value` holds:

| Field      | What it is                                                              |
| ---------- | ----------------------------------------------------------------------- |
| `commands` | `PathCommand[]` outlines in the SVG's own units. No two shapes overlap. |
| `warnings` | `string[]` plain-language notes about anything skipped or swapped.      |

On failure, `error` says what went wrong, such as "That file is not a valid SVG."

[Back to Top](#api)

## Options

| Option         | Default                      | What it does                                                                                        |
| -------------- | ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `fallbackFont` | none                         | Supplies a font for text whose font is not saved in the SVG. See [Fallback Fonts](#fallback-fonts). |
| `maxBytes`     | `MAX_LOGO_BYTES` (200 KB)    | The largest file accepted.                                                                          |
| `maxCommands`  | `MAX_LOGO_COMMANDS` (20,000) | The most path commands accepted.                                                                    |
| `parser`       | the global `DOMParser`       | A parser to use where there is none, such as Node.js.                                               |

[Back to Top](#api)

## Fallback Fonts

Text is drawn with a font saved in the SVG's `<style>` as an `@font-face` rule with a `data:` URL. TTF, OTF, WOFF, and WOFF2 all work. When a weight is missing, the closest saved weight is used.

When no saved font matches, the importer calls `fallbackFont` once for each font family and weight:

```ts
type FallbackFontLoader = (request: {
  families: readonly string[]; // lowercased, in order, e.g. ['brand', 'serif']
  category: 'sans-serif' | 'serif' | 'monospace';
  weight: number; // 100 to 900
}) => Promise<Result<{ font: Font; label: string; exact?: boolean }>>;
```

- `category` is a best guess from the family names. `fontCategory(families)` gives the same guess.
- `label` names your font in warnings, such as "Arial".
- Set `exact: true` when your font is the one the logo asks for. Then no warning is added.
- Return `{ ok: false, error }` to skip that text. The error is added to the warnings.

The package does not ship any fonts.

[Back to Top](#api)

## Helpers

| Function                                | What it does                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `fitLogo(commands, box)`                | Scales and centers outlines to fit inside `box`, keeping their shape.                                   |
| `toSvgPathData(commands, precision?)`   | Writes outlines as an SVG path `d` string, with 3 decimals by default.                                  |
| `boundsOfCommands(commands)`            | The bounding box, or `null` when empty.                                                                 |
| `translateCommands(commands, dx, dy)`   | Moves outlines.                                                                                         |
| `scaleCommands(commands, sx, sy?)`      | Scales outlines from the origin. `sy` defaults to `sx`.                                                 |
| `flattenCommands(commands, tolerance?)` | Turns curves into polylines.                                                                            |
| `parsePathData(d)`                      | Reads an SVG path `d` string into commands.                                                             |
| `parseFont(buffer)`                     | Reads a TTF, OTF, or WOFF font with opentype.js.                                                        |
| `fontCategory(families)`                | Guesses `sans-serif`, `serif`, or `monospace`.                                                          |
| `toCoreVectorCommands(commands)`        | Converts to [core-vector](https://www.npmjs.com/package/@richardmcquiston01/core-vector)'s path format. |
| `ok(value)` and `err(message)`          | Build a `Result`.                                                                                       |

[Back to Top](#api)

## Types

`PathCommand` uses absolute coordinates with y pointing down:

```ts
type PathCommand =
  | { type: 'M' | 'L'; x: number; y: number }
  | { type: 'Q'; x1: number; y1: number; x: number; y: number }
  | {
      type: 'C';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      x: number;
      y: number;
    }
  | { type: 'Z' };
```

`Result<T>` is `{ ok: true; value: T }` or `{ ok: false; error: string }`.

[Back to Top](#api)

## Warnings

Warnings do not stop the import. Show them to the person who uploaded the logo.

| Warning starts with                        | Cause                                                                      |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| Logo text in “…” was drawn with …          | The font is not saved in the SVG, and your fallback font was used instead. |
| Logo text in “…” was skipped               | The font is not saved in the SVG, and there is no fallback font.           |
| These characters aren’t in the logo’s font | The font has no shape for some characters. They show as boxes.             |
| Text on a path was skipped                 | A `<textPath>` points at a path that does not exist.                       |
| A linked (`<use>`) shape points at nothing | A `<use>` points at an id that does not exist.                             |
| A linked (`<use>`) shape refers to itself  | A `<use>` loops back to itself or nests more than 16 deep.                 |
| Images inside the logo were skipped        | The SVG has `<image>` elements.                                            |
| Some logo text was skipped                 | A font could not be read or loaded.                                        |

[Back to Top](#api)

---

[Back to README](./README.md)
