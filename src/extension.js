'use strict';

const vscode = require('vscode');
const { HelixEngine } = require('./engine');

class HelixModalController {
  /** @param {vscode.ExtensionContext} context */
  constructor(context) {
    this.context = context;
    this.enabled = vscode.workspace.getConfiguration('helixModal').get('enabled', true);

    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.statusBar.command = 'helixModal.toggle';
    this.statusBar.tooltip = 'Helix Modal (click to toggle)';
    this.statusBar.show();

    /** @type {vscode.QuickPick<vscode.QuickPickItem & { keySpec: string }> | null} */
    this.hintPick = null;
    this.hintProgrammaticClose = false;
    this.isApplyingSelection = false;
    this.lastCtx = { active: null, mode: null };

    this.engine = new HelixEngine(vscode, {
      onStateChange: () => this.syncUI(),
      onHintChange: (menu) => this.updateHintDialog(menu),
      onApplyingChange: (flag) => {
        this.isApplyingSelection = flag;
      },
    });
  }

  isEditorEligible(editor) {
    if (!editor || !this.enabled) return false;
    const scheme = editor.document.uri.scheme;
    if (scheme === 'output' || scheme === 'vscode-terminal' || scheme === 'debug') {
      return false;
    }
    const disabled = vscode.workspace.getConfiguration('helixModal').get('disabledLanguages', []);
    return !disabled.includes(editor.document.languageId);
  }

  syncUI(forceCtx = false) {
    const editor = vscode.window.activeTextEditor;
    const active = this.isEditorEligible(editor);
    const mode = this.engine.mode;

    if (forceCtx || this.lastCtx.active !== active) {
      this.lastCtx.active = active;
      vscode.commands.executeCommand('setContext', 'helixModal.active', active);
    }
    if (forceCtx || this.lastCtx.mode !== mode) {
      this.lastCtx.mode = mode;
      vscode.commands.executeCommand('setContext', 'helixModal.mode', mode);
    }

    if (editor) {
      if (!active || mode === 'insert') {
        editor.options = { cursorStyle: vscode.TextEditorCursorStyle.Line };
      } else if (mode === 'select') {
        editor.options = { cursorStyle: vscode.TextEditorCursorStyle.BlockOutline };
      } else {
        editor.options = { cursorStyle: vscode.TextEditorCursorStyle.Block };
      }
    }

    if (!this.enabled) {
      this.statusBar.text = '$(circle-slash) HX OFF';
      this.statusBar.backgroundColor = undefined;
      return;
    }

    const badge =
      mode === 'insert'
        ? '$(edit) INS'
        : mode === 'select'
          ? '$(selection) SEL'
          : '$(terminal) NOR';
    const parts = [badge];
    if (this.engine.pendingLabel) parts.push(`[${this.engine.pendingLabel}]`);
    if (this.engine.statusMsg) parts.push(this.engine.statusMsg);
    this.statusBar.text = parts.join('  ');
    this.statusBar.backgroundColor =
      mode === 'insert' ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  }

  closeHintDialog(programmatic = true) {
    if (!this.hintPick) return;
    const qp = this.hintPick;
    this.hintPick = null;
    this.hintProgrammaticClose = programmatic;
    try {
      qp.hide();
      qp.dispose();
    } catch (_) {}
  }

  updateHintDialog(menu) {
    const showHints = vscode.workspace.getConfiguration('helixModal').get('showKeybindHints', true);
    if (!showHints || !menu || !Array.isArray(menu.items) || menu.items.length === 0) {
      this.closeHintDialog(true);
      return;
    }

    const items = menu.items.map((entry) => ({
      label: entry.key,
      description: entry.desc,
      keySpec: entry.key,
    }));

    if (this.hintPick) {
      this.hintPick.title = menu.title;
      this.hintPick.items = items;
      this.hintPick.value = '';
      return;
    }

    const qp = vscode.window.createQuickPick();
    qp.title = menu.title;
    qp.placeholder = 'Press next key (or click an item, Esc to cancel)';
    qp.matchOnDescription = false;
    qp.matchOnDetail = false;
    qp.items = items;
    this.hintPick = qp;
    this.hintProgrammaticClose = false;

    qp.onDidChangeValue((val) => {
      if (!val) return;
      const ch = val[0];
      qp.value = '';
      const key = ch === ' ' ? 'Space' : ch;
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        this.engine.handleKey(editor, { key });
      }
    });

    qp.onDidAccept(() => {
      const selected = qp.selectedItems[0];
      this.closeHintDialog(true);
      const editor = vscode.window.activeTextEditor;
      if (editor && selected && selected.keySpec) {
        this.engine.handleKey(editor, { key: selected.keySpec });
      }
    });

    qp.onDidHide(() => {
      const wasProgrammatic = this.hintProgrammaticClose;
      this.hintProgrammaticClose = false;
      if (this.hintPick === qp) {
        this.hintPick = null;
      }
      qp.dispose();
      if (!wasProgrammatic && this.engine.pending) {
        this.engine.clearPending();
        this.syncUI();
      }
    });

    qp.show();
  }

  async handleType(args) {
    const editor = vscode.window.activeTextEditor;
    if (!this.isEditorEligible(editor) || this.engine.mode === 'insert') {
      await vscode.commands.executeCommand('default:type', args);
      return;
    }

    const text = args && typeof args.text === 'string' ? args.text : '';
    if (!text) return;

    const chars = Array.from(text);
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      const key = ch === '\n' ? 'Enter' : ch === '\t' ? 'Tab' : ch === ' ' ? 'Space' : ch;
      await this.engine.handleKey(editor, { key });
      if (this.engine.mode === 'insert') {
        const rest = chars.slice(i + 1).join('');
        if (rest) {
          await vscode.commands.executeCommand('default:type', { text: rest });
        }
        break;
      }
    }
  }

  async handleKeyCommand(args) {
    const editor = vscode.window.activeTextEditor;
    if (!this.isEditorEligible(editor) || !args || !args.key) return;
    await this.engine.handleKey(editor, args);
  }

  handleEscapeFromInsert() {
    this.engine.setMode('normal', vscode.window.activeTextEditor);
  }

  toggle() {
    this.enabled = !this.enabled;
    this.engine.clearPending();
    this.engine.setMode('normal', vscode.window.activeTextEditor);
    this.syncUI(true);
  }

  dispose() {
    this.closeHintDialog(true);
    this.statusBar.dispose();
  }
}

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  const controller = new HelixModalController(context);

  context.subscriptions.push(
    controller,
    vscode.commands.registerCommand('type', (args) => controller.handleType(args)),
    vscode.commands.registerCommand('helixModal.key', (args) => controller.handleKeyCommand(args)),
    vscode.commands.registerCommand('helixModal.escape', () => controller.handleEscapeFromInsert()),
    vscode.commands.registerCommand('helixModal.toggle', () => controller.toggle()),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      controller.engine.clearPending();
      if (editor) controller.engine.syncFromVscode(editor);
      controller.syncUI(true);
    }),
    vscode.window.onDidChangeTextEditorSelection((event) => {
      if (controller.isApplyingSelection || controller.engine.mode === 'insert') return;
      if (!controller.isEditorEligible(event.textEditor)) return;
      if (event.kind === vscode.TextEditorSelectionChangeKind.Mouse) {
        controller.engine.syncFromVscode(event.textEditor);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      controller.engine.docSelections.delete(doc.uri.toString());
    })
  );

  if (vscode.window.activeTextEditor) {
    controller.engine.syncFromVscode(vscode.window.activeTextEditor);
  }
  controller.syncUI(true);
}

function deactivate() {}

module.exports = { activate, deactivate };
