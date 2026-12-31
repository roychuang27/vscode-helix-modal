'use strict';

/**
 * Spec-faithful Helix 25.07.1 modal editing engine.
 * Implements docs/01..04 directly against HelixSelection/HelixRange.
 */

const {
  HelixRange,
  HelixSelection,
  lineInfoAt,
  getLines,
  rangeLineRange,
  toVscodeSelections,
  fromVscodeSelections,
  clamp,
} = require('./selection');
const motions = require('./motions');
const textobjects = require('./textobjects');
const { HINT_MENUS, buildRegisterHintMenu } = require('./keymaps');

class HelixEngine {
  /**
   * @param {object} api - VS Code API (or mock)
   * @param {object} callbacks
   * @param {() => void} [callbacks.onStateChange]
   * @param {(menu: { title: string, items: Array<{ key: string, desc: string }> } | null) => void} [callbacks.onHintChange]
   * @param {(applying: boolean) => void} [callbacks.onApplyingChange]
   */
  constructor(api, callbacks = {}) {
    this.api = api;
    this.onStateChange = callbacks.onStateChange || (() => {});
    this.onHintChange = callbacks.onHintChange || (() => {});
    this.onApplyingChange = callbacks.onApplyingChange || (() => {});

    this.mode = 'normal';
    this.countStr = '';
    this.pending = null;
    /** @type {Map<string, string[]>} */
    this.registers = new Map();
    this.activeRegister = '"';
    this.lastSearch = '';
    this.lastFind = null;
    this.statusMsg = '';

    /** Authoritative HelixSelection per document URI. */
    /** @type {Map<string, HelixSelection>} */
    this.docSelections = new Map();
  }

