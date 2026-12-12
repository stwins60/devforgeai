/** Webview shell. All dynamic content is rendered by media/main.js with DOM APIs (no innerHTML of data). */
export function renderWebviewHtml(o: { cspSource: string; nonce: string; scriptUri: string; styleUri: string }): string {
  const csp = [
    "default-src 'none'",
    `style-src ${o.cspSource}`,
    `script-src 'nonce-${o.nonce}'`,
    `img-src ${o.cspSource} data:`,
    `font-src ${o.cspSource}`,
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${o.styleUri}">
<title>DevForge Mentor</title>
</head>
<body>
<header class="bar" role="toolbar" aria-label="DevForge controls">
  <label class="mode"><span class="sr-only">Assistance mode</span><select id="mode" aria-label="Assistance mode"></select></label>
  <span id="provider" class="muted" title="Provider and model"></span>
</header>
<p id="modeDesc" class="muted small"></p>
<main id="log" aria-live="polite" aria-label="Conversation"></main>
<section id="empty" class="empty">
  <h2>DevForge mentor</h2>
  <p>Ask about this codebase, select code and run <b>DevForge: Explain Selected Code</b>, or review your changes.</p>
  <p class="muted small">Assistance level follows the mode. Ask for more with <b>Hint</b>; ask for a full solution any time.</p>
</section>
<footer class="composer">
  <textarea id="input" rows="3" placeholder="Ask an engineering question…  (Enter to send, Shift+Enter for newline)" aria-label="Question"></textarea>
  <div class="actions">
    <button id="send" class="primary">Ask</button>
    <button id="hint" title="One level more help on the current conversation">Hint</button>
    <button id="verify" title="Short questions to check your understanding">Test me</button>
    <button id="stop" hidden>Stop</button>
    <button id="new" title="New conversation">New</button>
  </div>
</footer>
<script nonce="${o.nonce}" src="${o.scriptUri}"></script>
</body>
</html>`;
}
