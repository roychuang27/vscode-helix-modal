'use strict';

/**
 * Exact Helix 25.07.1 Range, Selection, and CharCategory model.
 * See docs/01-selection-and-cursor-model.md.
 */

const CharCategory = {
  Eol: 0,
  Whitespace: 1,
  Word: 2,
  Punctuation: 3,
  Unknown: 4,
};

function isEol(ch) {
  return ch === '\n' || ch === '\r';
}

function isHorizontalWhitespace(ch) {
  return Boolean(ch) && !isEol(ch) && /\s/.test(ch);
}

function categorizeChar(ch) {
  if (!ch) return CharCategory.Unknown;
  if (isEol(ch)) return CharCategory.Eol;
  if (/\s/.test(ch)) return CharCategory.Whitespace;
  if (/[\p{L}\p{N}_]/u.test(ch)) return CharCategory.Word;
  if (/[\p{P}\p{S}]/u.test(ch)) return CharCategory.Punctuation;
  return CharCategory.Unknown;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function nextBoundary(text, pos) {
  if (pos >= text.length) return text.length;
  if (text[pos] === '\r' && text[pos + 1] === '\n') return pos + 2;
  return pos + 1;
}

function prevBoundary(text, pos) {
  if (pos <= 0) return 0;
  if (pos >= 2 && text[pos - 1] === '\n' && text[pos - 2] === '\r') return pos - 2;
  return pos - 1;
}

class HelixRange {
  /**
   * @param {number} anchor
   * @param {number} head
   * @param {number | null} [oldCol]
   */
  constructor(anchor, head, oldCol = null) {
    this.anchor = anchor;
    this.head = head;
    this.oldCol = oldCol;
  }

  static point(pos) {
    return new HelixRange(pos, pos, null);
  }

  from() {
    return Math.min(this.anchor, this.head);
  }

  to() {
    return Math.max(this.anchor, this.head);
  }

  len() {
    return this.to() - this.from();
  }

  isEmpty() {
    return this.anchor === this.head;
  }

  direction() {
    return this.head < this.anchor ? 'backward' : 'forward';
  }

  flip() {
    return new HelixRange(this.head, this.anchor, this.oldCol);
  }

  withDirection(dir) {
    if (this.direction() === dir) return this;
    return this.flip();
  }

  /**
   * Block cursor char offset (left side of cursor grapheme).
   * Forward: head - 1; Backward or empty: head.
   */
  cursor(text) {
    if (this.head > this.anchor) {
      return prevBoundary(text, this.head);
    }
    return this.head;
  }

  /**
   * Exact Helix `Range::put_cursor(text, pos, extend)`.
   */
  putCursor(text, pos, extend) {
    const p = clamp(pos, 0, text.length);
    if (!extend) {
      return HelixRange.point(p);
    }
    let anchor = this.anchor;
    if (this.head >= this.anchor && p < this.anchor) {
      anchor = nextBoundary(text, this.anchor);
    } else if (this.head < this.anchor && p >= this.anchor) {
      anchor = prevBoundary(text, this.anchor);
    }
    if (anchor <= p) {
      return new HelixRange(anchor, nextBoundary(text, p), null);
    }
    return new HelixRange(anchor, p, null);
  }

  /**
   * Ensure width >= 1 char unless at EOF. Preserves oldCol.
   */
  minWidth1(text) {
    const a = clamp(this.anchor, 0, text.length);
    const h = clamp(this.head, 0, text.length);
    if (a === h && h < text.length) {
      return new HelixRange(a, nextBoundary(text, h), this.oldCol);
    }
    return new HelixRange(a, h, this.oldCol);
  }

  overlaps(other) {
    return (
      this.from() === other.from() ||
      (this.to() > other.from() && other.to() > this.from())
    );
  }

  merge(other) {
    if (this.anchor > this.head && other.anchor > other.head) {
      return new HelixRange(
        Math.max(this.anchor, other.anchor),
        Math.min(this.head, other.head),
        null
      );
    }
    return new HelixRange(
      Math.min(this.from(), other.from()),
      Math.max(this.to(), other.to()),
      null
    );
  }

  equals(other) {
    return this.anchor === other.anchor && this.head === other.head;
  }
}

class HelixSelection {
  /**
   * @param {HelixRange[]} ranges
   * @param {number} [primaryIndex]
   */
  constructor(ranges, primaryIndex = 0) {
    this.ranges = ranges.length > 0 ? ranges : [HelixRange.point(0)];
    this.primaryIndex = clamp(primaryIndex, 0, this.ranges.length - 1);
  }

  static single(anchor, head) {
    return new HelixSelection([new HelixRange(anchor, head)], 0);
  }

  primary() {
    return this.ranges[this.primaryIndex];
  }

  transform(fn) {
    return new HelixSelection(this.ranges.map(fn), this.primaryIndex);
  }

  normalize() {
    if (this.ranges.length < 2) return this;
    let primary = this.ranges[this.primaryIndex];
    const sorted = [...this.ranges].sort((a, b) => a.from() - b.from());
    const merged = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      const curr = sorted[i];
      const prev = merged[merged.length - 1];
      if (prev.overlaps(curr)) {
        const next = curr.merge(prev);
        if (prev === primary || curr === primary) {
          primary = next;
        }
        merged[merged.length - 1] = next;
      } else {
        merged.push(curr);
      }
    }
    const idx = merged.indexOf(primary);
    return new HelixSelection(merged, idx === -1 ? 0 : idx);
  }

  ensureInvariants(text) {
    return this.transform((r) => r.minWidth1(text)).normalize();
  }
}

