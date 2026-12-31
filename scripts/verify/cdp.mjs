// Minimal Chrome DevTools Protocol driver for the verification scripts (Node 22+ built-in WebSocket, headless Chrome,
// no dependencies). The game must be served locally first (npm start serves it on port 8000):
//   BASE=http://127.0.0.1:8000 node scripts/verify/<script>.mjs
// CHROME: path to the Chrome binary (default: the macOS install).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const BASE = process.env.BASE || 'http://127.0.0.1:8000';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function launch(name, { port = 9341, w = 800, h = 500 } = {}) {
  const prof = join(tmpdir(), 'cricket-verify', name);
  mkdirSync(prof, { recursive: true });
  const chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', `--window-size=${w},${h}`,
    '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p => p.type === 'page'); } catch { await new Promise(r => setTimeout(r, 200)); }
  }
  if (!page) { chrome.kill(); throw new Error('Chrome did not start'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0;
  const pend = new Map(), logs = [];
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { const [res, rej] = pend.get(m.id); pend.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
    else if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map(a => a.value ?? a.description).join(' '));
    else if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(m.params.exceptionDetails).slice(0, 500));
  });
  const call = (method, params = {}) => new Promise((res, rej) => { const my = ++id; pend.set(my, [res, rej]); ws.send(JSON.stringify({ id: my, method, params })); });
  const c = {
    call, logs,
    async eval(expr) {
      const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 800));
      return r.result.value;
    },
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    close() { try { ws.close(); } catch { /* closed */ } chrome.kill(); },
  };
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable'); await call('Network.setCacheDisabled', { cacheDisabled: true });
  return c;
}

/** Open the character showcase with the batter (body: 'fielder' or null for the built-in one) and wait for its bat model. */
export async function openShowcase(c, body) {
  await c.call('Page.navigate', { url: `${BASE}/?debug=characters&only=0${body ? '&body=' + body : ''}&view=bside` });
  for (let i = 0; i < 150; i++) {
    await c.sleep(200);
    const ok = await c.eval(`(() => { const m = window.__showcase?.cast[0].m; return !!(m && (${body ? 1 : 0} ? m.body?.pads : true) && m.bat?.children.length > 2); })()`).catch(() => false);
    if (ok) break;
  }
  await c.sleep(500);
  await c.eval('__game.frozen = true');
}
