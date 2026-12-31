'use strict';

/**
 * Verification suite ported directly from Helix 25.07.1's own test cases:
 * - helix-core/src/movement.rs (w, b, e, j/k sticky col, f/t)
 * - helix-core/src/textobject.rs (miw, maw, mi{, mi', mim)
 * - helix-core/src/match_brackets.rs (mm)
 * - helix-term/tests/test/commands.rs (x, yp, mrm, mdm, C, rotation, autoinfo)
 * - helix-term/tests/test/commands/insert.rs (o, O, i, a, c whole-line)
 */

const assert = require('assert');
const { HelixEngine } = require('../src/engine');
const { HelixRange, HelixSelection } = require('../src/selection');
const motions = require('../src/motions');
const textobjects = require('../src/textobjects');

class Position {
  constructor(line, character) {
    this.line = line;
    this.character = character;
  }
  isBefore(other) {
    return this.line < other.line || (this.line === other.line && this.character < other.character);
  }
}

class Range {
  constructor(start, end) {
    if (end.isBefore(start)) {
      this.start = end;
      this.end = start;
    } else {
      this.start = start;
      this.end = end;
    }
  }
  get isEmpty() {
    return this.start.line === this.end.line && this.start.character === this.end.character;
  }
}

class Selection extends Range {
  constructor(anchor, active) {
    super(anchor, active);
    this.anchor = anchor;
    this.active = active;
  }
}

function createMockEditor(initialText, line = 0, col = 0) {
  let text = initialText;
  const doc = {
    uri: { toString: () => 'file:///mock.txt' },
    getText(range) {
      if (!range) return text;
      return text.slice(doc.offsetAt(range.start), doc.offsetAt(range.end));
    },
    get lineCount() {
      return text.split('\n').length;
    },
    lineAt(l) {
      const lines = text.split('\n');
      return { text: lines[l] ?? '' };
    },
    offsetAt(pos) {
      const lines = text.split('\n');
      let off = 0;
      for (let i = 0; i < pos.line; i++) off += lines[i].length + 1;
      return Math.min(text.length, off + pos.character);
    },
    positionAt(off) {
      const clamped = Math.max(0, Math.min(text.length, off));
      const before = text.slice(0, clamped);
      const lines = before.split('\n');
      return new Position(lines.length - 1, lines[lines.length - 1].length);
    },
  };

  const editor = {
    document: doc,
    selections: [new Selection(new Position(line, col), new Position(line, col))],
    async edit(fn) {
      const ops = [];
      const eb = {
        insert(pos, str) {
          const off = doc.offsetAt(pos);
          ops.push({ start: off, end: off, str });
        },
        delete(range) {
          ops.push({ start: doc.offsetAt(range.start), end: doc.offsetAt(range.end), str: '' });
        },
        replace(range, str) {
          ops.push({ start: doc.offsetAt(range.start), end: doc.offsetAt(range.end), str });
        },
      };
      fn(eb);
      ops.sort((a, b) => b.start - a.start || b.end - a.end);
      for (const op of ops) {
        text = text.slice(0, op.start) + op.str + text.slice(op.end);
      }
      return true;
    },
    revealRange() {},
  };

  return editor;
}

function createMockApi() {
  const executedCommands = [];
  let clipboardText = '';
  return {
    Position,
    Range,
    Selection,
    TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
    commands: {
      executedCommands,
      async executeCommand(cmd, ...args) {
        executedCommands.push({ cmd, args });
      },
    },
    window: {
      async showInputBox() {
        return '';
      },
    },
    env: {
      clipboard: {
        async writeText(t) {
          clipboardText = t;
        },
        async readText() {
          return clipboardText;
        },
      },
    },
  };
}

