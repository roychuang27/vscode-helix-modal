# 04 — Match, Surround, Textobjects & Keybind Hint Dialog (Helix 25.07.1)

Derived directly from `helix-core/src/match_brackets.rs`, `helix-core/src/surround.rs`, `helix-core/src/textobject.rs`, and `helix-term/src/ui/editor.rs`.

## 1. Pairs & `mm` Matching Bracket
- **Asymmetric `BRACKETS`**: `()`, `{}`, `[]`, `<>`, `‘’`, `“”`, `«»`, `「」`, `（）`.
- **All `PAIRS`**: `BRACKETS` + `""`, `''`, `` `` ``.
- `getPair(ch)` looks up `(open, close)` in `PAIRS` matching either side, else `(ch, ch)`.
- **`mm` (`match_brackets`)**:
  - From `pos = range.cursor(text)`:
    - If `text[pos]` is an open/close bracket, scans forward/backward with nesting depth (up to 10,000 chars) to find its matching bracket.
    - If not on a bracket (fuzzy fallback matching Helix's tree-sitter behavior): finds the closest enclosing pair `(openIdx, closeIdx)` and jumps to `closeIdx` (so a second `mm` jumps to `openIdx`).
  - Updates via `range.putCursor(text, matchPos, extend)`.

## 2. Surround (`ms`, `mr`, `md`)
- **`findNthPairsPos(text, ch, range, n)`**:
  - `(open, close) = getPair(ch)`, `pos = range.cursor(text)`.
  - If `open === close`: error if `text[pos] === open`; else `(findNthPrev(open, pos, n), findNthNext(close, pos, n))`.
  - If `open !== close`:
    - `findNthOpenPair`: if `text[pos] === open`, returns `pos`; else scans backward `n` times with `stepOver` nesting counter (handling cursor on `close`).
    - `findNthClosePair`: symmetric forward scan.
- **`findNthClosestPairsPos(text, range, n)` (used by `m`)**:
  - Scans forward from `range.from()` maintaining a stack of open brackets; on an unmatched close bracket, finds its matching open bracket and accepts it if it encloses the full selection (`open <= from && close >= to - 1`), decrementing `n` until `n === 1`.
- **`ms<ch>` (`surround_add`)**:
  - Inserts `open` at `range.from()` and `close` at `range.to()`.
  - **Expands each range to include the added surround chars**, preserving direction. Exits Select mode.
- **`mr<from><to>` (`surround_replace`)**:
  - Stage 1 (`<from>`): `'m'` uses closest pair, else `findNthPairsPos(from)`.
  - Stage 2 (`<to>`): maps via `getPair(to)`, replaces both delimiter positions sorted ascending, preserves original selection, exits Select mode.
- **`md<ch>` (`surround_delete`)**:
  - `'m'` uses closest pair, else `findNthPairsPos(ch)`. Deletes both delimiter positions sorted ascending, exits Select mode.

## 3. Textobjects (`mi` / `ma`)
- **`w` / `W` (`textobject_word`)**:
  - From `pos = range.cursor(text)`:
  - If `text[pos]` is whitespace or EOL: returns point range at `pos`.
  - Else expands `wordStart..wordEnd` across contiguous chars of same `CharCategory` (`w`) or non-whitespace (`W`).
  - `Inside`: `[wordStart, wordEnd)`.
  - `Around`: if horizontal whitespace exists immediately right of `wordEnd`, includes right whitespace `[wordStart, wordEnd + right)`; else includes horizontal whitespace immediately left of `wordStart` `[wordStart - left, wordEnd)`.
- **`p` (`textobject_paragraph`)**:
  - Paragraph = contiguous non-empty lines (`line !== ''`).
  - Finds start of current paragraph, steps forward `count` paragraphs.
  - `Around`: includes trailing empty lines; `Inside`: excludes trailing empty lines.
- **`m` and pair chars (`(`, `)`, `[`, `]`, `{`, `}`, `<`, `>`, `"`, `'`, `` ` ``, or any non-alphanumeric char)**:
  - Uses `findNthClosestPairsPos` (`m`) or `findNthPairsPos` (char) with `count`.
  - `Inside`: `(open + 1, close)`.
  - `Around`: `(open, close + 1)`.
  - Preserves selection direction.

## 4. Keybind Hint Dialog (`autoinfo`)
Matches Helix's `editor.autoinfo` behavior:
- **Menu hints**: `g` (Goto), `m` (Match), `Space`, `Space w` / `Ctrl+w` (Window), `[` (Prev), `]` (Next), `z` (View).
- **Callback hints** (shown when awaiting a char argument):
  - `mi` (`Match inside`), `ma` (`Match around`)
  - `ms` (`Surround selections with`)
  - `mr` Stage 1 (`Replace surrounding pair of`) → Stage 2 (`Replace with a pair of`)
  - `md` (`Delete surrounding pair of`)
  - `"` (`Select register` — dynamically populated with live previews of non-empty registers!)
- **No popup** for `f`/`t`/`F`/`T`/`r` (shown only in the status bar as pending keys, matching Helix).
- Dismissed immediately on command completion or `Esc`.
