'use strict';

/**
 * Exact Helix 25.07.1 motions & navigation.
 * See docs/02-motions-and-navigation.md.
 */

const {
  CharCategory,
  isEol,
  categorizeChar,
  clamp,
  nextBoundary,
  prevBoundary,
  HelixRange,
  lineInfoAt,
  getLines,
} = require('./selection');

function moveHorizontally(text, range, dir, count, extend) {
  const pos = range.cursor(text);
  const next = dir === 'forward' ? clamp(pos + count, 0, text.length) : clamp(pos - count, 0, text.length);
  return range.putCursor(text, next, extend);
}

function moveVertically(text, range, dir, count, extend) {
  const lines = getLines(text);
  const pos = range.cursor(text);
  const info = lineInfoAt(text, pos);
  const targetCol = range.oldCol !== null ? range.oldCol : info.col;
  const maxLine = lines.length - 1;
  const nextLine =
    dir === 'forward' ? Math.min(maxLine, info.line + count) : Math.max(0, info.line - count);

  // Helix edge case: in Extend mode, don't move onto trailing virtual empty line after final \n
  if (extend && nextLine === maxLine && lines[nextLine].start === text.length && info.line !== nextLine) {
    return range;
  }

  const lineObj = lines[nextLine];
  // For non-last lines, allow landing on the line ending char (lineObj.end), not spilling into next line.
  const maxCol = lineObj.end - lineObj.start;
  const newPos = lineObj.start + Math.min(targetCol, maxCol);
  const out = range.putCursor(text, newPos, extend);
  out.oldCol = targetCol;
  return out;
}

function isWordBoundary(a, b) {
  return categorizeChar(a) !== categorizeChar(b);
}

function isLongWordBoundary(a, b) {
  const ca = categorizeChar(a);
  const cb = categorizeChar(b);
  if ((ca === CharCategory.Word && cb === CharCategory.Punctuation) ||
      (ca === CharCategory.Punctuation && cb === CharCategory.Word)) {
    return false;
  }
  return ca !== cb;
}

function reachedTarget(target, prevCh, nextCh) {
  const long = target.includes('Long');
  const boundary = long ? isLongWordBoundary(prevCh, nextCh) : isWordBoundary(prevCh, nextCh);
  if (!boundary) return false;

  switch (target) {
    case 'NextWordStart':
    case 'NextLongWordStart':
      return isEol(nextCh) || !/\s/.test(nextCh);
    case 'NextWordEnd':
    case 'NextLongWordEnd':
    case 'PrevWordStart':
    case 'PrevLongWordStart':
      return !/\s/.test(prevCh) || isEol(nextCh);
    default:
      return false;
  }
}

function rangeToTarget(text, target, origin) {
  const isPrev = target.startsWith('Prev');
  const len = text.length;
  let anchor = origin.anchor;
  let head = origin.head;

  // Peek char immediately behind head in motion direction
  let prevCh = isPrev ? (head < len ? text[head] : null) : head > 0 ? text[head - 1] : null;

  // Skip initial line endings
  while (true) {
    const ch = isPrev ? (head > 0 ? text[head - 1] : null) : head < len ? text[head] : null;
    if (ch !== null && isEol(ch)) {
      prevCh = ch;
      head = isPrev ? head - 1 : head + 1;
    } else {
      break;
    }
  }
  if (prevCh !== null && isEol(prevCh)) {
    anchor = head;
  }

  const headStart = head;
  while (true) {
    const nextCh = isPrev ? (head > 0 ? text[head - 1] : null) : head < len ? text[head] : null;
    if (nextCh === null) break;

    if (prevCh === null || reachedTarget(target, prevCh, nextCh)) {
      if (head === headStart) {
        anchor = head;
      } else {
        break;
      }
    }
    prevCh = nextCh;
    head = isPrev ? head - 1 : head + 1;
  }

  return new HelixRange(anchor, head, null);
}

/**
 * Exact Helix `word_move(slice, range, count, target)`.
 */
function wordMove(text, range, count, target) {
  const isPrev = target.startsWith('Prev');
  if ((isPrev && range.head === 0) || (!isPrev && range.head === text.length)) {
    return range;
  }

  let cur;
  if (isPrev) {
    cur =
      range.anchor < range.head
        ? new HelixRange(range.head, prevBoundary(text, range.head))
        : new HelixRange(nextBoundary(text, range.head), range.head);
  } else {
    cur =
      range.anchor < range.head
        ? new HelixRange(prevBoundary(text, range.head), range.head)
        : new HelixRange(range.head, nextBoundary(text, range.head));
  }

  for (let i = 0; i < count; i++) {
    const next = rangeToTarget(text, target, cur);
    if (next.equals(cur)) break;
    cur = next;
  }
  return cur;
}

