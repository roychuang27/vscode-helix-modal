# Helix Modal (`local.helix-modal`)

Pure-JS native Helix modal editing for VS Code and Antigravity IDE — zero external processes, zero IPC lag, native VS Code undo/IntelliSense/snippets, and Helix's interactive keybind hint dialog.

## Highlights

- **Modes**: `NORMAL` (Block), `SELECT` (BlockOutline, toggle `v`, exit `v` / `Esc`), `INSERT` (Line, exit `Esc` / `Ctrl+[`).
- **Interactive Keybind Hint Dialog**: Pressing `g`, `m`, `mi`, `ma`, `Space`, `Space w`, `[`, `]`, `z`, or `Ctrl+w` opens Helix's keybind hint panel; press the next key directly or click an entry (`Esc` cancels).
- **Selection-First Motions**: `h`/`j`/`k`/`l`, `w`/`b`/`e`/`W`/`B`/`E`, `f`/`t`/`F`/`T` (+ `Alt+.`), `x`/`X`/`%`, `;`/`Alt-;`/`Alt-:`/`,`/`Alt-,`, `C`/`Alt-C`, `s`/`S`/`Alt-s`, counts (`3w`, `10gg`).
- **Operators & Textobjects**: `i`/`a`/`I`/`A`/`o`/`O`, `d`/`Alt-d`/`c`/`Alt-c`/`y`/`p`/`P`/`R`, `r`, `~`/`` ` ``/`Alt-` `, `>`/`<`, `J`, `Ctrl+c` (comment), `Ctrl+a`/`Ctrl+x`, `u`/`U`, `mm`, `mi`/`ma` (`w`, `W`, `p`, `m`, `()`, `[]`, `{}`, `<>`, `""`, `''`, `` `` ``), `ms`/`mr`/`md` surround, `/` / `?` / `n` / `N` / `*`, and `:` commands (`:w`, `:q`, `:wq`, `:bn`, `:bp`, `:vs`, `:hs`, `:fmt`, `:<line>`).