  get count() {
    const n = parseInt(this.countStr, 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  get hasExplicitCount() {
    return this.countStr.length > 0;
  }

  get pendingLabel() {
    if (!this.pending) return this.countStr;
    if (this.pending.kind === 'menu') return `${this.countStr}${this.pending.key}`;
    if (this.pending.kind === 'char') return `${this.countStr}${this.pending.op}${this.pending.extra || ''}`;
    return this.countStr;
  }

  _docKey(editor) {
    return editor.document.uri ? editor.document.uri.toString() : '__default__';
  }

  getSelection(editor) {
    const key = this._docKey(editor);
    const text = editor.document.getText();
    const existing = this.docSelections.get(key);
    if (existing) {
      return this.mode === 'insert' ? existing : existing.ensureInvariants(text);
    }
    const synced = fromVscodeSelections(editor.document, editor.selections, this.mode);
    this.docSelections.set(key, synced);
    return synced;
  }

  syncFromVscode(editor) {
    if (!editor) return;
    const key = this._docKey(editor);
    const synced = fromVscodeSelections(editor.document, editor.selections, this.mode);
    this.docSelections.set(key, synced);
  }

  applySelection(editor, helixSel) {
    const text = editor.document.getText();
    const normalized = this.mode === 'insert' ? helixSel : helixSel.ensureInvariants(text);
    this.docSelections.set(this._docKey(editor), normalized);
    this.onApplyingChange(true);
    try {
      editor.selections = toVscodeSelections(this.api, editor.document, normalized, this.mode);
      if (editor.revealRange && editor.selections[0]) {
        const pos = editor.selections[0].active;
        editor.revealRange(
          new this.api.Range(pos, pos),
          this.api.TextEditorRevealType ? this.api.TextEditorRevealType.InCenterIfOutsideViewport : 2
        );
      }
    } finally {
      this.onApplyingChange(false);
    }
  }

  setMode(mode, editor = null) {
    this.mode = mode;
    if (mode === 'insert') {
      this.clearPending();
    } else if (editor) {
      // Leaving Insert mode: re-sync exact caret from VS Code and enforce 1-char Normal invariant.
      const sel = fromVscodeSelections(editor.document, editor.selections, mode);
      this.applySelection(editor, sel);
    }
    this.onStateChange();
  }

  clearPending() {
    this.countStr = '';
    this.pending = null;
    this.onHintChange(null);
  }

  setPendingMenu(menuKey) {
    this.pending = { kind: 'menu', key: menuKey };
    this.onHintChange(HINT_MENUS[menuKey] || null);
    this.onStateChange();
  }

  setPendingChar(op, extra = '', hintMenu = null) {
    this.pending = { kind: 'char', op, extra };
    this.onHintChange(hintMenu);
    this.onStateChange();
  }

  /**
   * Handle a single key event in Normal or Select mode.
   */
  async handleKey(editor, ev) {
    if (!editor || this.mode === 'insert') return;

    const key = ev.key;
    const ctrl = Boolean(ev.ctrl);
    const alt = Boolean(ev.alt);
    this.statusMsg = '';

    // Escape cancels pending state or exits Select mode.
    if (key === 'Escape') {
      if (this.pending || this.countStr) {
        this.clearPending();
        this.onStateChange();
        return;
      }
      if (this.mode === 'select') {
        this.mode = 'normal';
        this.applySelection(editor, this.getSelection(editor));
      }
      this.onStateChange();
      return;
    }

    // 1. Pending single-char argument (f/t/F/T/r/ms/md/mr1/mr2/reg)
    if (this.pending && this.pending.kind === 'char') {
      const p = this.pending;
      if (key.length !== 1 && key !== 'Space' && key !== 'Enter' && key !== 'Tab') {
        this.clearPending();
        this.onStateChange();
        return;
      }
      const ch = key === 'Space' ? ' ' : key === 'Enter' ? '\n' : key === 'Tab' ? '\t' : key;
      await this._finishCharOp(editor, p, ch);
      return;
    }

    // 2. Pending sub-menu (g, m, mi, ma, Space, Space w, [, ], z)
    if (this.pending && this.pending.kind === 'menu') {
      await this._handleMenuKey(editor, this.pending.key, key);
      return;
    }

    // 3. Numeric count prefix
    if (!ctrl && !alt && /^[0-9]$/.test(key) && (key !== '0' || this.countStr.length > 0)) {
      this.countStr += key;
      this.onStateChange();
      return;
    }

    const count = this.count;
    const extend = this.mode === 'select';
    const text = editor.document.getText();
    const sel = this.getSelection(editor);

    // 4. Ctrl bindings
    if (ctrl && !alt) {
      this.countStr = '';
      await this._handleCtrlKey(editor, key, count, extend);
      this.onStateChange();
      return;
    }

    // 5. Alt bindings
    if (alt && !ctrl) {
      this.countStr = '';
      await this._handleAltKey(editor, key, count, extend);
      this.onStateChange();
      return;
    }

    // 6. Prefix menus (open Helix keybind hint dialog)
    if (key === 'g' || key === 'm' || key === 'Space' || key === '[' || key === ']' || key === 'z') {
      this.setPendingMenu(key);
      return;
    }

    // 7. Single-char argument starters
    if (key === 'f' || key === 't' || key === 'F' || key === 'T' || key === 'r') {
      // Helix does NOT show autoinfo for f/t/F/T/r — only status-bar pending keys.
      this.setPendingChar(key, '', null);
      return;
    }
    if (key === '"') {
      this.setPendingChar('reg', '', buildRegisterHintMenu(this.registers));
      return;
    }

    // 8. Normal / Select single-key commands
    this.countStr = '';

    switch (key) {
      // Modes
      case 'v':
        this.mode = this.mode === 'select' ? 'normal' : 'select';
        this.applySelection(editor, sel);
        break;
      case 'i':
        this._enterInsertBefore(editor, sel);
        break;
      case 'a':
        this._enterInsertAfter(editor, sel);
        break;
      case 'I':
        this._enterInsertLineStart(editor, sel);
        break;
      case 'A':
        this._enterInsertLineEnd(editor, sel);
        break;
      case 'o':
        await this._openLine(editor, sel, true, count);
        break;
      case 'O':
        await this._openLine(editor, sel, false, count);
        break;

      // Basic motions
      case 'h':
      case 'Left':
        this.applySelection(editor, sel.transform((r) => motions.moveHorizontally(text, r, 'backward', count, extend)));
        break;
      case 'l':
      case 'Right':
        this.applySelection(editor, sel.transform((r) => motions.moveHorizontally(text, r, 'forward', count, extend)));
        break;
      case 'j':
      case 'Down':
        this.applySelection(editor, sel.transform((r) => motions.moveVertically(text, r, 'forward', count, extend)));
        break;
      case 'k':
      case 'Up':
        this.applySelection(editor, sel.transform((r) => motions.moveVertically(text, r, 'backward', count, extend)));
        break;

      // Word motions (exact Helix word_move)
      case 'w':
        this.applySelection(editor, sel.transform((r) => motions.moveWord(text, r, count, 'NextWordStart', extend)));
        break;
      case 'W':
        this.applySelection(editor, sel.transform((r) => motions.moveWord(text, r, count, 'NextLongWordStart', extend)));
        break;
      case 'e':
        this.applySelection(editor, sel.transform((r) => motions.moveWord(text, r, count, 'NextWordEnd', extend)));
        break;
      case 'E':
        this.applySelection(editor, sel.transform((r) => motions.moveWord(text, r, count, 'NextLongWordEnd', extend)));
        break;
      case 'b':
        this.applySelection(editor, sel.transform((r) => motions.moveWord(text, r, count, 'PrevWordStart', extend)));
        break;
      case 'B':
        this.applySelection(editor, sel.transform((r) => motions.moveWord(text, r, count, 'PrevLongWordStart', extend)));
        break;

      // Line & file selection
      case 'x':
        this.applySelection(editor, this._extendLineBelow(text, sel, count));
        break;
      case 'X':
        this.applySelection(editor, this._extendToLineBounds(text, sel));
        break;
      case '%':
        this.applySelection(editor, HelixSelection.single(0, text.length));
        break;

      // Selection manipulation
      case ';':
        this.applySelection(editor, sel.transform((r) => HelixRange.point(r.cursor(text))));
        break;
      case ',':
        this.applySelection(editor, new HelixSelection([sel.primary()], 0));
        break;
      case ')': {
        const len = sel.ranges.length;
        this.applySelection(editor, new HelixSelection(sel.ranges, (sel.primaryIndex + count) % len));
        break;
      }
      case '(': {
        const len = sel.ranges.length;
        const nextIdx = (sel.primaryIndex + (len - (count % len))) % len;
        this.applySelection(editor, new HelixSelection(sel.ranges, nextIdx));
        break;
      }
      case 'C':
        this.applySelection(editor, this._copySelectionLine(text, sel, 1, count));
        break;
      case '_':
        this.applySelection(editor, this._trimSelections(text, sel));
        break;
      case 's':
        await this._selectRegexInSelections(editor, sel);
        break;
      case 'S':
        await this._splitSelectionsOnRegex(editor, sel);
        break;

      // Editing operators
      case 'd':
        await this._deleteSelections(editor, sel, true, false);
        break;
      case 'c':
        await this._deleteSelections(editor, sel, true, true);
        break;
      case 'y':
        await this._yankSelections(editor, sel);
        break;
      case 'p':
        await this._paste(editor, sel, true, false, count);
        break;
      case 'P':
        await this._paste(editor, sel, false, false, count);
        break;
      case 'R':
        await this._paste(editor, sel, false, true, count);
        break;
      case 'J':
        await this._joinLines(editor, sel);
        break;
      case '~':
        await this._transformSelections(editor, sel, (t) =>
          t.replace(/[A-Za-z]/g, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))
        );
        break;
      case '`':
        await this._transformSelections(editor, sel, (t) => t.toLowerCase());
        break;
      case '>':
        await this.api.commands.executeCommand('editor.action.indentLines');
        this.syncFromVscode(editor);
        break;
      case '<':
        await this.api.commands.executeCommand('editor.action.outdentLines');
        this.syncFromVscode(editor);
        break;
      case 'u':
        await this.api.commands.executeCommand('undo');
        this.syncFromVscode(editor);
        break;
      case 'U':
        await this.api.commands.executeCommand('redo');
        this.syncFromVscode(editor);
        break;

      // Search & command line
      case '/':
        await this._promptSearch(editor, false);
        break;
      case '?':
        await this._promptSearch(editor, true);
        break;
      case 'n':
        this._jumpSearch(editor, false, extend);
        break;
      case 'N':
        this._jumpSearch(editor, true, extend);
        break;
      case '*': {
        const primary = sel.primary();
        const frag = text.slice(primary.from(), primary.to());
        if (frag) {
          this.lastSearch = frag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          this.statusMsg = `/${this.lastSearch}`;
        }
        break;
      }
      case ':':
        await this._promptCommandLine(editor);
        break;

      default:
        break;
    }

    this.onStateChange();
  }

  async _handleCtrlKey(editor, key, count, extend) {
    const text = editor.document.getText();
    const sel = this.getSelection(editor);
    switch (key) {
      case 'c':
        await this.api.commands.executeCommand('editor.action.commentLine');
        this.syncFromVscode(editor);
        break;
      case 'd':
        this.applySelection(editor, sel.transform((r) => motions.moveVertically(text, r, 'forward', 15 * count, extend)));
        break;
      case 'u':
        this.applySelection(editor, sel.transform((r) => motions.moveVertically(text, r, 'backward', 15 * count, extend)));
        break;
      case 'f':
        this.applySelection(editor, sel.transform((r) => motions.moveVertically(text, r, 'forward', 30 * count, extend)));
        break;
      case 'b':
        this.applySelection(editor, sel.transform((r) => motions.moveVertically(text, r, 'backward', 30 * count, extend)));
        break;
      case 'a':
        await this._bumpNumber(editor, sel, 1, count);
        break;
      case 'x':
        await this._bumpNumber(editor, sel, -1, count);
        break;
      case 'w':
        this.setPendingMenu('Space w');
        break;
      case 'o':
        await this.api.commands.executeCommand('workbench.action.navigateBack');
        break;
      case 'i':
        await this.api.commands.executeCommand('workbench.action.navigateForward');
        break;
      default:
        break;
    }
  }

  async _handleAltKey(editor, key, count, extend) {
    const text = editor.document.getText();
    const sel = this.getSelection(editor);
    switch (key) {
      case 'd':
        await this._deleteSelections(editor, sel, false, false);
        break;
      case 'c':
        await this._deleteSelections(editor, sel, false, true);
        break;
      case 'C':
        this.applySelection(editor, this._copySelectionLine(text, sel, -1, count));
        break;
      case ';':
        this.applySelection(editor, sel.transform((r) => r.flip()));
        break;
      case ':':
        this.applySelection(editor, sel.transform((r) => r.withDirection('forward')));
        break;
      case ',':
        if (sel.ranges.length > 1) {
          const next = sel.ranges.filter((_, i) => i !== sel.primaryIndex);
          this.applySelection(editor, new HelixSelection(next, Math.min(sel.primaryIndex, next.length - 1)));
        } else {
          this.statusMsg = 'no selections remaining';
        }
        break;
      case 'x':
        this.applySelection(editor, this._shrinkToLineBounds(text, sel));
        break;
      case ')':
        await this._rotateSelectionContents(editor, sel, true);
        break;
      case '(':
        await this._rotateSelectionContents(editor, sel, false);
        break;
      case '`':
        await this._transformSelections(editor, sel, (t) => t.toUpperCase());
        break;
      case 's': {
        const lines = getLines(text);
        const next = [];
        for (const r of sel.ranges) {
          const [startL, endL] = rangeLineRange(text, r);
          for (let l = startL; l <= endL; l++) {
            const s = l === startL ? r.from() : lines[l].start;
            const e = l === endL ? r.to() : lines[l].end;
            if (e > s) next.push(new HelixRange(s, e));
          }
        }
        if (next.length > 0) this.applySelection(editor, new HelixSelection(next, 0));
        break;
      }
      case '.':
        if (this.lastFind) {
          const { op, ch } = this.lastFind;
          const forward = op === 'f' || op === 't';
          const inclusive = op === 'f' || op === 'F';
          this.applySelection(
            editor,
            sel.transform((r) => motions.findChar(text, r, ch, forward, inclusive, count, extend))
          );
        }
        break;
      default:
        break;
    }
  }

  async _handleMenuKey(editor, menuKey, key) {
    const text = editor.document.getText();
    const sel = this.getSelection(editor);
    const count = this.count;
    const hasCount = this.hasExplicitCount;
    const extend = this.mode === 'select';

    // Nested menus: m -> i/a, Space -> w
    if (menuKey === 'm' && (key === 'i' || key === 'a')) {
      this.setPendingMenu(`m${key}`);
      return;
    }
    if (menuKey === 'Space' && key === 'w') {
      this.setPendingMenu('Space w');
      return;
    }

    // Surround char prompts WITH Helix autoinfo hints!
    if (menuKey === 'm' && (key === 's' || key === 'd' || key === 'r')) {
      const op = key === 'r' ? 'mr1' : `m${key}`;
      this.setPendingChar(op, '', HINT_MENUS[op]);
      return;
    }

    this.clearPending();

    if (menuKey === 'g') {
      switch (key) {
        case 'g':
          this.applySelection(
            editor,
            sel.transform((r) => motions.gotoFileLine(text, r, hasCount ? count - 1 : 0, extend))
          );
          break;
        case 'e':
          this.applySelection(
            editor,
            sel.transform((r) => motions.gotoFileLine(text, r, getLines(text).length - 1, extend))
          );
          break;
        case 'h':
          this.applySelection(editor, sel.transform((r) => motions.gotoLineStart(text, r, extend)));
          break;
        case 'l':
          this.applySelection(editor, sel.transform((r) => motions.gotoLineEnd(text, r, extend)));
          break;
        case 's':
          this.applySelection(editor, sel.transform((r) => motions.gotoFirstNonWhitespace(text, r, extend)));
          break;
        case 't':
          await this.api.commands.executeCommand('cursorMove', { to: 'viewPortTop', select: extend });
          this.syncFromVscode(editor);
          break;
        case 'c':
          await this.api.commands.executeCommand('cursorMove', { to: 'viewPortCenter', select: extend });
          this.syncFromVscode(editor);
          break;
        case 'b':
          await this.api.commands.executeCommand('cursorMove', { to: 'viewPortBottom', select: extend });
          this.syncFromVscode(editor);
          break;
        case 'd':
          await this.api.commands.executeCommand('editor.action.revealDefinition');
          break;
        case 'y':
          await this.api.commands.executeCommand('editor.action.goToTypeDefinition');
          break;
        case 'r':
          await this.api.commands.executeCommand('editor.action.goToReferences');
          break;
        case 'i':
          await this.api.commands.executeCommand('editor.action.goToImplementation');
          break;
        case 'n':
          await this.api.commands.executeCommand('workbench.action.nextEditor');
          break;
        case 'p':
          await this.api.commands.executeCommand('workbench.action.previousEditor');
          break;
        case 'a':
          await this.api.commands.executeCommand('workbench.action.openPreviousRecentlyUsedEditorInGroup');
          break;
        case '.':
          await this.api.commands.executeCommand('workbench.action.navigateToLastEditLocation');
          break;
      }
    } else if (menuKey === 'm' && key === 'm') {
      this.applySelection(
        editor,
        sel.transform((r) => {
          const matchPos = textobjects.findMatchingBracket(text, r.cursor(text));
          return matchPos === -1 ? r : r.putCursor(text, matchPos, extend);
        })
      );
    } else if (menuKey === 'mi' || menuKey === 'ma') {
      const around = menuKey === 'ma';
      this.applySelection(
        editor,
        sel.transform((r) => textobjects.selectTextObject(text, r, key, around, count))
      );
    } else if (menuKey === 'Space') {
      const cmdMap = {
        f: 'workbench.action.quickOpen',
        b: 'workbench.action.showAllEditors',
        k: 'editor.action.showHover',
        r: 'editor.action.rename',
        a: 'editor.action.quickFix',
        '/': 'workbench.action.findInFiles',
        s: 'workbench.action.gotoSymbol',
        S: 'workbench.action.showAllSymbols',
        d: 'workbench.actions.view.problems',
        '?': 'workbench.action.showCommands',
      };
      if (cmdMap[key]) {
        await this.api.commands.executeCommand(cmdMap[key]);
      } else if (key === 'y') {
        this.activeRegister = '+';
        await this._yankSelections(editor, sel);
      } else if (key === 'p') {
        this.activeRegister = '+';
        await this._paste(editor, sel, true, false, count);
      } else if (key === 'P') {
        this.activeRegister = '+';
        await this._paste(editor, sel, false, false, count);
      } else if (key === 'R') {
        this.activeRegister = '+';
        await this._paste(editor, sel, false, true, count);
      }
    } else if (menuKey === 'Space w') {
      const winMap = {
        v: 'workbench.action.splitEditorRight',
        s: 'workbench.action.splitEditorDown',
        q: 'workbench.action.closeActiveEditor',
        o: 'workbench.action.closeOtherEditors',
        h: 'workbench.action.focusLeftGroup',
        j: 'workbench.action.focusBelowGroup',
        k: 'workbench.action.focusAboveGroup',
        l: 'workbench.action.focusRightGroup',
        w: 'workbench.action.focusNextGroup',
      };
      if (winMap[key]) await this.api.commands.executeCommand(winMap[key]);
    } else if (menuKey === '[' || menuKey === ']') {
      const forward = menuKey === ']';
      if (key === 'd') {
        await this.api.commands.executeCommand(
          forward ? 'editor.action.marker.next' : 'editor.action.marker.prev'
        );
      } else if (key === 'g') {
        await this.api.commands.executeCommand(
          forward ? 'workbench.action.editor.nextChange' : 'workbench.action.editor.previousChange'
        );
      } else if (key === 'p') {
        this.applySelection(editor, sel.transform((r) => motions.moveParagraph(text, r, forward, count, extend)));
      } else if (key === 'Space') {
        await this._insertBlankLine(editor, sel, forward, count);
      }
    } else if (menuKey === 'z') {
      const line = lineInfoAt(text, sel.primary().cursor(text)).line;
      if (key === 'z' || key === 'c') {
        await this.api.commands.executeCommand('revealLine', { lineNumber: line, at: 'center' });
      } else if (key === 't') {
        await this.api.commands.executeCommand('revealLine', { lineNumber: line, at: 'top' });
      } else if (key === 'b') {
        await this.api.commands.executeCommand('revealLine', { lineNumber: line, at: 'bottom' });
      } else if (key === 'j') {
        await this.api.commands.executeCommand('editorScroll', { to: 'down', by: 'line', value: count });
      } else if (key === 'k') {
        await this.api.commands.executeCommand('editorScroll', { to: 'up', by: 'line', value: count });
      }
    }

    this.onStateChange();
  }

  async _finishCharOp(editor, p, ch) {
    const doc = editor.document;
    const text = doc.getText();
    const sel = this.getSelection(editor);
    const count = this.count;
    const extend = this.mode === 'select';

    if (p.op === 'mr1') {
      this.setPendingChar('mr2', ch, HINT_MENUS.mr2);
      return;
    }

    this.clearPending();

    if (p.op === 'reg') {
      this.activeRegister = ch;
      this.statusMsg = `"${ch}`;
    } else if (p.op === 'f' || p.op === 't' || p.op === 'F' || p.op === 'T') {
      const forward = p.op === 'f' || p.op === 't';
      const inclusive = p.op === 'f' || p.op === 'F';
      this.lastFind = { op: p.op, ch };
      this.applySelection(
        editor,
        sel.transform((r) => motions.findChar(text, r, ch, forward, inclusive, count, extend))
      );
    } else if (p.op === 'r') {
      await editor.edit((eb) => {
        for (const r of sel.ranges) {
          if (r.isEmpty()) continue;
          const vsRange = new this.api.Range(doc.positionAt(r.from()), doc.positionAt(r.to()));
          const cur = text.slice(r.from(), r.to());
          eb.replace(vsRange, cur.replace(/[^\r\n]/g, ch));
        }
      });
      this.mode = 'normal';
      this.applySelection(editor, sel);
    } else if (p.op === 'ms') {
      const [open, close] = textobjects.getPair(ch);
      await editor.edit((eb) => {
        for (const r of sel.ranges) {
          const vsRange = new this.api.Range(doc.positionAt(r.from()), doc.positionAt(r.to()));
          eb.replace(vsRange, `${open}${text.slice(r.from(), r.to())}${close}`);
        }
      });
      // Exact Helix: expand each range to include added surround chars!
      let offs = 0;
      const surroundLen = open.length + close.length;
      const nextRanges = sel.ranges.map((r) => {
        const out = new HelixRange(offs + r.from(), offs + r.to() + surroundLen).withDirection(r.direction());
        offs += surroundLen;
        return out;
      });
      this.mode = 'normal';
      this.applySelection(editor, new HelixSelection(nextRanges, sel.primaryIndex));
    } else if (p.op === 'md') {
      const pairs = this._collectSurroundPositions(text, sel, ch, count);
      if (pairs.length > 0) {
        const sortedPositions = pairs.flat().sort((a, b) => a - b);
        await editor.edit((eb) => {
          for (const pos of sortedPositions) {
            eb.delete(new this.api.Range(doc.positionAt(pos), doc.positionAt(pos + 1)));
          }
        });
        const nextRanges = sel.ranges.map((r) => {
          const shiftA = sortedPositions.filter((p) => p < r.anchor).length;
          const shiftH = sortedPositions.filter((p) => p < r.head).length;
          return new HelixRange(r.anchor - shiftA, r.head - shiftH);
        });
        this.mode = 'normal';
        this.applySelection(editor, new HelixSelection(nextRanges, sel.primaryIndex));
      }
    } else if (p.op === 'mr2') {
      const pairs = this._collectSurroundPositions(text, sel, p.extra, count);
      if (pairs.length > 0) {
        const [newOpen, newClose] = textobjects.getPair(ch);
        const edits = [];
        for (const [openPos, closePos] of pairs) {
          edits.push([openPos, newOpen], [closePos, newClose]);
        }
        edits.sort((a, b) => a[0] - b[0]);
        await editor.edit((eb) => {
          for (const [pos, repl] of edits) {
            eb.replace(new this.api.Range(doc.positionAt(pos), doc.positionAt(pos + 1)), repl);
          }
        });
        this.mode = 'normal';
        this.applySelection(editor, sel);
      }
    }

    this.onStateChange();
  }

  _collectSurroundPositions(text, sel, ch, count) {
    const seen = new Set();
    const out = [];
    for (const r of sel.ranges) {
      const pair =
        ch === 'm'
          ? textobjects.findNthClosestPairsPos(text, r, count)
          : textobjects.findNthPairsPos(text, ch, r, count);
      if (!pair) continue;
      const minP = Math.min(pair[0], pair[1]);
      const maxP = Math.max(pair[0], pair[1]);
      if (seen.has(minP) || seen.has(maxP)) continue;
      seen.add(minP);
      seen.add(maxP);
      out.push([minP, maxP]);
    }
    return out;
  }

  // --- Insert entry ---

  _enterInsertBefore(editor, sel) {
    this.mode = 'insert';
    this.applySelection(editor, sel.transform((r) => HelixRange.point(r.from())));
  }

  _enterInsertAfter(editor, sel) {
    this.mode = 'insert';
    this.applySelection(editor, sel.transform((r) => HelixRange.point(r.to())));
  }

  _enterInsertLineStart(editor, sel) {
    const text = editor.document.getText();
    this.mode = 'insert';
    this.applySelection(
      editor,
      sel.transform((r) => {
        const info = lineInfoAt(text, r.cursor(text));
        let pos = info.lineStart;
        while (pos < info.lineEnd && /\s/.test(text[pos])) pos++;
        return HelixRange.point(pos);
      })
    );
  }

  _enterInsertLineEnd(editor, sel) {
    const text = editor.document.getText();
    this.mode = 'insert';
    this.applySelection(
      editor,
      sel.transform((r) => {
        const info = lineInfoAt(text, r.cursor(text));
        return HelixRange.point(info.lineEnd);
      })
    );
  }

  async _openLine(editor, sel, below, count) {
    const doc = editor.document;
    const text = doc.getText();
    const lines = getLines(text);

    // Exact Helix: curr_line_num from range.to()-1 (below) or range.from() (above).
    const targets = sel.ranges.map((r) => {
      const off = below ? Math.max(0, r.to() > r.from() ? r.to() - 1 : r.to()) : r.from();
      const lineIdx = lineInfoAt(text, off).line;
      const lineText = text.slice(lines[lineIdx].start, lines[lineIdx].end);
      const indent = (lineText.match(/^\s*/) || [''])[0];
      return { lineIdx, indent };
    });

    // Deduplicate lines in ascending order
    const seen = new Set();
    const unique = [];
    for (const t of targets) {
      if (!seen.has(t.lineIdx)) {
        seen.add(t.lineIdx);
        unique.push(t);
      }
    }
    unique.sort((a, b) => a.lineIdx - b.lineIdx);

    await editor.edit((eb) => {
      for (const { lineIdx, indent } of unique) {
        const lineObj = lines[lineIdx];
        if (below) {
          const insertPos = doc.positionAt(lineObj.end);
          eb.insert(insertPos, `\n${indent}`.repeat(count));
        } else {
          const insertPos = doc.positionAt(lineObj.start);
          eb.insert(insertPos, `${indent}\n`.repeat(count));
        }
      }
    });

    const newText = doc.getText();
    const newLines = getLines(newText);
    const nextRanges = [];
    let addedLines = 0;
    for (const { lineIdx, indent } of unique) {
      for (let c = 0; c < count; c++) {
        const targetLine = below ? lineIdx + 1 + addedLines + c : lineIdx + addedLines + c;
        const pos = newLines[targetLine].start + indent.length;
        nextRanges.push(HelixRange.point(pos));
      }
      addedLines += count;
    }

    this.mode = 'insert';
    this.applySelection(editor, new HelixSelection(nextRanges, Math.min(sel.primaryIndex, nextRanges.length - 1)));
  }

  async _insertBlankLine(editor, sel, below, count) {
    const doc = editor.document;
    const text = doc.getText();
    const lines = getLines(text);
    const [startL, endL] = rangeLineRange(text, sel.primary());
    const targetL = below ? endL : startL;
    const nl = '\n'.repeat(count);
    await editor.edit((eb) => {
      if (below) {
        eb.insert(doc.positionAt(lines[targetL].end), nl);
      } else {
        eb.insert(doc.positionAt(lines[targetL].start), nl);
      }
    });
    if (!below) {
      this.applySelection(editor, sel.transform((r) => new HelixRange(r.anchor + count, r.head + count)));
    }
  }

  // --- Line & multi-selection commands ---

  _extendLineBelow(text, sel, count) {
    const lines = getLines(text);
    const maxLine = lines.length - 1;
    return sel.transform((r) => {
      const [startLine, endLine] = rangeLineRange(text, r);
      const start = lines[startLine].start;
      const end = lines[endLine].nextStart;
      if (r.from() === start && r.to() === end) {
        const targetEnd = Math.min(maxLine, endLine + count);
        return new HelixRange(start, lines[targetEnd].nextStart);
      }
      const targetEnd = Math.min(maxLine, endLine + count - 1);
      return new HelixRange(start, lines[targetEnd].nextStart);
    });
  }

  _extendToLineBounds(text, sel) {
    const lines = getLines(text);
    return sel.transform((r) => {
      const [startLine, endLine] = rangeLineRange(text, r);
      return new HelixRange(lines[startLine].start, lines[endLine].nextStart).withDirection(r.direction());
    });
  }

  _shrinkToLineBounds(text, sel) {
    const lines = getLines(text);
    return sel.transform((r) => {
      const [startLine, endLine] = rangeLineRange(text, r);
      if (startLine === endLine) return r;
      let start = r.from();
      let end = r.to();
      if (start !== lines[startLine].start) {
        start = lines[Math.min(lines.length - 1, startLine + 1)].start;
      }
      if (end !== lines[endLine].nextStart) {
        end = lines[endLine].start;
      }
      if (end < start) return r;
      return new HelixRange(start, end).withDirection(r.direction());
    });
  }

  _copySelectionLine(text, sel, dy, count) {
    const lines = getLines(text);
    const nextRanges = [...sel.ranges];
    let primaryIndex = sel.primaryIndex;

    sel.ranges.forEach((r, origIdx) => {
      const aInfo = lineInfoAt(text, r.anchor);
      const hInfo = lineInfoAt(text, r.cursor(text));
      const height = Math.abs(hInfo.line - aInfo.line) + 1;

      let added = 0;
      for (let step = 1; added < count; step++) {
        const delta = dy * step * height;
        const newALine = aInfo.line + delta;
        const newHLine = hInfo.line + delta;
        if (newALine < 0 || newHLine < 0 || newALine >= lines.length || newHLine >= lines.length) {
          break;
        }
        const aLineLen = lines[newALine].end - lines[newALine].start;
        const hLineLen = lines[newHLine].end - lines[newHLine].start;
        // Exact Helix: skip lines that are too short to fit both anchor and head columns!
        if (aInfo.col > aLineLen || hInfo.col > hLineLen) {
          continue;
        }
        const newA = lines[newALine].start + aInfo.col;
        const newH = lines[newHLine].start + hInfo.col;
        const copied = HelixRange.point(newA).putCursor(text, newH, true);
        nextRanges.push(copied);
        if (origIdx === sel.primaryIndex) {
          primaryIndex = nextRanges.length - 1;
        }
        added++;
      }
    });

    return new HelixSelection(nextRanges, primaryIndex);
  }

  _trimSelections(text, sel) {
    const kept = [];
    for (const r of sel.ranges) {
      let s = r.from();
      let e = r.to();
      while (s < e && /\s/.test(text[s])) s++;
      while (e > s && /\s/.test(text[e - 1])) e--;
      if (e > s) {
        kept.push(new HelixRange(s, e).withDirection(r.direction()));
      }
    }
    if (kept.length === 0) {
      return new HelixSelection([HelixRange.point(sel.primary().cursor(text))], 0);
    }
    const primary = sel.primary();
    const idx = kept.findIndex((r) => r.overlaps(primary));
    return new HelixSelection(kept, idx === -1 ? kept.length - 1 : idx);
  }

  async _rotateSelectionContents(editor, sel, forward) {
    if (sel.ranges.length < 2) return;
    const doc = editor.document;
    const text = doc.getText();
    const frags = sel.ranges.map((r) => text.slice(r.from(), r.to()));
    const rotated = forward
      ? [frags[frags.length - 1], ...frags.slice(0, -1)]
      : [...frags.slice(1), frags[0]];

    await editor.edit((eb) => {
      sel.ranges.forEach((r, i) => {
        eb.replace(new this.api.Range(doc.positionAt(r.from()), doc.positionAt(r.to())), rotated[i]);
      });
    });

    let offs = 0;
    const nextRanges = sel.ranges.map((r, i) => {
      const start = r.from() + offs;
      const end = start + rotated[i].length;
      offs += rotated[i].length - r.len();
      return new HelixRange(start, end).withDirection(r.direction());
    });
    this.applySelection(editor, new HelixSelection(nextRanges, sel.primaryIndex));
  }

  // --- Editing & Registers ---

  _selectionIsLinewise(text, sel) {
    const lines = getLines(text);
    return sel.ranges.every((r) => {
      const [startL, endL] = rangeLineRange(text, r);
      const frag = text.slice(r.from(), r.to());
      return frag.includes('\n') && r.from() === lines[startL].start && r.to() === lines[endL].nextStart;
    });
  }

  async _yankSelections(editor, sel) {
    const text = editor.document.getText();
    const reg = this.activeRegister;
    this.activeRegister = '"';
    if (reg !== '_') {
      const values = sel.ranges.map((r) => text.slice(r.from(), r.to()));
      this.registers.set(reg, values);
      if (reg === '+' && this.api.env && this.api.env.clipboard) {
        await this.api.env.clipboard.writeText(values.join('\n'));
      }
      this.statusMsg = `yanked ${values.length} selection${values.length > 1 ? 's' : ''} to register ${reg}`;
    }
    this.mode = 'normal';
    this.applySelection(editor, sel);
  }

  async _deleteSelections(editor, sel, shouldYank, enterInsert) {
    const doc = editor.document;
    const text = doc.getText();
    const reg = this.activeRegister;
    this.activeRegister = '"';
    const onlyWholeLines = enterInsert && this._selectionIsLinewise(text, sel);

    if (shouldYank && reg !== '_') {
      const values = sel.ranges.map((r) => text.slice(r.from(), r.to()));
      this.registers.set(reg, values);
      if (reg === '+' && this.api.env && this.api.env.clipboard) {
        await this.api.env.clipboard.writeText(values.join('\n'));
      }
    }

    await editor.edit((eb) => {
      for (const r of sel.ranges) {
        if (r.isEmpty()) continue;
        eb.delete(new this.api.Range(doc.positionAt(r.from()), doc.positionAt(r.to())));
      }
    });

    let deletedSoFar = 0;
    const nextRanges = sel.ranges.map((r) => {
      const pos = r.from() - deletedSoFar;
      deletedSoFar += r.len();
      return HelixRange.point(pos);
    });
    const collapsed = new HelixSelection(nextRanges, sel.primaryIndex);

    if (enterInsert) {
      if (onlyWholeLines) {
        this.mode = 'normal';
        this.applySelection(editor, collapsed);
        await this._openLine(editor, this.getSelection(editor), false, 1);
      } else {
        this.mode = 'insert';
        this.applySelection(editor, collapsed);
      }
    } else {
      this.mode = 'normal';
      this.applySelection(editor, collapsed);
    }
  }

  async _paste(editor, sel, after, replace, count) {
    const doc = editor.document;
    const text = doc.getText();
    const reg = this.activeRegister;
    this.activeRegister = '"';

    let values = this.registers.get(reg);
    if (reg === '+' && this.api.env && this.api.env.clipboard) {
      const clip = await this.api.env.clipboard.readText();
      if (clip) values = [clip];
    }
    if (!values || values.length === 0) return;

    const repeated = values.map((v) => v.repeat(count));
    const linewise = !replace && repeated.some((v) => v.endsWith('\n'));
    const lines = getLines(text);

    // Compute exact edits & resulting selection positions!
    const ops = [];
    sel.ranges.forEach((r, idx) => {
      const val = repeated[Math.min(idx, repeated.length - 1)];
      if (replace) {
        if (!r.isEmpty()) {
          ops.push({ start: r.from(), end: r.to(), text: val, dir: r.direction(), replaced: true });
        }
        return;
      }
      if (linewise) {
        const [startL, endL] = rangeLineRange(text, r);
        if (after) {
          const lineObj = lines[endL];
          if (lineObj.hasNewline) {
            ops.push({ start: lineObj.nextStart, end: lineObj.nextStart, text: val, dir: r.direction() });
          } else {
            const ins = `\n${val.endsWith('\n') ? val.slice(0, -1) : val}`;
            ops.push({ start: lineObj.end, end: lineObj.end, text: ins, dir: r.direction() });
          }
        } else {
          ops.push({ start: lines[startL].start, end: lines[startL].start, text: val, dir: r.direction() });
        }
      } else {
        const pos = after ? r.to() : r.from();
        ops.push({ start: pos, end: pos, text: val, dir: r.direction() });
      }
    });

    await editor.edit((eb) => {
      for (const op of ops) {
        if (op.start === op.end) {
          eb.insert(doc.positionAt(op.start), op.text);
        } else {
          eb.replace(new this.api.Range(doc.positionAt(op.start), doc.positionAt(op.end)), op.text);
        }
      }
    });

    // Exact Helix: in Normal mode, paste selects the newly pasted text preserving direction!
    const wasNormal = this.mode === 'normal';
    this.mode = 'normal';
    if (wasNormal && ops.length === sel.ranges.length) {
      let offs = 0;
      const nextRanges = ops.map((op) => {
        const s = op.start + offs;
        const e = s + op.text.length;
        offs += op.text.length - (op.end - op.start);
        return new HelixRange(s, e).withDirection(op.dir);
      });
      this.applySelection(editor, new HelixSelection(nextRanges, sel.primaryIndex));
    } else {
      this.syncFromVscode(editor);
    }
  }

  async _transformSelections(editor, sel, fn) {
    const doc = editor.document;
    const text = doc.getText();
    await editor.edit((eb) => {
      for (const r of sel.ranges) {
        if (r.isEmpty()) continue;
        eb.replace(
          new this.api.Range(doc.positionAt(r.from()), doc.positionAt(r.to())),
          fn(text.slice(r.from(), r.to()))
        );
      }
    });
    this.mode = 'normal';
    this.applySelection(editor, sel);
  }

  async _joinLines(editor, sel) {
    const doc = editor.document;
    const text = doc.getText();
    const lines = getLines(text);
    const seen = new Set();

    await editor.edit((eb) => {
      for (const r of sel.ranges) {
        let [startL, endL] = rangeLineRange(text, r);
        if (startL === endL && endL < lines.length - 1) endL++;
        for (let l = startL; l < endL; l++) {
          if (seen.has(l)) continue;
          seen.add(l);
          const nextLineText = text.slice(lines[l + 1].start, lines[l + 1].end);
          const indentLen = (nextLineText.match(/^[ \t]*/) || [''])[0].length;
          const isBlankNext = nextLineText.trim().length === 0;
          eb.replace(
            new this.api.Range(doc.positionAt(lines[l].end), doc.positionAt(lines[l + 1].start + indentLen)),
            isBlankNext ? '' : ' '
          );
        }
      }
    });
    this.syncFromVscode(editor);
  }

  async _bumpNumber(editor, sel, sign, count) {
    const doc = editor.document;
    const text = doc.getText();
    const useIndex = this.activeRegister === '#';
    this.activeRegister = '"';

    const edits = [];
    let diff = 0;
    const nextRanges = [];

    sel.ranges.forEach((r, idx) => {
      const amount = sign * (useIndex ? count + idx : count);
      const frag = text.slice(r.from(), r.to());
      const m = frag.match(/-?\d+/);
      if (m && m.index !== undefined) {
        const numStart = r.from() + m.index;
        const numEnd = numStart + m[0].length;
        const nextVal = String(parseInt(m[0], 10) + amount);
        edits.push({ start: numStart, end: numEnd, text: nextVal });
        const newFrom = numStart + diff;
        nextRanges.push(new HelixRange(newFrom, newFrom + nextVal.length));
        diff += nextVal.length - m[0].length;
      } else {
        nextRanges.push(new HelixRange(r.from() + diff, r.to() + diff));
      }
    });

    if (edits.length > 0) {
      await editor.edit((eb) => {
        for (const e of edits) {
          eb.replace(new this.api.Range(doc.positionAt(e.start), doc.positionAt(e.end)), e.text);
        }
      });
      this.mode = 'normal';
      this.applySelection(editor, new HelixSelection(nextRanges, sel.primaryIndex));
    }
  }

  async _selectRegexInSelections(editor, sel) {
    const pattern = await this.api.window.showInputBox({
      prompt: 'select:',
      placeHolder: 'regex pattern inside selections',
    });
    if (!pattern) return;
    let re;
    try {
      re = new RegExp(pattern, 'g');
    } catch (e) {
      this.statusMsg = `invalid regex: ${e.message}`;
      return;
    }
    const text = editor.document.getText();
    const matched = [];
    for (const r of sel.ranges) {
      const slice = text.slice(r.from(), r.to());
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(slice)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        matched.push(new HelixRange(r.from() + m.index, r.from() + m.index + m[0].length));
      }
    }
    if (matched.length > 0) {
      this.applySelection(editor, new HelixSelection(matched, 0));
      this.statusMsg = `${matched.length} match${matched.length > 1 ? 'es' : ''}`;
    } else {
      this.statusMsg = 'no matches';
    }
  }

