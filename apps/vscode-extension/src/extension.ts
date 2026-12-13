import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { MODE_PROFILES, MODES, PROVIDER_PRESETS, ProviderIdSchema, createProvider, providerOverrideNotice, setUserProvider, type ApprovalRequest } from '@devforge/core';
import { MentorController, type EditorHost } from './controller.js';
import { isFromWebview, type ToWebview } from './protocol.js';
import { renderWebviewHtml } from './webview.js';

const SECRET_PREFIX = 'devforge.apiKey.';
const PROPOSED_SCHEME = 'devforge-proposed';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('DevForge');
  const proposed = new Map<string, string>();
  let view: vscode.WebviewView | undefined;
  const pending: ToWebview[] = [];

  const post = (msg: ToWebview) => {
    if (view) void view.webview.postMessage(msg);
    else if (msg.type !== 'busy') pending.push(msg);
  };

  const approver = async (req: ApprovalRequest): Promise<boolean> => {
    const cmd = req.argv.join(' ');
    const detail = `Risk: ${req.classification.risk} — ${req.classification.reason}\nWorking directory: ${req.cwd}\nRuns without a shell; secret-looking environment variables are removed.`;
    if (req.classification.risk === 'high') {
      const typed = await vscode.window.showInputBox({ prompt: `High-risk command: ${cmd}. Type "yes" to approve.`, placeHolder: 'yes', ignoreFocusOut: true });
      return typed?.trim() === 'yes';
    }
    const choice = await vscode.window.showWarningMessage(`DevForge wants to run: ${cmd}`, { modal: true, detail }, 'Run');
    return choice === 'Run';
  };

  const host: EditorHost = {
    workspaceRoot: () => {
      const active = vscode.window.activeTextEditor?.document.uri;
      const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
      return folder?.uri.fsPath;
    },
    post,
    getSecret: async (envName) => context.secrets.get(SECRET_PREFIX + envName),
    ask: async (prompt, placeHolder) => vscode.window.showInputBox({ prompt, placeHolder, ignoreFocusOut: true }),
    info: (m) => void vscode.window.showInformationMessage(m),
    approver,
    log: (line) => output.appendLine(line),
  };
  const controller = new MentorController(host);

  // ---- status bar: current mode, click to switch
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 'devforge.setMode';
  const refreshStatus = async () => {
    try {
      const e = await controller.engine();
      const mode = e.currentMode();
      status.text = `$(mortar-board) DevForge: ${mode}`;
      status.tooltip = `${MODE_PROFILES[mode].description}\nProvider: ${e.config.ai.provider}/${e.config.ai.model}\nClick to switch mode`;
    } catch {
      status.text = '$(mortar-board) DevForge';
      status.tooltip = 'Open a folder to use DevForge';
    }
    status.show();
  };

  // ---- sidebar webview
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'devforge.mentor',
      {
        resolveWebviewView(v) {
          view = v;
          v.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')] };
          const nonce = randomBytes(16).toString('base64');
          v.webview.html = renderWebviewHtml({
            cspSource: v.webview.cspSource,
            nonce,
            scriptUri: v.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'main.js')).toString(),
            styleUri: v.webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'main.css')).toString(),
          });
          v.webview.onDidReceiveMessage(async (raw: unknown) => {
            if (!isFromWebview(raw)) return;
            try {
              switch (raw.type) {
                case 'ready':
                  await controller.pushState();
                  for (const m of pending.splice(0)) void v.webview.postMessage(m);
                  break;
                case 'ask':
                  if (typeof raw.text === 'string' && raw.text.trim()) await controller.ask(raw.text.slice(0, 20000), raw.level);
                  break;
                case 'hint':
                  await controller.hint();
                  break;
                case 'stop':
                  controller.stop();
                  break;
                case 'newChat':
                  controller.newChat();
                  void v.webview.postMessage({ type: 'cleared' } satisfies ToWebview);
                  break;
                case 'setMode':
                  await controller.setMode(raw.mode);
                  await refreshStatus();
                  break;
                case 'verify':
                  await controller.verify();
                  break;
                case 'applyCode':
                  if (typeof raw.code === 'string') await previewAndApply(raw.code);
                  break;
              }
            } catch (e) {
              controller.postError(e);
            }
          });
          v.onDidDispose(() => (view = undefined));
        },
      },
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  );

  // ---- proposed change: diff preview, then explicit approval, then a single undoable edit
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(PROPOSED_SCHEME, { provideTextDocumentContent: (uri) => proposed.get(uri.path) ?? '' }),
  );
  const previewAndApply = async (code: string) => {
    const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === 'file') ?? vscode.window.activeTextEditor;
    if (!editor) return void vscode.window.showWarningMessage('Open the file you want to change, place the cursor (or select the code to replace), then try again.');
    const doc = editor.document;
    const sel = editor.selection;
    const before = doc.getText();
    const after = before.slice(0, doc.offsetAt(sel.start)) + code + before.slice(doc.offsetAt(sel.end));
    const key = `/${Date.now()}/${doc.uri.path.split('/').pop()}`;
    proposed.set(key, after);
    await vscode.commands.executeCommand('vscode.diff', doc.uri, vscode.Uri.from({ scheme: PROPOSED_SCHEME, path: key }), `${doc.uri.path.split('/').pop()} ↔ DevForge proposal`, { preview: true });
    const choice = await vscode.window.showInformationMessage(
      `Apply DevForge's proposed change to ${vscode.workspace.asRelativePath(doc.uri)} (${sel.isEmpty ? 'insert at cursor' : 'replace selection'})?`,
      { modal: true, detail: 'Review the diff first. The change is a single edit you can undo.' },
      'Apply',
    );
    proposed.delete(key);
    if (choice !== 'Apply') return;
    if (doc.getText() !== before) return void vscode.window.showWarningMessage('The file changed since the preview; nothing was applied.');
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, sel, code);
    await vscode.workspace.applyEdit(edit);
    output.appendLine(`applied proposed change to ${vscode.workspace.asRelativePath(doc.uri)} (${code.split('\n').length} lines)`);
  };

  // ---- commands
  const focus = () => vscode.commands.executeCommand('devforge.mentor.focus');
  const selectionRange = (editor: vscode.TextEditor) => {
    const s = editor.selection;
    const end = s.end.character === 0 && s.end.line > s.start.line ? s.end.line : s.end.line + 1;
    return { start: s.start.line + 1, end: Math.max(s.start.line + 1, end) };
  };
  const requireFileEditor = (): vscode.TextEditor | undefined => {
    const e = vscode.window.activeTextEditor;
    if (!e || e.document.uri.scheme !== 'file') {
      void vscode.window.showWarningMessage('DevForge works on files saved in the workspace.');
      return undefined;
    }
    if (e.document.isDirty) void vscode.window.showInformationMessage('DevForge reads the saved file; unsaved edits are not included.');
    return e;
  };

  const reg = (id: string, fn: (...a: unknown[]) => unknown) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  // ---- inline completions (off by default; core allows them only at assistance level 5+)
  const inlineEnabled = () => vscode.workspace.getConfiguration('devforge').get<boolean>('inlineCompletions.enabled', false);
  context.subscriptions.push(
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, {
      async provideInlineCompletionItems(document, position, _ctx, token) {
        if (!inlineEnabled() || document.uri.scheme !== 'file') return [];
        await new Promise((r) => setTimeout(r, 250)); // debounce typing
        if (token.isCancellationRequested) return [];
        const ac = new AbortController();
        token.onCancellationRequested(() => ac.abort());
        const start = new vscode.Position(Math.max(0, position.line - 60), 0);
        const end = new vscode.Position(Math.min(document.lineCount - 1, position.line + 20), 10_000);
        try {
          const text = await controller.complete(
            document.uri.fsPath,
            document.getText(new vscode.Range(start, position)),
            document.getText(new vscode.Range(position, end)),
            ac.signal,
          );
          return text ? [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))] : [];
        } catch (err) {
          output.appendLine(`inline completion failed: ${(err as Error).message}`);
          return [];
        }
      },
    }),
  );
  reg('devforge.toggleInlineCompletions', async () => {
    const next = !inlineEnabled();
    await vscode.workspace.getConfiguration('devforge').update('inlineCompletions.enabled', next, vscode.ConfigurationTarget.Global);
    void vscode.window.showInformationMessage(
      next ? 'DevForge inline completions on. They appear only in pair or production mode (assistance level 5+).' : 'DevForge inline completions off.',
    );
  });
  reg('devforge.focus', focus);
  reg('devforge.newChat', () => {
    controller.newChat();
    post({ type: 'cleared' });
  });
  reg('devforge.explainSelection', async () => {
    const e = requireFileEditor();
    if (!e) return;
    await focus();
    await controller.explainRange(e.document.uri.fsPath, selectionRange(e));
  });
  reg('devforge.reviewSelection', async () => {
    const e = requireFileEditor();
    if (!e) return;
    await focus();
    await controller.reviewRange(e.document.uri.fsPath, selectionRange(e));
  });
  reg('devforge.explainError', async () => {
    const e = requireFileEditor();
    if (!e) return;
    const line = e.selection.active.line;
    const diags = vscode.languages
      .getDiagnostics(e.document.uri)
      .filter((d) => d.range.start.line <= line && d.range.end.line >= line)
      .concat(vscode.languages.getDiagnostics(e.document.uri).filter((d) => Math.abs(d.range.start.line - line) <= 3))
      .filter((d, i, all) => all.indexOf(d) === i)
      .slice(0, 5);
    if (!diags.length) return void vscode.window.showInformationMessage('No diagnostics near the cursor.');
    await focus();
    const msgs = diags.map((d) => `${['Error', 'Warning', 'Info', 'Hint'][d.severity]} line ${d.range.start.line + 1}${d.source ? ` [${d.source}]` : ''}: ${d.message}`);
    await controller.explainError(e.document.uri.fsPath, line + 1, msgs, { start: Math.max(1, line - 25), end: Math.min(e.document.lineCount, line + 26) });
  });
  reg('devforge.hint', async () => {
    await focus();
    await controller.hint();
  });
  reg('devforge.reviewChanges', async () => {
    await focus();
    await controller.review({ kind: 'working' });
  });
  reg('devforge.reviewStaged', async () => {
    await focus();
    await controller.review({ kind: 'staged' });
  });
  reg('devforge.verify', async () => {
    await focus();
    await controller.verify();
  });
  reg('devforge.setMode', async () => {
    let current = '';
    try {
      current = (await controller.engine()).currentMode();
    } catch {
      /* no folder */
    }
    const pick = await vscode.window.showQuickPick(
      MODES.map((m) => ({ label: m === current ? `$(check) ${m}` : m, mode: m, description: `level ${MODE_PROFILES[m].defaultLevel}–${MODE_PROFILES[m].maxLevel}`, detail: MODE_PROFILES[m].description })),
      { placeHolder: 'DevForge assistance mode for this project (shared with the CLI)' },
    );
    if (!pick) return;
    try {
      await controller.setMode(pick.mode);
      await refreshStatus();
    } catch (e) {
      void vscode.window.showErrorMessage(`DevForge: ${(e as Error).message}`);
    }
  });
  reg('devforge.runTests', async () => {
    output.show(true);
    try {
      const r = await controller.runValidation();
      if (r) void vscode.window.showInformationMessage(`DevForge: validation ${r.exitCode === 0 ? 'passed' : `failed (exit ${r.exitCode})`}.`);
    } catch (e) {
      void vscode.window.showErrorMessage(`DevForge: ${(e as Error).message}`);
    }
  });
  reg('devforge.previewContext', async () => {
    const q = await vscode.window.showInputBox({ prompt: 'Question to preview context for (nothing is sent)' });
    if (!q) return;
    try {
      output.appendLine(await controller.contextPreview(q));
      output.show(true);
    } catch (e) {
      void vscode.window.showErrorMessage(`DevForge: ${(e as Error).message}`);
    }
  });
  /** Store (or with an empty value, remove) a key in VS Code SecretStorage. Returns false if cancelled. */
  const promptForKey = async (name: string): Promise<boolean> => {
    const value = await vscode.window.showInputBox({ prompt: `Value for ${name} (stored in your OS keychain via VS Code SecretStorage, never in files)`, password: true, ignoreFocusOut: true });
    if (value === undefined) return false;
    if (value === '') await context.secrets.delete(SECRET_PREFIX + name);
    else await context.secrets.store(SECRET_PREFIX + name, value);
    void vscode.window.showInformationMessage(value ? `DevForge: ${name} saved to secure storage.` : `DevForge: ${name} removed.`);
    return true;
  };

  reg('devforge.selectProvider', async () => {
    let current;
    let root: string;
    try {
      const engine = await controller.engine();
      current = engine.config;
      root = engine.workspace.root;
    } catch (e) {
      void vscode.window.showErrorMessage(`DevForge: ${(e as Error).message}`);
      return;
    }
    const items = ProviderIdSchema.options.map((id) => {
      const p = PROVIDER_PRESETS[id];
      return { id, label: p.label, description: id === current.ai.provider ? `${id} · current` : id, detail: p.requiresKey ? `Key: ${p.keyEnv}` : 'No key needed' };
    });
    const picked = await vscode.window.showQuickPick(items, { placeHolder: `Provider (current: ${current.ai.provider}/${current.ai.model})`, ignoreFocusOut: true });
    if (!picked) return;
    const id = picked.id;
    const preset = PROVIDER_PRESETS[id];
    const same = id === current.ai.provider;

    let baseUrl: string | undefined = same ? current.ai.baseUrl : undefined;
    if (preset.requiresBaseUrl) {
      baseUrl = await vscode.window.showInputBox({ prompt: `${preset.label} endpoint URL`, placeHolder: preset.baseUrlExample, value: baseUrl ?? '', ignoreFocusOut: true });
      if (!baseUrl) return;
    }
    const keyEnv = same ? current.ai.apiKeyEnv : preset.keyEnv;
    let key = process.env[keyEnv] ?? (await context.secrets.get(SECRET_PREFIX + keyEnv));
    if (preset.requiresKey && !key) {
      const choice = await vscode.window.showWarningMessage(`${keyEnv} is not set. Add it now?`, 'Add key', 'Skip');
      if (choice === 'Add key' && (await promptForKey(keyEnv))) key = await context.secrets.get(SECRET_PREFIX + keyEnv);
    }

    // Offer the provider's real model list when we can reach it; otherwise type one in.
    let model: string | undefined;
    if (id !== 'mock') {
      let ids: string[] = [];
      try {
        const p = createProvider({ ...current, ai: { ...current.ai, provider: id, model: 'listing-models', baseUrl, apiKeyEnv: keyEnv } }, { ...process.env, ...(key ? { [keyEnv]: key } : {}) });
        ids = p.listModels ? (await p.listModels()).map((m) => m.id) : [];
      } catch (e) {
        output.appendLine(`Could not list ${id} models: ${(e as Error).message}`);
      }
      const manual = 'Enter a model id…';
      const choice = ids.length
        ? await vscode.window.showQuickPick([...ids, manual], { placeHolder: `${preset.label} model (${ids.length} available to your key)`, ignoreFocusOut: true })
        : manual;
      if (!choice) return;
      model =
        choice === manual
          ? await vscode.window.showInputBox({ prompt: id === 'azure' ? 'Azure deployment name' : `${preset.label} model id`, placeHolder: preset.modelExample, value: same ? current.ai.model : preset.defaultModel ?? '', ignoreFocusOut: true })
          : choice;
      if (!model) return;
    }
    try {
      const r = setUserProvider({ provider: id, model, baseUrl, ...(same && current.ai.apiKeyEnv !== preset.keyEnv ? { apiKeyEnv: current.ai.apiKeyEnv } : {}) });
      const notice = providerOverrideNotice(root, r.ai);
      if (notice) void vscode.window.showWarningMessage(`DevForge: ${notice}`);
      else void vscode.window.showInformationMessage(`DevForge: now using ${r.ai.provider}/${r.ai.model}.`);
    } catch (e) {
      void vscode.window.showErrorMessage(`DevForge: ${(e as Error).message}`);
      return;
    }
    await controller.pushState();
    await refreshStatus();
  });

  reg('devforge.setApiKey', async () => {
    const known = [...new Set(ProviderIdSchema.options.filter((id) => PROVIDER_PRESETS[id].requiresKey).map((id) => PROVIDER_PRESETS[id].keyEnv))];
    const env = await vscode.window.showQuickPick([...known, 'Other…'], { placeHolder: 'Which key? (matches ai.api_key_env in your DevForge config)' });
    if (!env) return;
    const name = env === 'Other…' ? await vscode.window.showInputBox({ prompt: 'Environment variable name', validateInput: (v) => (/^[A-Z_][A-Z0-9_]*$/.test(v) ? undefined : 'UPPER_SNAKE_CASE name') }) : env;
    if (!name) return;
    if (!(await promptForKey(name))) return;
    await controller.pushState();
  });

  context.subscriptions.push(
    status,
    output,
    vscode.window.onDidChangeActiveTextEditor(() => void refreshStatus()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void refreshStatus()),
  );
  void refreshStatus();
}

export function deactivate(): void {
  /* nothing to clean up beyond disposables */
}