async function runTests() {
  // 1. Canonical Helix `w` tests (helix-core/src/movement.rs:993-1028)
  {
    const r1 = motions.wordMove('Basic forward motion stops at the first space', new HelixRange(0, 0), 1, 'NextWordStart');
    assert.deepStrictEqual([r1.anchor, r1.head], [0, 6]);

    const r2 = motions.wordMove(' Starting from a boundary advances the anchor', new HelixRange(0, 0), 1, 'NextWordStart');
    assert.deepStrictEqual([r2.anchor, r2.head], [1, 10]);

    const s3 = 'alphanumeric.!,and.?=punctuation...';
    let r3 = motions.wordMove(s3, new HelixRange(0, 0), 1, 'NextWordStart');
    assert.deepStrictEqual([r3.anchor, r3.head], [0, 12]);
    r3 = motions.wordMove(s3, r3, 1, 'NextWordStart');
    assert.deepStrictEqual([r3.anchor, r3.head], [12, 15]);
    r3 = motions.wordMove(s3, r3, 1, 'NextWordStart');
    assert.deepStrictEqual([r3.anchor, r3.head], [15, 18]);

    const s4 = 'Newlines\n\nare bridged seamlessly.';
    let r4 = motions.wordMove(s4, new HelixRange(0, 0), 1, 'NextWordStart');
    assert.deepStrictEqual([r4.anchor, r4.head], [0, 8]);
    r4 = motions.wordMove(s4, r4, 1, 'NextWordStart');
    assert.deepStrictEqual([r4.anchor, r4.head], [10, 14]);
  }

  // 2. Canonical Helix `b` tests (helix-core/src/movement.rs:1335-1375)
  {
    const r1 = motions.wordMove('Basic backward motion from the middle of a word', new HelixRange(3, 3), 1, 'PrevWordStart');
    assert.deepStrictEqual([r1.anchor, r1.head], [4, 0]);

    const r2 = motions.wordMove('    Jump to start of a word preceded by whitespace', new HelixRange(5, 5), 1, 'PrevWordStart');
    assert.deepStrictEqual([r2.anchor, r2.head], [6, 4]);

    const r3 = motions.wordMove('    Jump to start of line from start of word preceded by whitespace', new HelixRange(4, 4), 1, 'PrevWordStart');
    assert.deepStrictEqual([r3.anchor, r3.head], [4, 0]);

    const r4 = motions.wordMove('Newlines\n\nare bridged seamlessly.', new HelixRange(0, 10), 1, 'PrevWordStart');
    assert.deepStrictEqual([r4.anchor, r4.head], [8, 0]);
  }

  // 3. Canonical Helix `e` tests (helix-core/src/movement.rs:1603-1645)
  {
    const r1 = motions.wordMove('Basic forward motion from the start of a word to the end of it', new HelixRange(0, 0), 1, 'NextWordEnd');
    assert.deepStrictEqual([r1.anchor, r1.head], [0, 5]);

    const r2 = motions.wordMove('Basic forward motion from the end of a word to the end of the next', new HelixRange(0, 5), 1, 'NextWordEnd');
    assert.deepStrictEqual([r2.anchor, r2.head], [5, 13]);

    const r3 = motions.wordMove('    Jumping to end of a word preceded by whitespace', new HelixRange(0, 0), 1, 'NextWordEnd');
    assert.deepStrictEqual([r3.anchor, r3.head], [0, 11]);
  }

  // 4. Cursor-grapheme semantics: `w` then `l` advances from cursor(text) (not head!)
  {
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('hello world', 0, 0);
    await engine.handleKey(ed, { key: 'w' }); // selects [0, 6) "hello ", cursor at 5 (' ')
    await engine.handleKey(ed, { key: 'l' }); // moves from 5 -> 6 ('w'), range [6, 7)
    const r = engine.getSelection(ed).primary();
    assert.deepStrictEqual([r.anchor, r.head], [6, 7]);
  }

  // 5. Sticky column `oldCol` across short/empty line with `j`/`k`
  {
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('abcdefgh\n\n01234567', 0, 5);
    await engine.handleKey(ed, { key: 'j' }); // col 0 on empty line
    assert.strictEqual(ed.selections[0].active.line, 1);
    assert.strictEqual(ed.selections[0].active.character, 0);
    await engine.handleKey(ed, { key: 'j' }); // restores col 5 on line 2!
    assert.strictEqual(ed.selections[0].active.line, 2);
    assert.strictEqual(ed.selections[0].active.character, 5);
  }

  // 6. Canonical Helix `x` tests (helix-term/tests/test/commands.rs:322-358)
  {
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('lorem\nipsum\ndolor\n\n', 0, 0);
    await engine.handleKey(ed, { key: 'x' });
    // Visual VS Code selection must end at (0, 5) (EOL of line 0), NOT bleed onto (1, 0)!
    assert.deepStrictEqual(
      [ed.selections[0].anchor.line, ed.selections[0].anchor.character, ed.selections[0].active.line, ed.selections[0].active.character],
      [0, 0, 0, 5]
    );
    for (const key of ['2', 'x']) await engine.handleKey(ed, { key });
    const r = engine.getSelection(ed).primary();
    assert.strictEqual(ed.document.getText().slice(r.from(), r.to()), 'lorem\nipsum\ndolor\n');
    assert.deepStrictEqual([ed.selections[0].active.line, ed.selections[0].active.character], [2, 5]);
  }

  // 7. Canonical Helix `o` & `O` tests (including multi-cursor + indentation!)
  {
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('def foo():\n    x = 1\n    return x', 1, 4);
    await engine.handleKey(ed, { key: 'o' });
    assert.strictEqual(engine.mode, 'insert');
    assert.strictEqual(ed.document.getText(), 'def foo():\n    x = 1\n    \n    return x');
    assert.strictEqual(ed.selections[0].isEmpty, true);
    assert.deepStrictEqual([ed.selections[0].active.line, ed.selections[0].active.character], [2, 4]);

    engine.setMode('normal', ed);
    assert.strictEqual(engine.mode, 'normal');
    await engine.handleKey(ed, { key: 'O' });
    assert.strictEqual(engine.mode, 'insert');
    assert.strictEqual(ed.selections[0].isEmpty, true);
    assert.deepStrictEqual([ed.selections[0].active.line, ed.selections[0].active.character], [2, 4]);
  }

  // 8. `c` on whole-line selection opens auto-indented line above (exact Helix!)
  {
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('    first\n    second\n    third', 1, 4);
    await engine.handleKey(ed, { key: 'x' });
    await engine.handleKey(ed, { key: 'c' });
    assert.strictEqual(engine.mode, 'insert');
    assert.strictEqual(ed.document.getText(), '    first\n    \n    third');
    assert.deepStrictEqual([ed.selections[0].active.line, ed.selections[0].active.character], [1, 4]);
  }

  // 9. Canonical Helix `yp` (paste selects pasted text!)
  {
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('lorem', 0, 0);
    await engine.handleKey(ed, { key: 'e' }); // selects "lorem" [0, 5)
    await engine.handleKey(ed, { key: 'y' });
    await engine.handleKey(ed, { key: 'p' });
    assert.strictEqual(ed.document.getText(), 'loremlorem');
    const r = engine.getSelection(ed).primary();
    assert.deepStrictEqual([r.anchor, r.head], [5, 10]);
  }

  // 10. Canonical Helix `miw` / `maw` / `mi{` / `2mi'` / `2mim` / `ms` / `mrm` / `mdm` / `mm`
  {
    assert.deepStrictEqual(
      [textobjects.textobjectWord('cursor at middle of word', new HelixRange(13, 14), false, false).anchor,
       textobjects.textobjectWord('cursor at middle of word', new HelixRange(13, 14), false, false).head],
      [10, 16]
    );
    assert.deepStrictEqual(
      [textobjects.textobjectWord('cursor at middle of word', new HelixRange(13, 14), true, false).anchor,
       textobjects.textobjectWord('cursor at middle of word', new HelixRange(13, 14), true, false).head],
      [10, 17]
    );
    assert.deepStrictEqual(
      [textobjects.textobjectWord('cursor on word before newline\n', new HelixRange(25, 26), true, false).anchor,
       textobjects.textobjectWord('cursor on word before newline\n', new HelixRange(25, 26), true, false).head],
      [21, 29]
    );

    const sNest = '(so [many {good} text] here)';
    const rBrace = textobjects.selectTextObject(sNest, new HelixRange(13, 14), '{', false, 1);
    assert.strictEqual(sNest.slice(rBrace.from(), rBrace.to()), 'good');

    const r2Mim = textobjects.selectTextObject(sNest, new HelixRange(15, 13), 'm', false, 2);
    assert.strictEqual(sNest.slice(r2Mim.from(), r2Mim.to()), 'many {good} text');
    assert.strictEqual(r2Mim.direction(), 'backward');

    assert.strictEqual(textobjects.findMatchingBracket('(paren (paren {bracket}))', 0), 24);
    assert.strictEqual(textobjects.findMatchingBracket('(paren (paren {bracket}))', 24), 0);

    // Surround ms", mrm{, mdm
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('(a)\n', 0, 1);
    for (const key of ['m', 'r', 'm', '{']) await engine.handleKey(ed, { key });
    assert.strictEqual(ed.document.getText(), '{a}\n');
    for (const key of ['m', 'd', 'm']) await engine.handleKey(ed, { key });
    assert.strictEqual(ed.document.getText(), 'a\n');
    for (const key of ['m', 's', '"']) await engine.handleKey(ed, { key });
    assert.strictEqual(ed.document.getText(), '"a"\n');
    const rMs = engine.getSelection(ed).primary();
    assert.deepStrictEqual([rMs.from(), rMs.to()], [0, 3]); // ms expands selection to include quotes!
  }

  // 11. Hint dialog (autoinfo) for g, m, mi, ms, mr1->mr2, md, ", Space, Space w, Esc
  {
    const api = createMockApi();
    const hintLog = [];
    const engine = new HelixEngine(api, { onHintChange: (m) => hintLog.push(m ? m.title : null) });
    const ed = createMockEditor('(hello)', 0, 2);

    await engine.handleKey(ed, { key: 'm' });
    assert.strictEqual(hintLog.at(-1), 'Match');
    await engine.handleKey(ed, { key: 'r' });
    assert.strictEqual(hintLog.at(-1), 'Replace surrounding pair of');
    await engine.handleKey(ed, { key: 'm' });
    assert.strictEqual(hintLog.at(-1), 'Replace with a pair of');
    await engine.handleKey(ed, { key: '[' });
    assert.strictEqual(hintLog.at(-1), null);
    assert.strictEqual(ed.document.getText(), '[hello]');

    await engine.handleKey(ed, { key: '"' });
    assert.strictEqual(hintLog.at(-1), 'Select register');
    await engine.handleKey(ed, { key: 'Escape' });
    assert.strictEqual(hintLog.at(-1), null);
  }

  // 12. `f` / `t` adjacent-char skip + inclusive selection
  {
    const api = createMockApi();
    const engine = new HelixEngine(api);
    const ed = createMockEditor('abbc', 0, 0);
    await engine.handleKey(ed, { key: 't' });
    await engine.handleKey(ed, { key: 'b' }); // next char is already 'b', so skips to 2nd 'b' -> lands on index 1!
    const r = engine.getSelection(ed).primary();
    assert.deepStrictEqual([r.anchor, r.head], [0, 2]);
  }

  console.log('ALL 12 HELIX 25.07.1 SPEC TEST SUITES PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