  async _splitSelectionsOnRegex(editor, sel) {
    const pattern = await this.api.window.showInputBox({
      prompt: 'split:',
      placeHolder: 'delimiter regex',
    });
    if (!pattern) return;
    let re;
    try {
      re = new RegExp(pattern, 'g');
    } catch (e) {
      this.statusMsg = `invalid regex: ${e.message}`;
      return;
    }
    const text = editor.document.getText();
    const parts = [];
    for (const r of sel.ranges) {
      const slice = text.slice(r.from(), r.to());
      re.lastIndex = 0;
      let last = 0;
      let m;
      while ((m = re.exec(slice)) !== null) {
        parts.push(new HelixRange(r.from() + last, r.from() + m.index));
        last = m.index + m[0].length;
        if (m[0].length === 0) re.lastIndex++;
      }
      parts.push(new HelixRange(r.from() + last, r.to()));
    }
    if (parts.length > 0) this.applySelection(editor, new HelixSelection(parts, 0));
  }

  async _promptSearch(editor, backward) {
    const pattern = await this.api.window.showInputBox({
      prompt: backward ? 'rsearch:' : 'search:',
      value: this.lastSearch,
      placeHolder: 'regex pattern',
    });
    if (!pattern) return;
    this.lastSearch = pattern;
    this._jumpSearch(editor, backward, this.mode === 'select');
  }