/**
 * Line helpers operating on raw text string (100% consistent with VS Code offsets).
 */
function lineInfoAt(text, offset) {
  const clamped = clamp(offset, 0, text.length);
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < clamped; i++) {
    if (text[i] === '\n') {
      line++;
      lineStart = i + 1;
    }
  }
  let lineEnd = text.indexOf('\n', lineStart);
  const hasNewline = lineEnd !== -1;
  if (lineEnd === -1) lineEnd = text.length;
  const lineEndNoCr = lineEnd > lineStart && text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
  const nextLineStart = hasNewline ? lineEnd + 1 : text.length;
  return {
    line,
    col: clamped - lineStart,
    lineStart,
    lineEnd: lineEndNoCr,
    nextLineStart,
    hasNewline,
  };
}

function getLines(text) {
  const lines = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      const end = i > start && text[i - 1] === '\r' ? i - 1 : i;
      lines.push({ start, end, nextStart: i + 1, hasNewline: true });
      start = i + 1;
    }
  }
  lines.push({ start, end: text.length, nextStart: text.length, hasNewline: false });
  return lines;
}

/**
 * Exact Helix `Range::line_range(text)` -> [startLine, endLine] inclusive.
 */
function rangeLineRange(text, range) {
  const from = range.from();
  const to = range.to();
  const startLine = lineInfoAt(text, from).line;
  const endOff = to > from ? to - 1 : to;
  const endLine = lineInfoAt(text, endOff).line;
  return [startLine, endLine];
}

/**
 * Convert HelixSelection -> VS Code Selection[] (primary at index 0).
 *
 * In VS Code with Block cursor, `Selection(anchor, active)` highlights `[anchor, active)`
 * AND draws the Block cursor on `[active, active + 1)`.
 * Therefore:
 * - Forward Helix range `[anchor, head)`: set `active = range.cursor(text)` (`head - 1`),
 *   so highlight `[anchor, head - 1)` + Block on `head - 1` = exact `[anchor, head)`.
 *   In particular, `x` on `"hello\nworld"` renders `(0,0) -> (0,5)` with Block on the EOL cell
 *   of line 0, NEVER bleeding onto line 1 col 0!
 * - Backward Helix range `(anchor, head)`: `active = head` (`range.cursor(text)`),
 *   so highlight `[head, anchor)` with Block on `head` = exact `[head, anchor)`.
 * - Insert mode: zero-width Line caret at `head`.
 */
function toVscodeSelections(api, doc, helixSel, mode) {
  const text = doc.getText();
  const ordered = [
    helixSel.ranges[helixSel.primaryIndex],
    ...helixSel.ranges.filter((_, i) => i !== helixSel.primaryIndex),
  ];
  return ordered.map((r) => {
    if (mode === 'insert') {
      const pos = doc.positionAt(clamp(r.head, 0, text.length));
      return new api.Selection(pos, pos);
    }
    const anchorOff = clamp(r.anchor, 0, text.length);
    const activeOff = clamp(r.cursor(text), 0, text.length);
    return new api.Selection(doc.positionAt(anchorOff), doc.positionAt(activeOff));
  });
}

/**
 * Convert VS Code Selection[] -> HelixSelection (enforcing invariants for Normal/Select).
 */
function fromVscodeSelections(doc, vsSels, mode) {
  const text = doc.getText();
  const ranges = vsSels.map((s) => {
    const a = doc.offsetAt(s.anchor);
    const h = doc.offsetAt(s.active);
    return new HelixRange(a, h, null);
  });
  const sel = new HelixSelection(ranges, 0);
  return mode === 'insert' ? sel : sel.ensureInvariants(text);
}

module.exports = {
  CharCategory,
  isEol,
  isHorizontalWhitespace,
  categorizeChar,
  clamp,
  nextBoundary,
  prevBoundary,
  HelixRange,
  HelixSelection,
  lineInfoAt,
  getLines,
  rangeLineRange,
  toVscodeSelections,
  fromVscodeSelections,
};
