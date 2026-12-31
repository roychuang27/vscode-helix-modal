'use strict';

/**
 * Exact Helix 25.07.1 match_brackets, surround, and textobjects.
 * See docs/04-match-surround-textobjects-and-hints.md.
 */

const {
  CharCategory,
  isEol,
  isHorizontalWhitespace,
  categorizeChar,
  HelixRange,
  lineInfoAt,
  getLines,
} = require('./selection');
const { findNthNext, findNthPrev } = require('./motions');

const BRACKETS = [
  ['(', ')'],
  ['{', '}'],
  ['[', ']'],
  ['<', '>'],
  ['‘', '’'],
  ['“', '”'],
  ['«', '»'],
  ['「', '」'],
  ['（', '）'],
];

const PAIRS = [...BRACKETS, ['"', '"'], ["'", "'"], ['`', '`']];
const MAX_SCAN = 10000;

function getPair(ch) {
  for (const [o, c] of PAIRS) {
    if (ch === o || ch === c) return [o, c];
  }
  return [ch, ch];
}

function openForClose(ch) {
  for (const [o, c] of BRACKETS) {
    if (ch === c) return o;
  }
  return null;
}

function closeForOpen(ch) {
  for (const [o, c] of BRACKETS) {
    if (ch === o) return c;
  }
  return null;
}

/**
 * Exact plaintext bracket match + fuzzy enclosing pair fallback for `mm`.
 */