  _jumpSearch(editor, backward, extend) {
    if (!this.lastSearch) return;
    let re;
    try {
      re = new RegExp(this.lastSearch, 'g');
    } catch (_) {
      return;
    }
    const text = editor.document.getText();
    const matches = [];
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      matches.push([m.index, m.index + m[0].length]);
    }
    if (matches.length === 0) {
      this.statusMsg = 'no matches';
      return;
    }
    const sel = this.getSelection(editor);
    const cur = sel.primary().cursor(text);
    const chosen = !backward
      ? matches.find(([s]) => s > cur) || matches[0]
      : [...matches].reverse().find(([s]) => s < cur) || matches[matches.length - 1];

    const next = extend
      ? sel.primary().putCursor(text, chosen[1] - 1, true)
      : new HelixRange(chosen[0], chosen[1]);
    this.applySelection(editor, new HelixSelection([next], 0));
  }

  async _promptCommandLine(editor) {
    const raw = await this.api.window.showInputBox({
      prompt: ':',
      placeHolder: 'w, q, wq, bn, bp, bc, vs, hs, fmt, or line number',
    });
    if (!raw) return;
    const cmd = raw.trim();
    if (/^\d+$/.test(cmd)) {
      const target = Math.max(0, parseInt(cmd, 10) - 1);
      const text = editor.document.getText();
      const sel = this.getSelection(editor);
      this.applySelection(editor, sel.transform((r) => motions.gotoFileLine(text, r, target, false)));
      return;
    }
    const map = {
      w: ['workbench.action.files.save'],
      write: ['workbench.action.files.save'],
      wa: ['workbench.action.files.saveAll'],
      q: ['workbench.action.closeActiveEditor'],
      'q!': ['workbench.action.closeActiveEditor'],
      quit: ['workbench.action.closeActiveEditor'],
      qa: ['workbench.action.closeAllEditors'],
      wq: ['workbench.action.files.save', 'workbench.action.closeActiveEditor'],
      x: ['workbench.action.files.save', 'workbench.action.closeActiveEditor'],
      bn: ['workbench.action.nextEditor'],
      bp: ['workbench.action.previousEditor'],
      bc: ['workbench.action.closeActiveEditor'],
      vs: ['workbench.action.splitEditorRight'],
      vsplit: ['workbench.action.splitEditorRight'],
      hs: ['workbench.action.splitEditorDown'],
      hsplit: ['workbench.action.splitEditorDown'],
      fmt: ['editor.action.formatDocument'],
      format: ['editor.action.formatDocument'],
    };
    const cmds = map[cmd];
    if (cmds) {
      for (const c of cmds) await this.api.commands.executeCommand(c);
    } else {
      this.statusMsg = `unknown command: :${cmd}`;
    }
  }
}

module.exports = { HelixEngine };