function moveWord(text, range, count, target, extend) {
  const moved = wordMove(text, range, count, target);
  if (!extend) return moved;
  return range.putCursor(text, moved.cursor(text), true);
}

function findNthNext(text, ch, startPos, n) {
  if (startPos >= text.length || n === 0) return -1;
  let count = n;
  for (let i = startPos; i < text.length; i++) {
    if (text[i] === ch) {
      count--;
      if (count === 0) return i;
    }
  }
  return -1;
}

function findNthPrev(text, ch, startPos, n) {
  if (startPos === 0 || n === 0) return -1;
  let count = n;
  for (let i = startPos - 1; i >= 0; i--) {
    if (text[i] === ch) {
      count--;
      if (count === 0) return i;
    }
  }
  return -1;
}

/**
 * Exact Helix `f`/`t`/`F`/`T`.
 */
function findChar(text, range, ch, forward, inclusive, count, extend) {
  const searchStart = range.cursor(text);
  let targetPos = -1;

  if (forward) {
    const pos = Math.min(text.length, searchStart + 1);
    let n = count;
    if (!inclusive && text[pos] === ch) {
      n += 1;
    }
    const found = findNthNext(text, ch, pos, n);
    if (found !== -1) {
      targetPos = inclusive ? found : Math.max(0, found - 1);
    }
  } else {
    let n = count;
    if (!inclusive && searchStart > 0 && text[searchStart - 1] === ch) {
      n += 1;
    }
    const found = findNthPrev(text, ch, searchStart, n);
    if (found !== -1) {
      targetPos = inclusive ? found : Math.min(text.length, found + 1);
    }
  }

  if (targetPos === -1) return range;
  if (extend) {
    return range.putCursor(text, targetPos, true);
  }
  return HelixRange.point(range.cursor(text)).putCursor(text, targetPos, true);
}

function gotoLineStart(text, range, extend) {
  const info = lineInfoAt(text, range.cursor(text));
  return range.putCursor(text, info.lineStart, extend);
}

function gotoLineEnd(text, range, extend) {
  const info = lineInfoAt(text, range.cursor(text));
  const pos = Math.max(info.lineStart, info.lineEnd - 1);
  return range.putCursor(text, pos, extend);
}

function gotoFirstNonWhitespace(text, range, extend) {
  const info = lineInfoAt(text, range.cursor(text));
  for (let i = info.lineStart; i < info.lineEnd; i++) {
    if (!/\s/.test(text[i])) {
      return range.putCursor(text, i, extend);
    }
  }
  return range; // unchanged on blank/whitespace-only line
}

function gotoFileLine(text, range, targetLine, extend) {
  const lines = getLines(text);
  const line = clamp(targetLine, 0, lines.length - 1);
  return range.putCursor(text, lines[line].start, extend);
}

function isLineEmpty(text, lineObj) {
  return lineObj.start === lineObj.end;
}

function moveParagraph(text, range, forward, count, extend) {
  const lines = getLines(text);
  const maxLine = lines.length - 1;
  let line = lineInfoAt(text, range.cursor(text)).line;

  if (!forward) {
    const firstChar = lines[line].start === range.cursor(text);
    const prevEmptyToLine = line > 0 && isLineEmpty(text, lines[line - 1]) && !isLineEmpty(text, lines[line]);
    if (prevEmptyToLine && !firstChar) line++;

    for (let i = 0; i < count; i++) {
      const startLine = line;
      while (line > 0 && isLineEmpty(text, lines[line - 1])) line--;
      while (line > 0 && !isLineEmpty(text, lines[line - 1])) line--;
      if (line === startLine) break;
    }
    const head = lines[line].start;
    if (extend) return range.putCursor(text, head, true);
    const anchor = prevEmptyToLine && firstChar ? range.cursor(text) : range.head;
    return new HelixRange(anchor, head, null);
  } else {
    for (let i = 0; i < count; i++) {
      const startLine = line;
      while (line < maxLine && !isLineEmpty(text, lines[line])) line++;
      while (line < maxLine && isLineEmpty(text, lines[line])) line++;
      if (line === startLine) break;
    }
    const head = lines[line].start;
    if (extend) return range.putCursor(text, head, true);
    return new HelixRange(range.cursor(text), head, null);
  }
}

module.exports = {
  moveHorizontally,
  moveVertically,
  wordMove,
  moveWord,
  findNthNext,
  findNthPrev,
  findChar,
  gotoLineStart,
  gotoLineEnd,
  gotoFirstNonWhitespace,
  gotoFileLine,
  moveParagraph,
};
