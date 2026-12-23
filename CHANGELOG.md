# Changelog

All notable changes to **Style Pastel** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.2] - 2026-12-23

### Changed

- Moved to the `juncha9` publisher under a new extension ID, `juncha9.style-pastel-v2`. The previous extension, `alkemic-studio.style-pastel`, no longer receives updates, so install this one and uninstall the old one.

## [0.1.1] - 2026-12-23

### Changed

- The license names juncha9 as the sole copyright holder. The MIT terms are unchanged.

## [0.1.0] - 2026-10-25

### Changed

- Render visible lines and a 20-line margin, reusing decorations while scrolling inside that margin.
- Prioritize visible property names and CSS variable references over the margin, including references within multiline values.
- Share parsing and bounded edit debounce state per document across split editors.
- Remove the full-source cache and redundant line-offset scans; release tokens and timers when documents are hidden, closed, or highlighting is disabled.
- Stream style fragments and limit documents to 2,097,152 UTF-16 code units, 200,000 declarations, and 4,000 decoration ranges per editor.
- Batch safe edits within one plain declaration value, reusing unaffected tokens for equal-length changes and shifting the suffix once for length changes.

### Fixed

- Preserve complete multiline style strings and JSX objects during edits instead of reparsing an arbitrary five-line window.
- Refresh all visible split editors after a document edit and use VS Code's position mapping for CR, LF, and CRLF files.

### Added

- Regression tests and a mock API benchmark for decoration allocations, editing work, and retained JavaScript heap.
- Performance limits, benchmark results and tradeoffs, and development instructions in the README.

## [0.0.1] - 2026-05-05

### Added

- Initial release.
- Category-based highlighting for HTML inline `style` declarations across six groups: **Layout**, **Box**, **Typography**, **Surface**, **Motion**, **Other**. Palette matches [Tailwind Pastel](https://marketplace.visualstudio.com/items?itemName=juncha9.tailwind-pastel-v2).
- Anchor-only decoration: only the property name (e.g. `padding` in `padding: 16px`) gets the category color — values stay untinted so dense walls of declarations remain readable.
- CSS custom property highlighting:
    - `--brand: red;` — the declaration's property name gets a distinct cool tone (slate-300).
    - `var(--brand)` references inside values — the same tone as custom property names.
- Long property names classify by their longest matching prefix — `padding-inline-start` → Box, `border-top-left-radius` → Surface, `-webkit-mask-image` → Surface, `transition-timing-function` → Motion.
- Style string detection from:
    - Attributes: `style`, `:style` (Vue), `[style]` (Angular), `ngStyle`.
    - JSX expressions: `style={` `` ` `` `...` `` ` `` `}` tagged-template form (no `${}` interpolation).
    - JSX object form: `style={{ paddingTop: 16, color: 'red' }}`.
        - camelCase keys (`paddingTop` → `padding-top`) classify correctly.
        - Vendor prefixes via leading uppercase (`WebkitMaskImage` → `-webkit-mask-image`).
        - Quoted keys keep their literal form, so `'padding-top'` and `'--brand'` work.
        - String literals, template literals (with `${}` interpolation), comments, and nested `()`/`[]`/`{}` inside values don't split a declaration.
        - Spread (`...base`) and computed keys (`[expr]`) are skipped.
- Setting `stylePastel.enabled` (boolean, default `true`).
- Commands:
    - `Style Pastel: Toggle Highlighting` — flip the enabled setting (workspace target if defined, otherwise global).
- Development-only hover shows the declaration's property name, category, and source text in an Extension Development Host.
- Supported languages: TypeScript React, JavaScript React, HTML, Vue, Svelte, Astro.
- Performance:
    - Debounced re-highlighting (150ms) on document changes.
    - Document-level token cache keyed by `TextDocument.version`.
    - Windowed incremental rescan for single-line edits — only the affected ±5 lines are re-extracted, the rest of the cache is shifted by the change delta.

[0.1.2]: https://github.com/juncha9/style-pastel/releases/tag/ver/0.1.2
[0.1.1]: https://github.com/juncha9/style-pastel/releases/tag/ver/0.1.1
[0.1.0]: https://github.com/juncha9/style-pastel/compare/v0.0.1...v0.1.0
[0.0.1]: https://github.com/juncha9/style-pastel/releases/tag/v0.0.1
