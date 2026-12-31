# 01 — Selection, Range & Cursor Model (Helix 25.07.1)

Derived directly from `helix-core/src/selection.rs` and `helix-core/src/chars.rs`.

## 1. `Range` Representation

A Helix `Range` is a half-open character-offset span `[from, to)` defined by:
- `anchor: number` — fixed end when extending.
- `head: number` — moving end; the block cursor sits **1 char inward from `head`** when forward.
- `oldCol: number | null` — sticky visual column remembered across `j`/`k` vertical moves; reset to `null` by horizontal moves, edits, `new`, `point`, `merge`, `putCursor`; preserved by `flip` and `minWidth1`.

### Fundamental Methods
- `from() = Math.min(anchor, head)`
- `to() = Math.max(anchor, head)`
- `len() = to() - from()`
- `isEmpty() = anchor === head`
- `direction() = head < anchor ? 'backward' : 'forward'` (empty is `'forward'`)
- `flip()` swaps `anchor` and `head`, preserving `oldCol`.
- `withDirection(dir)` returns `[from, to]` (forward) or `[to, from]` (backward).

### Block Cursor Position (`cursor(text)`)
- If `head > anchor`: `head - 1` (last char inside `[anchor, head)`).
- If `head <= anchor`: `head` (char at `head`, including backward selection and empty range).

### `putCursor(text, pos, extend)`
Implements 1-width block-cursor semantics:
- **`extend = false`**: returns `Range.point(pos)` (which `ensureInvariants` / `minWidth1` widens to `[pos, pos + 1)` unless at EOF).
- **`extend = true`**:
  1. Keep anchor grapheme included when crossing over `anchor`:
     - If `head >= anchor && pos < anchor`: `newAnchor = Math.min(len, anchor + 1)`
     - Else if `head < anchor && pos >= anchor`: `newAnchor = Math.max(0, anchor - 1)`
     - Else: `newAnchor = anchor`
  2. Include the char at `pos`:
     - If `newAnchor <= pos`: `Range(newAnchor, Math.min(len, pos + 1))`
     - Else: `Range(newAnchor, pos)`

### `minWidth1(text)` & `Selection.ensureInvariants(text)`
- In Normal and Select mode, every range has width `>= 1` unless `anchor === head === text.length` (EOF): if `anchor === head && head < text.length`, widen `head = head + 1`.
- `Selection = { ranges: Range[], primaryIndex: number }` is never empty (`ranges.length >= 1`), sorted ascending by `from()`, with overlapping ranges merged via `merge`:
  - `a.overlaps(b)` iff `a.from() === b.from() || (a.to() > b.from() && b.to() > a.from())` (adjacent non-empty ranges do NOT overlap).
  - `a.merge(b)`: if both strictly backward (`anchor > head`), `(max(a1,a2), min(h1,h2))`; else forward `(min(from1,from2), max(to1,to2))`.
  - `primaryIndex` tracks the primary range across sort and merge.

## 2. Mapping Helix `Selection` to VS Code

VS Code's `TextEditorCursorStyle.Block` draws a block on `active`, and highlights `[anchor, active)`. To avoid double-highlighting 1-char Normal cursors:
- **Insert mode**: render every range as a zero-width caret `Selection(pos, pos)` at `range.cursor(text)` (or `range.head` for `append_mode`).
- **Normal / Select mode (Block cursor covers `[active, active + 1)`)**:
  - Always render `Selection(anchorPos, cursorPos)` where `cursorPos = doc.positionAt(range.cursor(text))`.
  - Forward `[anchor, head)`: highlight `[anchor, head - 1)` + Block on `head - 1` = exact `[anchor, head)`. Line selection (`x`) puts the Block cursor on the EOL cell of the selected line instead of bleeding onto the next line's col 0.
  - Backward `(anchor, head)`: highlight `[head, anchor)` with Block on `head` = exact `[head, anchor)`.
  - 1-char cursor (`head === anchor + 1`): `cursorPos === anchorPos`, naturally rendering a crisp 1-cell Block cursor.
- **Primary cursor**: VS Code treats `editor.selections[0]` as primary; we keep `HelixSelection` authoritative in memory and only re-sync from VS Code on mouse clicks, external edits, or leaving Insert mode.

## 3. Character Categorization (`helix-core/src/chars.rs`)

Strict precedence order for `categorizeChar(ch)`:
1. `Eol`: `ch === '\n' || ch === '\r'`
2. `Whitespace`: `/\s/.test(ch)` (excluding `Eol`)
3. `Word`: `/[\p{L}\p{N}_]/u.test(ch)`
4. `Punctuation`: `/[\p{P}\p{S}]/u.test(ch)` (punctuation & math/currency/modifier symbols)
5. `Unknown`: everything else
