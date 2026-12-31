# 03 — Modes, Editing, Selections & Registers (Helix 25.07.1)

Derived directly from `helix-term/src/commands.rs` and `helix-term/src/keymap/default.rs`.

## 1. Mode Transitions
- **`v` (`select_mode` / `normal_mode`)**: toggles between `Normal` and `Select`.
- **`Esc`**:
  - In `Insert`: returns to `Normal`.
  - In `Select`: calls `exit_select_mode` (returns to `Normal`, keeping current selections).
  - In `Normal`: cancels any pending count / prefix / hint menu.
- **`i` (`insert_mode`)**: sets `Insert` mode, places zero-width caret at `range.from()`.
- **`a` (`append_mode`)**: sets `Insert` mode, places zero-width caret at `range.to()` (after the inclusive block cursor / selection).
- **`I` (`insert_at_line_start`)**: sets `Insert` mode, places caret at first non-whitespace char of `cursorLine`.
- **`A` (`insert_at_line_end`)**: sets `Insert` mode, places caret at end of `cursorLine` (before `\n`).
- **`o` (`open_below`) / `O` (`open_above`)**:
  - Respects `count`.
  - Computes target line (`endLine` for `o`, `startLine` for `O`) and leading whitespace indentation.
  - Inserts `count` indented newlines below/above and places `count` zero-width carets at the end of indentation on each newly opened line, entering `Insert` mode.

## 2. Line & Multi-Selection Commands
- **`x` (`extend_line_below`)**:
  - For each range, finds `[startLine, endLine]` (where `endLine` excludes trailing `\n` at col 0 if `to > from`).
  - `start = lineStart(startLine)`, `end = nextLineStart(endLine)`.
  - If already full-line (`from === start && to === end`), extends to `nextLineStart(endLine + count)`; else selects `nextLineStart(endLine + count - 1)`. Always forward.
- **`X` (`extend_to_line_bounds`)**: expands each range to `[lineStart(startLine), nextLineStart(endLine)]`, preserving direction.
- **`Alt-x` (`shrink_to_line_bounds`)**: if multi-line, trims partial first/last lines to full-line bounds, preserving direction.
- **`;` (`collapse_selection`)**: collapses each range to 1-char block at `range.cursor(text)`.
- **`Alt-;` (`flip_selections`)**: swaps `anchor` and `head`.
- **`Alt-:` (`ensure_selections_forward`)**: forces `anchor <= head`.
- **`,` (`keep_primary_selection`)**: keeps only `ranges[primaryIndex]`.
- **`Alt-,` (`remove_primary_selection`)**: removes `ranges[primaryIndex]` if `ranges.length > 1`.
- **`)` / `(` (`rotate_selections_{forward,backward}`)**: shifts `primaryIndex` by `±count` modulo `ranges.length`.
- **`Alt-)` / `Alt-(` (`rotate_selection_contents_{forward,backward}`)**: rotates the text contents of selections right/left by 1 (in groups of `count` if explicit count given).
- **`C` / `Alt-C` (`copy_selection_on_{next,prev}_line`)**: copies selections vertically by `height = maxLine - minLine + 1`, **skipping lines that are too short** for the selection columns, until `count` copies are added or BOF/EOF is reached.
- **`_` (`trim_selections`)**: trims leading/trailing whitespace from each range, dropping all-whitespace ranges (falls back to collapse + keep primary if all dropped).
- **`J` / `Alt-J` (`join_selections`)**: joins lines spanned by each selection (or current + next line if single-line) with a single space, stripping leading indentation on joined lines.

## 3. Editing Operators & Registers
- **Registers**: `Map<char, string[]>`, default `'"'`, clipboard `'+'`, blackhole `'_'`. `"` opens register selector with live previews.
- **`y` (`yank`)**: stores each selection's text into active register, exits Select mode.
- **`d` / `Alt-d` (`delete_selection[_noyank]`)**: yanks (unless `Alt-d` or `"_`), deletes `[from, to)` for every range, exits Select mode.
- **`c` / `Alt-c` (`change_selection[_noyank]`)**:
  - Checks `onlyWholeLines` (every range spans a full line including `\n`) BEFORE deleting.
  - Yanks (unless `Alt-c` or `"_`), deletes `[from, to)`.
  - If `onlyWholeLines`: opens an indented line above and enters `Insert` mode; else enters `Insert` mode at the deleted position.
- **`p` (`paste_after`) / `P` (`paste_before`)**:
  - `linewise = values.some(v => v.endsWith('\n'))`.
  - Repeats each value `count` times; if more selections than values, repeats the last value.
  - Insertion point:
    - `(Before, linewise)`: `lineStart(startLine)`
    - `(After, linewise)`: `nextLineStart(endLine)` (inserting a leading `\n` if on last line without trailing `\n`)
    - `(Before, charwise)`: `range.from()`
    - `(After, charwise)`: `range.to()`
  - In `Normal` mode, **updates each selection to cover the pasted text** (preserving direction); exits Select mode.
- **`R` (`replace_with_yanked`)**: replaces each non-empty range with register values (repeated `count` times), exits Select mode.
- **`r<ch>` (`replace`)**: replaces every non-newline char in each range with `ch`, exits Select mode.
- **`~` / `` ` `` / `Alt-` `**: switch case / lowercase / uppercase each range, exits Select mode.
- **`Ctrl-a` / `Ctrl-x` (`increment` / `decrement`)**: increments/decrements integer in each range by `±count` (if `#` register active, scales by selection index `1..N`), selects the updated integer.
- **`u` / `U`**: native VS Code `undo` / `redo`.
- **`Ctrl-c`**: native VS Code `editor.action.commentLine`.
