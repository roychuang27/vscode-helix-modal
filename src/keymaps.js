'use strict';

/**
 * Exact Helix 25.07.1 autoinfo keybind hint menus.
 * See docs/04-match-surround-textobjects-and-hints.md.
 */

const TEXTOBJECT_ITEMS = [
  { key: 'w', desc: 'Word' },
  { key: 'W', desc: 'WORD' },
  { key: 'p', desc: 'Paragraph' },
  { key: 'm', desc: 'Closest surrounding pair' },
  { key: '(', desc: 'Parentheses ( )' },
  { key: '[', desc: 'Brackets [ ]' },
  { key: '{', desc: 'Braces { }' },
  { key: '<', desc: 'Angle brackets < >' },
  { key: '"', desc: 'Double quotes " "' },
  { key: "'", desc: "Single quotes ' '" },
  { key: '`', desc: 'Backticks ` `' },
];

const SURROUND_BASE_ITEMS = [
  { key: '(', desc: 'Parentheses ( )' },
  { key: '[', desc: 'Brackets [ ]' },
  { key: '{', desc: 'Braces { }' },
  { key: '<', desc: 'Angle brackets < >' },
  { key: '"', desc: 'Double quotes " "' },
  { key: "'", desc: "Single quotes ' '" },
  { key: '`', desc: 'Backticks ` `' },
];

const SURROUND_WITH_CLOSEST = [
  { key: 'm', desc: 'Closest surrounding pair' },
  ...SURROUND_BASE_ITEMS,
];

const HINT_MENUS = {
  g: {
    title: 'Goto',
    items: [
      { key: 'g', desc: 'Goto line number <n> else file start' },
      { key: 'e', desc: 'Goto last line' },
      { key: 'h', desc: 'Goto line start' },
      { key: 'l', desc: 'Goto line end' },
      { key: 's', desc: 'Goto first non-whitespace in line' },
      { key: 't', desc: 'Goto window top' },
      { key: 'c', desc: 'Goto window center' },
      { key: 'b', desc: 'Goto window bottom' },
      { key: 'd', desc: 'Goto definition' },
      { key: 'y', desc: 'Goto type definition' },
      { key: 'r', desc: 'Goto references' },
      { key: 'i', desc: 'Goto implementation' },
      { key: 'n', desc: 'Goto next buffer' },
      { key: 'p', desc: 'Goto previous buffer' },
      { key: 'a', desc: 'Goto last accessed file' },
      { key: '.', desc: 'Goto last modification' },
    ],
  },
  m: {
    title: 'Match',
    items: [
      { key: 'm', desc: 'Goto matching bracket' },
      { key: 's', desc: 'Surround add' },
      { key: 'r', desc: 'Surround replace' },
      { key: 'd', desc: 'Surround delete' },
      { key: 'a', desc: 'Select around textobject' },
      { key: 'i', desc: 'Select inside textobject' },
    ],
  },
  mi: {
    title: 'Match inside',
    items: TEXTOBJECT_ITEMS,
  },
  ma: {
    title: 'Match around',
    items: TEXTOBJECT_ITEMS,
  },
  ms: {
    title: 'Surround selections with',
    items: SURROUND_BASE_ITEMS,
  },
  mr1: {
    title: 'Replace surrounding pair of',
    items: SURROUND_WITH_CLOSEST,
  },
  mr2: {
    title: 'Replace with a pair of',
    items: SURROUND_BASE_ITEMS,
  },
  md: {
    title: 'Delete surrounding pair of',
    items: SURROUND_WITH_CLOSEST,
  },
  Space: {
    title: 'Space',
    items: [
      { key: 'f', desc: 'Open file picker' },
      { key: 'b', desc: 'Open buffer picker' },
      { key: 'k', desc: 'Show docs / hover' },
      { key: 'r', desc: 'Rename symbol' },
      { key: 'a', desc: 'Perform code action (quick fix)' },
      { key: '/', desc: 'Global search in workspace' },
      { key: 's', desc: 'Open symbol picker' },
      { key: 'S', desc: 'Open workspace symbol picker' },
      { key: 'd', desc: 'Open diagnostics / problems' },
      { key: 'y', desc: 'Yank selections to clipboard' },
      { key: 'p', desc: 'Paste clipboard after selections' },
      { key: 'P', desc: 'Paste clipboard before selections' },
      { key: 'R', desc: 'Replace selections with clipboard' },
      { key: 'w', desc: 'Window mode' },
      { key: '?', desc: 'Open command palette' },
    ],
  },
  'Space w': {
    title: 'Window',
    items: [
      { key: 'v', desc: 'Vertical split' },
      { key: 's', desc: 'Horizontal split' },
      { key: 'q', desc: 'Close editor' },
      { key: 'o', desc: 'Close other editors in group' },
      { key: 'h', desc: 'Focus left group' },
      { key: 'j', desc: 'Focus below group' },
      { key: 'k', desc: 'Focus above group' },
      { key: 'l', desc: 'Focus right group' },
      { key: 'w', desc: 'Focus next group' },
    ],
  },
  '[': {
    title: 'Left bracket (prev)',
    items: [
      { key: 'd', desc: 'Previous diagnostic' },
      { key: 'g', desc: 'Previous git change' },
      { key: 'p', desc: 'Previous paragraph' },
      { key: 'Space', desc: 'Add blank line above' },
    ],
  },
  ']': {
    title: 'Right bracket (next)',
    items: [
      { key: 'd', desc: 'Next diagnostic' },
      { key: 'g', desc: 'Next git change' },
      { key: 'p', desc: 'Next paragraph' },
      { key: 'Space', desc: 'Add blank line below' },
    ],
  },
  z: {
    title: 'View',
    items: [
      { key: 'z', desc: 'Center cursor line' },
      { key: 'c', desc: 'Center cursor line' },
      { key: 't', desc: 'Align cursor line to top' },
      { key: 'b', desc: 'Align cursor line to bottom' },
      { key: 'j', desc: 'Scroll down' },
      { key: 'k', desc: 'Scroll up' },
    ],
  },
};

function buildRegisterHintMenu(registers) {
  const items = [
    { key: '"', desc: previewReg(registers.get('"')) || 'Default register' },
    { key: '+', desc: 'System clipboard' },
    { key: '_', desc: 'Blackhole register (discard)' },
    { key: '#', desc: 'Selection index register (C-a / C-x)' },
  ];
  for (const [k, vals] of registers.entries()) {
    if (k === '"' || k === '+' || k === '_' || k === '#') continue;
    items.push({ key: k, desc: previewReg(vals) });
  }
  return { title: 'Select register', items };
}

function previewReg(vals) {
  if (!vals || vals.length === 0) return '';
  const first = vals[0].replace(/\r?\n/g, '↵');
  return first.length > 48 ? `${first.slice(0, 48)}…` : first;
}

module.exports = { HINT_MENUS, buildRegisterHintMenu };
