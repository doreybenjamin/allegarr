// Takes the README screenshots from a running `pnpm demo`: `node scripts/demo/screenshots.mjs`. It drives an installed Chrome
// or Edge in headless mode (set BROWSER_PATH if neither is found) and clicks nothing that starts, imports or removes.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WIDTH = 1280;
const HEIGHT = 800;
const out = fileURLToPath(new URL('../../docs/screenshots', import.meta.url));
const [origin, username, password] = readFileSync(new URL('../../.demo/login.txt', import.meta.url), 'utf8').split('\n');

const browser = [
  process.env.BROWSER_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((path) => path && existsSync(path));
if (!browser) throw new Error('No Chrome or Edge found: set BROWSER_PATH.');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const profile = mkdtempSync(join(tmpdir(), 'allegarr-shots-'));
const child = spawn(browser, ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--hide-scrollbars', '--lang=en-US', 'about:blank']);

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(300);
  try {
    target = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page');
  } catch {
    // Not listening yet.
  }
}
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener('open', resolve));
let id = 0;
const pending = new Map();
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  pending.get(message.id)?.(message);
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    pending.set(++id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
const run = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
const go = async (path) => {
  await send('Page.navigate', { url: origin + path });
  await sleep(2000);
};
// Tabs answer to a real pointer press, not to `element.click()`.
const press = async (selector) => {
  const point = await run(`(() => { const r = (${selector}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
};
const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, name), Buffer.from(data, 'base64'));
  console.log(name);
};

try {
  mkdirSync(out, { recursive: true });
  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await go('/');
  const credentials = JSON.stringify(JSON.stringify({ username, password }));
  const status = await run(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:${credentials}}).then((r)=>r.status)`);
  if (status !== 200) throw new Error(`Sign-in refused (${status}): is \`pnpm demo\` running?`);

  for (const [path, name] of [
    ['/', 'dashboard.png'],
    ['/en-cours', 'in-progress.png'],
    ['/remplacements', 'scan-results.png'],
    ['/bibliotheque', 'library.png'],
    ['/completion', 'completion.png'],
    ['/termines', 'history.png'],
    ['/reglages', 'settings.png'],
  ]) {
    await go(path);
    await shot(name);
  }

  // The other half of the Library page.
  await go('/bibliotheque');
  await press(`[...document.querySelectorAll('button, a')].find((b) => b.textContent.trim() === 'Poorly rated')`);
  await sleep(1500);
  await shot('library-rated.png');

  // The releases Completion found for a missing title. They are shown, none is clicked.
  await go('/completion');
  await run(`const open = [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Releases')); open?.scrollIntoView(); window.scrollBy(0, -260); open?.click()`);
  await sleep(1200);
  await shot('completion-releases.png');

  // The qBittorrent form sits below the Radarr and Sonarr ones.
  await go('/reglages');
  await run(`[...document.querySelectorAll('h2, h3')].find((h) => h.textContent.trim() === 'qBittorrent')?.scrollIntoView(); window.scrollBy(0, -90)`);
  await sleep(400);
  await shot('settings-qbittorrent.png');

  // The summary a replacement asks to confirm. It is opened and left there: nothing is confirmed.
  await go('/remplacements');
  await run(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Replace'))?.click()`);
  await sleep(800);
  // The title's header (current file: size, score, quality) at the top, the proposed release and its confirmation below.
  await run(`[...document.querySelectorAll('h2, h3')].find((h) => h.textContent.includes('Tides of Iron'))?.scrollIntoView(); window.scrollBy(0, -72)`);
  await sleep(400);
  await shot('replacement-details.png');
} finally {
  child.kill();
}
process.exit(0);
