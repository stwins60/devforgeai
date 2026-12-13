// Minimal stand-in for the `vscode` module, sufficient to drive the bundled extension in tests.
const path = require('node:path');
const fs = require('node:fs');

function createFake(opts) {
  const state = {
    commands: new Map(),
    executed: [],
    messages: [], // posted to webview
    infos: [], warnings: [], errors: [],
    inputQueue: [], quickPickQueue: [], warningAnswer: undefined, infoAnswer: undefined,
    secrets: new Map(),
    edits: [],
    output: [],
    viewProvider: undefined,
    webviewHandler: undefined,
    contentProviders: new Map(),
    diagnostics: [],
    activeTextEditor: undefined,
  };
  class Uri {
    constructor(scheme, p) { this.scheme = scheme; this.path = p; this.fsPath = p; }
    static file(p) { return new Uri('file', p); }
    static joinPath(base, ...parts) { return new Uri(base.scheme, path.join(base.path, ...parts)); }
    static from(c) { return new Uri(c.scheme, c.path); }
    toString() { return `${this.scheme}://${this.path}`; }
  }
  class WorkspaceEdit {
    constructor() { this.ops = []; }
    replace(uri, range, text) { this.ops.push({ uri, range, text }); }
  }
  class Position { constructor(line, character) { this.line = line; this.character = character; } }
  class Range { constructor(start, end) { this.start = start; this.end = end; } }
  class InlineCompletionItem { constructor(insertText, range) { this.insertText = insertText; this.range = range; } }
  state.config = new Map();
  state.inlineProviders = [];
  const disposable = { dispose() {} };
  const folder = { uri: Uri.file(opts.root), name: 'repo', index: 0 };
  const vscode = {
    Uri, WorkspaceEdit, Position, Range, InlineCompletionItem,
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    window: {
      createOutputChannel: () => ({ appendLine: (l) => state.output.push(l), show() {}, dispose() {} }),
      createStatusBarItem: () => ({ text: '', tooltip: '', command: '', show() {}, dispose() {} }),
      registerWebviewViewProvider: (_id, provider) => { state.viewProvider = provider; return disposable; },
      showInputBox: async () => state.inputQueue.shift(),
      showQuickPick: async (items) => { const want = state.quickPickQueue.shift(); return want === undefined ? undefined : items.find((i) => (i.id ?? i.mode ?? i) === want); },
      showWarningMessage: async (m) => { state.warnings.push(m); return state.warningAnswer; },
      showInformationMessage: async (m) => { state.infos.push(m); return state.infoAnswer; },
      showErrorMessage: async (m) => { state.errors.push(m); },
      get activeTextEditor() { return state.activeTextEditor; },
      get visibleTextEditors() { return state.activeTextEditor ? [state.activeTextEditor] : []; },
      onDidChangeActiveTextEditor: () => disposable,
    },
    workspace: {
      workspaceFolders: [folder],
      getWorkspaceFolder: () => folder,
      registerTextDocumentContentProvider: (scheme, p) => { state.contentProviders.set(scheme, p); return disposable; },
      asRelativePath: (u) => path.relative(opts.root, u.fsPath ?? u),
      onDidChangeWorkspaceFolders: () => disposable,
      applyEdit: async (edit) => { state.edits.push(...edit.ops); return true; },
      getConfiguration: (section) => ({
        get: (k, d) => (state.config.has(`${section}.${k}`) ? state.config.get(`${section}.${k}`) : d),
        update: async (k, v) => { state.config.set(`${section}.${k}`, v); },
      }),
    },
    commands: {
      registerCommand: (id, fn) => { state.commands.set(id, fn); return disposable; },
      executeCommand: async (id, ...args) => { state.executed.push({ id, args }); },
    },
    languages: {
      getDiagnostics: () => state.diagnostics,
      registerInlineCompletionItemProvider: (_sel, p) => { state.inlineProviders.push(p); return disposable; },
    },
  };
  const context = {
    subscriptions: [],
    extensionUri: Uri.file(path.join(__dirname, '..')),
    secrets: {
      get: async (k) => state.secrets.get(k),
      store: async (k, v) => { state.secrets.set(k, v); },
      delete: async (k) => { state.secrets.delete(k); },
    },
  };
  function resolveView() {
    const webview = {
      options: {}, html: '', cspSource: 'vscode-resource:',
      asWebviewUri: (u) => u,
      postMessage: async (m) => { state.messages.push(m); return true; },
      onDidReceiveMessage: (h) => { state.webviewHandler = h; return disposable; },
    };
    const view = { webview, onDidDispose: () => disposable };
    state.viewProvider.resolveWebviewView(view);
    return view;
  }
  function editorFor(file, startLine, endLine) {
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split('\n');
    const offsetAt = (pos) => lines.slice(0, pos.line).reduce((a, l) => a + l.length + 1, 0) + pos.character;
    const sel = { start: { line: startLine, character: 0 }, end: { line: endLine, character: 0 }, active: { line: startLine, character: 0 }, get isEmpty() { return startLine === endLine; } };
    return {
      document: { uri: Uri.file(file), isDirty: false, lineCount: lines.length, getText: () => fs.readFileSync(file, 'utf8'), offsetAt },
      selection: sel,
    };
  }
  return { vscode, context, state, resolveView, editorFor };
}
module.exports = { createFake };