function findMatchingBracket(text, pos) {
  if (pos < 0 || pos >= text.length) return -1;
  const ch = text[pos];

  const close = closeForOpen(ch);
  if (close) {
    let depth = 1;
    const limit = Math.min(text.length, pos + 1 + MAX_SCAN);
    for (let i = pos + 1; i < limit; i++) {
      if (text[i] === ch) depth++;
      else if (text[i] === close) {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  const open = openForClose(ch);
  if (open) {
    let depth = 1;
    const limit = Math.max(0, pos - MAX_SCAN);
    for (let i = pos - 1; i >= limit; i--) {
      if (text[i] === ch) depth++;
      else if (text[i] === open) {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  // Fuzzy fallback (matches Helix's tree-sitter behavior when cursor is inside brackets):
  const pair = findNthClosestPairsPos(text, HelixRange.point(pos).minWidth1(text), 1);
  if (pair) {
    return Math.max(pair[0], pair[1]);
  }
  return -1;
}

function findNthOpenPair(text, open, close, pos, n) {
  if (text[pos] === open) return pos;
  let cur = pos - 1;
  for (let iter = 0; iter < n; iter++) {
    let stepOver = 0;
    let found = -1;
    while (cur >= 0) {
      const c = text[cur];
      if (c === close) {
        stepOver++;
      } else if (c === open) {
        if (stepOver === 0) {
          found = cur;
          cur--;
          break;
        }
        stepOver--;
      }
      cur--;
    }
    if (found === -1) return -1;
    if (iter === n - 1) return found;
  }
  return -1;
}

function findNthClosePair(text, open, close, pos, n) {
  if (text[pos] === close) return pos;
  let cur = pos + 1;
  for (let iter = 0; iter < n; iter++) {
    let stepOver = 0;
    let found = -1;
    while (cur < text.length) {
      const c = text[cur];
      if (c === open) {
        stepOver++;
      } else if (c === close) {
        if (stepOver === 0) {
          found = cur;
          cur++;
          break;
        }
        stepOver--;
      }
      cur++;
    }
    if (found === -1) return -1;
    if (iter === n - 1) return found;
  }
  return -1;
}

/**
 * Exact Helix `surround::find_nth_pairs_pos(text, ch, range, n)`.
 * Returns `[anchorPos, headPos]` preserving `range.direction()`, or `null`.
 */
function findNthPairsPos(text, ch, range, n = 1) {
  if (text.length < 2) return null;
  const [open, close] = getPair(ch);
  const pos = range.cursor(text);
  let openPos;
  let closePos;

  if (open === close) {
    if (text[pos] === open) return null; // CursorOnAmbiguousPair
    openPos = findNthPrev(text, open, pos, n);
    closePos = findNthNext(text, close, pos + 1, n);
  } else {
    openPos = findNthOpenPair(text, open, close, pos, n);
    closePos = findNthClosePair(text, open, close, pos, n);
  }

  if (openPos === -1 || closePos === -1) return null;
  return range.direction() === 'backward' ? [closePos, openPos] : [openPos, closePos];
}

/**
 * Exact Helix `surround::find_nth_closest_pairs_plain(text, range, skip)`.
 */
function findNthClosestPairsPos(text, range, skip = 1) {
  const from = range.from();
  const to = range.to();
  const stack = [];
  let remaining = skip;

  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (closeForOpen(ch)) {
      stack.push(ch);
      continue;
    }
    const expectedOpen = openForClose(ch);
    if (!expectedOpen) continue;

    if (stack.length > 0 && stack[stack.length - 1] === expectedOpen) {
      stack.pop();
      continue;
    }

    const openPos = findNthOpenPair(text, expectedOpen, ch, i - 1, 1);
    if (openPos === -1) continue;

    if (openPos <= from + 1 && i >= Math.max(0, to - 1)) {
      if (remaining <= 1) {
        return range.direction() === 'backward' ? [i, openPos] : [openPos, i];
      }
      remaining--;
    }
  }
  return null;
}

/**
 * Exact Helix `textobject_word(slice, range, objtype, long)`.
 */
function textobjectWord(text, range, around, long) {
  const pos = range.cursor(text);
  if (pos >= text.length) return range;
  const ch = text[pos];
  const cat = categorizeChar(ch);
  if (cat === CharCategory.Whitespace || cat === CharCategory.Eol) {
    return HelixRange.point(pos);
  }

  const matches = (c) => {
    const cc = categorizeChar(c);
    if (cc === CharCategory.Whitespace || cc === CharCategory.Eol) return false;
    return long ? true : cc === cat;
  };

  let start = pos;
  while (start > 0 && matches(text[start - 1])) start--;
  let end = pos + 1;
  while (end < text.length && matches(text[end])) end++;

  if (!around) {
    return new HelixRange(start, end, null);
  }

  // Around: prefer trailing horizontal whitespace; if none, take leading horizontal whitespace.
  let right = end;
  while (right < text.length && isHorizontalWhitespace(text[right])) right++;
  if (right > end) {
    return new HelixRange(start, right, null);
  }
  let left = start;
  while (left > 0 && isHorizontalWhitespace(text[left - 1])) left--;
  return new HelixRange(left, end, null);
}

/**
 * Exact Helix `textobject_paragraph(slice, range, objtype, count)`.
 */
function textobjectParagraph(text, range, around, count = 1) {
  const lines = getLines(text);
  const maxLine = lines.length - 1;
  let lineBack = lineInfoAt(text, range.cursor(text)).line;

  const isEmpty = (l) => lines[l].start === lines[l].end;
  while (lineBack > 0 && isEmpty(lineBack)) lineBack--;
  while (lineBack > 0 && !isEmpty(lineBack - 1)) lineBack--;

  let line = lineBack;
  for (let i = 0; i < count; i++) {
    while (line <= maxLine && !isEmpty(line)) line++;
    while (line <= maxLine && isEmpty(line)) line++;
  }

  if (!around) {
    while (line > lineBack && (line > maxLine || isEmpty(line - 1))) line--;
  }

  const startOff = lines[lineBack].start;
  const endOff = line <= maxLine ? lines[line].start : text.length;
  return new HelixRange(startOff, endOff, null);
}

/**
 * Exact Helix `textobject_pair_surround` (`mi<ch>` / `ma<ch>` / `mim` / `mam`).
 */
function textobjectPairSurround(text, range, ch, around, count = 1) {
  const pair =
    ch === 'm'
      ? findNthClosestPairsPos(text, range, count)
      : findNthPairsPos(text, ch, range, count);
  if (!pair) return range;

  const [a, h] = pair;
  if (around) {
    return a < h ? new HelixRange(a, h + 1, null) : new HelixRange(a + 1, h, null);
  }
  return a < h ? new HelixRange(a + 1, h, null) : new HelixRange(a, h + 1, null);
}

function selectTextObject(text, range, obj, around, count = 1) {
  if (obj === 'w') return textobjectWord(text, range, around, false);
  if (obj === 'W') return textobjectWord(text, range, around, true);
  if (obj === 'p') return textobjectParagraph(text, range, around, count);
  if (obj === 'm' || !/[A-Za-z0-9]/.test(obj)) {
    return textobjectPairSurround(text, range, obj, around, count);
  }
  return range;
}

module.exports = {
  BRACKETS,
  PAIRS,
  getPair,
  findMatchingBracket,
  findNthPairsPos,
  findNthClosestPairsPos,
  textobjectWord,
  textobjectParagraph,
  textobjectPairSurround,
  selectTextObject,
};
