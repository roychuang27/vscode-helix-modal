# 02 — Motions & Navigation (Helix 25.07.1)

Derived directly from `helix-core/src/movement.rs`, `helix-core/src/search.rs`, and `helix-term/src/commands.rs`.

## 1. Horizontal (`h`/`l`) & Vertical (`j`/`k`)
- **`h` / `l` (`moveHorizontally`)**:
  - Starts from `pos = range.cursor(text)`.
  - Clamps `newPos = clamp(pos ± count, 0, text.length)` (crosses line boundaries).
  - Returns `range.putCursor(text, newPos, extend)` (resets `oldCol = null`).
- **`j` / `k` (`moveVertically`)**:
  - Computes `pos = range.cursor(text)`, `(line, col)` at `pos`.
  - Uses sticky `targetCol = range.oldCol ?? col`.
  - Moves `newLine = clamp(line ± count, 0, lineCount - 1)`.
  - Clamps column to the line's length (stopping on the line ending for non-last lines, or `lineLen` for last line).
  - Returns `range.putCursor(text, newPos, extend)` with `oldCol = targetCol`.

## 2. Word Motions (`w`, `W`, `e`, `E`, `b`, `B`)

### `wordMove(text, range, count, target)`
1. `isPrev` is true for `b`/`B`.
2. Early-out: if `(isPrev && range.head === 0) || (!isPrev && range.head === text.length)`, return `range` unchanged.
3. Convert current cursor grapheme to a 1-char `startRange` oriented in motion direction:
   - `isPrev`: `anchor < head ? Range(head, head - 1) : Range(min(len, head + 1), head)`
   - `!isPrev`: `anchor < head ? Range(head - 1, head) : Range(head, min(len, head + 1))`
4. Repeat `count` times: `next = rangeToTarget(text, target, range)`. Stop early if unchanged.

### `rangeToTarget(text, target, origin)`
- `anchor = origin.anchor`, `head = origin.head`.
- For forward (`!isPrev`): `prevCh = head > 0 ? text[head - 1] : null`, steps `head += 1` reading `text[head]`.
- For backward (`isPrev`): `prevCh = head < len ? text[head] : null`, steps `head -= 1` reading `text[head - 1]`.
- **Skip initial line endings**: while next char is `Eol`, set `prevCh = ch` and advance `head`. If `prevCh` is now `Eol`, reset `anchor = head`.
- Record `headStart = head`. Loop while next char `nextCh` exists:
  - If `prevCh === null || reachedTarget(target, prevCh, nextCh)`:
    - If `head === headStart`: `anchor = head` (started right on a boundary — begin selection here and keep scanning).
    - Else: `break`.
  - `prevCh = nextCh`; advance `head`.
- Return `Range(anchor, head)`.

### Boundary & Target Predicates
- `isWordBoundary(a, b)`: `categorizeChar(a) !== categorizeChar(b)`.
- `isLongWordBoundary(a, b)`: same, EXCEPT `(Word, Punctuation)` and `(Punctuation, Word)` are NOT boundaries.
- `reachedTarget(target, prevCh, nextCh)`:
  - `w` (`NextWordStart`): `isWordBoundary(prevCh, nextCh) && (isEol(nextCh) || !isWhitespace(nextCh))`
  - `e` / `b` (`NextWordEnd` / `PrevWordStart`): `isWordBoundary(prevCh, nextCh) && (!isWhitespace(prevCh) || isEol(nextCh))`
  - `W` / `E` / `B`: same with `isLongWordBoundary`.
- **Move vs Extend**:
  - **Normal (`Move`)**: replaces `range` directly with `wordMove(text, range, count, target)` (selects the traversed span).
  - **Select (`Extend`)**: `word = wordMove(...)`, returns `range.putCursor(text, word.cursor(text), true)`.

## 3. Character Find (`f`, `t`, `F`, `T`) & Repeat (`Alt+.`)
- Starts from `searchStart = range.cursor(text)`.
- **`f` (`forward, inclusive`)**: `findNthNext(text, ch, searchStart + 1, count)`.
- **`t` (`forward, till`)**: if `text[searchStart + 1] === ch`, increment `count += 1`; then `findNthNext(...) - 1`.
- **`F` (`backward, inclusive`)**: `findNthPrev(text, ch, searchStart, count)`.
- **`T` (`backward, till`)**: if `searchStart > 0 && text[searchStart - 1] === ch`, increment `count += 1`; then `findNthPrev(...) + 1`.
- If no match: return `range` unchanged.
- **Move vs Extend**:
  - **Normal (`Move`)**: `Range.point(range.cursor(text)).putCursor(text, targetPos, true)` — selects from old cursor to target inclusive!
  - **Select (`Extend`)**: `range.putCursor(text, targetPos, true)`.
- Saved as `lastFind` so `Alt+.` repeats the last `f`/`t`/`F`/`T`.

## 4. Line & Paragraph Motions
- **`gh`**: `pos = lineStart(cursorLine)`; `putCursor(pos, extend)`.
- **`gl`**: `lineEnd = lineEndWithoutNewline(cursorLine)`; `pos = Math.max(lineStart, lineEnd - 1)` (last non-newline char, or `lineStart` if empty); `putCursor(pos, extend)`.
- **`gs`**: first non-whitespace char on `cursorLine`; if line is empty/whitespace-only, return `range` **unchanged**.
- **`gg`**: if explicit count `n`, goto line `n - 1`, else line `0`; `putCursor(lineStart, extend)`.
- **`ge`**: goto `lineCount - 1`; `putCursor(lineStart, extend)`.
- **`[p` / `]p`**: move across contiguous non-empty lines (`line !== ''`), selecting from cursor to paragraph boundary in Normal mode or extending in Select mode.
