# Changelog

All notable changes to this package are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-17

### Added

- `importSvgLogo` turns an SVG logo into filled outlines that never overlap. It handles strokes, `<style>` classes, transforms, embedded TTF, OTF, WOFF and WOFF2 fonts, `<tspan>`, letter-spacing, `text-anchor` and `<textPath>`.
- `<use>` and `<symbol>` copies are expanded, with a guard against loops and runaway files.
- A `fallbackFont` option for text whose font isn't embedded. The package ships no fonts.
- `maxBytes`, `maxCommands` and `parser` options, so it runs in Node.js with jsdom or linkedom.
- Helpers: `fitLogo`, `toSvgPathData`, `boundsOfCommands`, `parsePathData`, `parseFont`, `fontCategory` and `toCoreVectorCommands`.

The importer started in the [Laser Engraving Business Card Generator](https://github.com/RichardMcQuiston01/congenial-parakeet).

[Unreleased]: https://github.com/RichardMcQuiston01/svg-logo-import/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/RichardMcQuiston01/svg-logo-import/releases/tag/v0.1.0
