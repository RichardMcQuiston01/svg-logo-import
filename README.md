# svg-logo-import

- Author: [Richard McQuiston](mailto:richard.mcquiston01@gmail.com)
- Website: https://richardmcquiston.com/

## Table of Contents

| [Overview](#overview) | [Getting Started](#getting-started) | [API](#api) | [Known Limits](#known-limits) | [Support](#support) | [License](#license) | [Copyright](#copyright) |

## Overview

svg-logo-import turns a Scalable Vector Graphics (SVG) logo into clean, filled outlines. Laser, Computer Numerical Control (CNC), and vinyl software can then cut or engrave it as it looks on screen.

Logos made in design apps often use strokes, text, and overlapping shapes. Laser software fills these in its own way, so letters lose their holes and thin lines vanish. This package fixes that:

- **Strokes** become filled shapes at their full width, with the right caps and joins.
- **Text** becomes outlines, drawn with the font saved inside the SVG.
- **Overlaps** are merged, so no two shapes cover the same spot.
- **Linked copies** (`<use>` and `<symbol>`) are expanded in place.
- **Hidden parts** are skipped, such as `display:none` shapes and paths inside `<defs>`.

It is written in TypeScript and runs in the browser or in Node.js.

[Back to Top](#table-of-contents)

## Getting Started

### Prerequisites

- Node.js 22 or newer
- A Document Object Model (DOM) parser. Browsers have one built in. In Node.js, use [jsdom](https://github.com/jsdom/jsdom) or [linkedom](https://github.com/WebReflection/linkedom).

### Installation

```bash
npm install @richardmcquiston01/svg-logo-import
```

### Usage

Pass the SVG text to `importSvgLogo`. Check `ok` before you use the result.

```ts
import {
  importSvgLogo,
  toSvgPathData,
} from '@richardmcquiston01/svg-logo-import';

const result = await importSvgLogo(svgText);
if (!result.ok) {
  console.error(result.error);
} else {
  const { commands, warnings } = result.value;
  warnings.forEach((warning) => console.warn(warning));
  const d = toSvgPathData(commands); // one SVG path, ready to fill
}
```

The outlines use the SVG's own units. Use `fitLogo` to scale them into a box.

### Examples

Fit a logo into a 20 × 20 mm area:

```ts
import { fitLogo } from '@richardmcquiston01/svg-logo-import';

const placed = fitLogo(commands, { x: 5, y: 5, width: 20, height: 20 });
```

Draw text with your own font when the SVG has no font saved in it:

```ts
import { importSvgLogo, parseFont } from '@richardmcquiston01/svg-logo-import';

const fontBytes = await (
  await fetch('/fonts/Arimo-Regular.woff')
).arrayBuffer();
const font = parseFont(fontBytes);

const result = await importSvgLogo(svgText, {
  fallbackFont: async () =>
    font.ok ? { ok: true, value: { font: font.value, label: 'Arimo' } } : font,
});
```

Without a fallback font, that text is skipped and a warning says so.

Run it in Node.js with jsdom:

```ts
import { JSDOM } from 'jsdom';
import { importSvgLogo } from '@richardmcquiston01/svg-logo-import';

const { DOMParser } = new JSDOM().window;
const result = await importSvgLogo(svgText, { parser: new DOMParser() });
```

Use the outlines with [core-vector](https://www.npmjs.com/package/@richardmcquiston01/core-vector):

```ts
import { toCoreVectorCommands } from '@richardmcquiston01/svg-logo-import';

const path = {
  id: crypto.randomUUID(),
  commands: toCoreVectorCommands(commands),
};
```

[Back to Top](#table-of-contents)

## API

See [API](./API.md) for every option, type, and warning.

[Back to Top](#table-of-contents)

## Known Limits

- Curves in stroked shapes become short straight steps. They are fine enough for engraving.
- A `<symbol>`'s own `viewBox` is not applied. Its shapes are placed as a group.
- Text ignores `rotate`, `textLength`, and vertical writing.
- Images, scripts, and links to other files are dropped. Images add a warning.
- Fonts are read only from `data:` URLs inside the SVG. Web fonts are not downloaded.

[Back to Top](#table-of-contents)

## Support

If this package has helped you or someone you know, please consider donating. I appreciate any help to offset the costs of development and/or AI Credits.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/P1V529Z7ZP)

To report a bug or ask for a feature, open an [issue](https://github.com/RichardMcQuiston01/svg-logo-import/issues).

[Back to Top](#table-of-contents)

## License

MIT. See the [LICENSE](./LICENSE) file.

This package uses [clipper2-ts](https://www.npmjs.com/package/clipper2-ts) (Boost Software License), [opentype.js](https://www.npmjs.com/package/opentype.js) (MIT), and [woff2-encoder](https://www.npmjs.com/package/woff2-encoder) (MIT).

[Back to Top](#table-of-contents)

## Copyright

(c)2026 Richard McQuiston. All rights reserved.

[Back to Top](#table-of-contents)
