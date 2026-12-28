/**
 * tests/browser_real_test.mjs
 * Executa testes funcionais e benchmark REAL dentro do Google Chrome (OPFS + Web Workers + WebCrypto)
 * usando Chrome DevTools Protocol (CDP) via WebSocket nativo do Node — zero dependências externas.
 *
 * Rodar: node tests/browser_real_test.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
};

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('Nenhum Chrome ou Edge encontrado neste sistema.');
}

// ── Templates falsos de wrapper e guard para testar todo o fluxo no navegador ──
const FAKE_WRAPPER = (() => {
  const t = Buffer.alloc(4096);
  t.set([0x7f, 0x45, 0x4c, 0x46]);
  let p = 200;
  const mark = (m, extra) => { t.write(m, p, 'latin1'); p += m.length + extra; };
  mark('RAIDENBOOT', 40);
  mark('RAIDENCREDIT', 256);
  mark('RAIDENHASH1', 2 + 40 * 2);
  mark('RAIDENMEDIA', 16);
  mark('RAIDENFAIL', 256);
  mark('RAIDENCAPS', 1);
  t[t.indexOf('RAIDENCAPS') + 10] = 1;
  return t;
})();

const FAKE_GUARD = (() => {
  const b = Buffer.alloc(0x80 + 0x1000);
  b.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1, 0], 0);
  b.writeUInt16LE(2, 16);          // ET_EXEC
  b.writeUInt16LE(8, 18);          // EM_MIPS
  b.writeUInt32LE(1, 20);          // EV_CURRENT
  b.writeUInt32LE(0x01D00000, 24); // e_entry
  b.writeUInt32LE(52, 28);         // e_phoff
  b.writeUInt16LE(52, 40);         // e_ehsize
  b.writeUInt16LE(32, 42);         // e_phentsize
  b.writeUInt16LE(1, 44);          // e_phnum
  b.writeUInt32LE(1, 52);          // PT_LOAD
  b.writeUInt32LE(0x80, 56);       // p_offset
  b.writeUInt32LE(0x01D00000, 60); // p_vaddr
  b.writeUInt32LE(0x01D00000, 64); // p_paddr
  b.writeUInt32LE(0x1000, 68);     // p_filesz
  b.writeUInt32LE(0x2000, 72);     // p_memsz
  b.writeUInt32LE(7, 76);          // PF_R|W|X
  b.writeUInt32LE(64, 80);         // p_align
  let p = 0x80 + 0x100;
  const mark = (m, extra) => { b.write(m, p, 'latin1'); p += m.length + extra; };
  mark('RAIDENGRD1', 16);
  mark('RAIDENSEC1', 4 + 8 * 40);
  mark('RAIDENCRDT', 256);
  mark('RAIDENFAIL', 256);
  mark('RAIDENMOK1', 16);
  mark('RAIDENMFL1', 16);
  mark('RAIDENGCP1', 1);
  return b;
})();

// ── Extração dos trechos reais de raiden_patcher.js (mesma lógica do rpt_browser_test.mjs) ──
const patcherSrc = fs.readFileSync(path.join(ROOT, 'scripts/raiden_patcher.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => {
  const a = patcherSrc.indexOf(from);
  const b = patcherSrc.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`marcador não encontrado em raiden_patcher.js: ${from} / ${to}`);
  return patcherSrc.slice(a, b);
};
const snippetBody =
  cut('// Interpreta o XML do patch', 'async function loadPatchMetadata') + '\n' +
  cut('class ByteStream', '// ═══════════════════════════════════════════════════════\n// UTILITÁRIOS');
const postBody = cut('// Seções opcionais do manifesto', 'function renderPatchSummary');

const BIG_MB = Number(process.env.BENCH_BIG_MB || 48);
let wrapperOn = true;
let guardOn = true;

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://localhost');
      const p = decodeURIComponent(u.pathname);
      if (p === '/__blank') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><meta charset="utf-8"><title>Raiden Browser Test</title>');
      }
      if (p === '/__snippet.mjs') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
        return res.end(
          `import { normalizeOps, createPayloadFile, parseRelPath, RPT_PAYLOAD_PREFIX, LIMITS } from '/scripts/IUP/rpt_ops.js';\n` +
          `const MAX_MANIFEST_BYTES = 4*1024*1024, MAX_ENTRIES = 20000;\n${snippetBody}\n` +
          `export { parseManifestXml, countOps, extractPatchPayload, ByteStream };`
        );
      }
      if (p === '/__post.mjs') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
        return res.end(
          `import { parseRelPath, RPT_PAYLOAD_PREFIX } from '/scripts/IUP/rpt_ops.js';\n` +
          `import { sha256Blob } from '/scripts/IUP/rpt_sha256.js';\n` +
          `import * as ISOMETA from '/scripts/raiden_isometa.js';\n${postBody}\n` +
          `export { parsePostSections, applyPostProcess };`
        );
      }
      if (p === '/scripts/raiden_wrapper.elf') {
        if (!wrapperOn) { res.writeHead(404); return res.end('nf'); }
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(FAKE_WRAPPER);
      }
      if (p === '/scripts/raiden_guard.elf') {
        if (!guardOn) { res.writeHead(404); return res.end('nf'); }
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(FAKE_GUARD);
      }
      const f = path.join(ROOT, p === '/' ? 'index.html' : p);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        res.writeHead(404);
        return res.end('nf');
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ── Cliente CDP minimalista sobre WebSocket nativo ──
class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.listeners = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method) {
        const arr = this.listeners.get(msg.method);
        if (arr) for (const fn of arr) fn(msg.params);
      }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, { awaitPromise = true } = {}) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      const desc = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'Runtime error';
      throw new Error(desc);
    }
    return r.result?.value;
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

async function launchChrome(exePath, userDataDir) {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-gpu-sandbox',
    '--no-sandbox',
    'about:blank',
  ];
  const proc = spawn(exePath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Timeout esperando DevTools WebSocket:\n' + stderr)), 20000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome encerrou cedo (code ${code}):\n${stderr}`));
    });
  });
  const port = new URL(wsUrl).port;
  return { proc, port };
}

async function newPage(port, base) {
  const resp = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(base + '/__blank')}`, { method: 'PUT' });
  const info = await resp.json();
  const cdp = new CdpClient(info.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  const errors = [];
  const consoleErrs = [];
  cdp.on('Runtime.exceptionThrown', (p) => {
    errors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      consoleErrs.push((p.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
    }
  });
  return { cdp, id: info.id, errors, consoleErrs };
}

async function waitForLoad(cdp, url) {
  let loaded = false;
  const p = new Promise((res) => {
    cdp.on('Page.loadEventFired', () => { if (!loaded) { loaded = true; res(); } });
  });
  await cdp.send('Page.navigate', { url });
  await Promise.race([p, new Promise((r) => setTimeout(r, 15000))]);
}

async function closePage(port, page) {
  page.cdp.close();
  try { await fetch(`http://127.0.0.1:${port}/json/close/${page.id}`); } catch (_) {}
}

// ═══════════════════════════════════════════════════════════════════════════
// EXECUÇÃO PRINCIPAL
// ═══════════════════════════════════════════════════════════════════════════

const chromeExe = findBrowser();
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'raiden-chrome-'));
const server = await startServer();
const base = `http://127.0.0.1:${server.address().port}`;
let proc = null;
let failed = 0;

const check = (cond, okMsg, badMsg) => {
  if (cond) console.log('  ok  ' + okMsg);
  else { failed++; console.log('  FALHOU ' + (badMsg || okMsg)); }
};

try {
  console.log(`Navegador: ${chromeExe}`);
  console.log(`Servidor:  ${base}\n`);

  const launched = await launchChrome(chromeExe, userDataDir);
  proc = launched.proc;
  const port = launched.port;

  // ── 1) Suíte rpt_browser_inpage.mjs (OPFS real + CompressionStream + VCDIFF 40 MB + Ciclo Criar→Aplicar) ──
  console.log('=== [1/4] Suíte rpt_browser_inpage.mjs (Chrome + OPFS real) ===');
  {
    const page = await newPage(port, base);
    await waitForLoad(page.cdp, base + '/__blank');
    const results = await page.cdp.eval(`(async () => {
      const { runAll } = await import(${JSON.stringify(base + '/tests/rpt_browser_inpage.mjs')});
      return await runAll(
        ${JSON.stringify(base + '/__snippet.mjs')},
        ${JSON.stringify(base + '/scripts/IUP/rpt_ops.js')},
        ${JSON.stringify(base + '/scripts/IUP/rpt_sha256.js')},
        ${JSON.stringify(base + '/scripts/IUP/rpt_builder.js')}
      );
    })()`);
    for (const r of results) {
      check(r.ok, r.name, `${r.name}\n     ${String(r.err || '').split('\n').slice(0, 4).join('\n     ')}`);
    }
    check(page.errors.length === 0, 'sem exceções não tratadas na página', 'exceções: ' + page.errors.join(' | '));
    await closePage(port, page);
  }

  // ── 2) Suíte rpt_post_inpage.mjs (<IsoMeta>, <Credits>, <Media>, .PSS, sem wrapper 404) ──
  console.log('\n=== [2/4] Suíte rpt_post_inpage.mjs (Chrome + OPFS real) ===');
  {
    const page = await newPage(port, base);
    await waitForLoad(page.cdp, base + '/__blank');
    const U = JSON.stringify({
      post: base + '/__post.mjs',
      builder: base + '/scripts/IUP/rpt_builder.js',
      isometa: base + '/scripts/raiden_isometa.js',
      iso: base + '/scripts/IUP/iso9660.js',
      wrapperUrl: base + '/scripts/raiden_wrapper.elf',
    });
    const postRes = await page.cdp.eval(`(async () => {
      const { runPost } = await import(${JSON.stringify(base + '/tests/rpt_post_inpage.mjs')});
      return await runPost(${U});
    })()`);
    for (const r of postRes) {
      check(r.ok, r.name, `${r.name}\n     ${String(r.err || '').split('\n').slice(0, 4).join('\n     ')}`);
    }
    wrapperOn = false;
    const nw = await page.cdp.eval(`(async () => {
      const { runPostNoWrapper } = await import(${JSON.stringify(base + '/tests/rpt_post_inpage.mjs')});
      return await runPostNoWrapper(${U});
    })()`).finally(() => { wrapperOn = true; });
    check(
      nw.unchanged && nw.notes.length === 1 && /ignorados/.test(nw.notes[0]),
      'sem wrapper (404): créditos ignorados com aviso e ISO intacta',
      'nw=' + JSON.stringify(nw)
    );
    await closePage(port, page);
  }

  // ── 3) Carregamento real da página /raiden_patcher.html e verificação da UI ──
  console.log('\n=== [3/4] Página real /raiden_patcher.html (UI + módulos locais) ===');
  {
    const page = await newPage(port, base);
    // Bloqueia apenas domínios externos de terceiros via Fetch domain para testar offline/isolado
    await page.cdp.send('Fetch.enable', {
      patterns: [{ urlPattern: 'https://*' }, { urlPattern: 'http://*' }],
    });
    page.cdp.on('Fetch.requestPaused', async (ev) => {
      const u = ev.request.url;
      if (u.startsWith(base)) {
        try { await page.cdp.send('Fetch.continueRequest', { requestId: ev.requestId }); } catch (_) {}
        return;
      }
      if (/forge/.test(u)) {
        try { await page.cdp.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from('window.forge={cipher:{},pkcs5:{},md:{},util:{}};').toString('base64') }); } catch (_) {}
        return;
      }
      if (/w3data/.test(u)) {
        try { await page.cdp.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from('function w3IncludeHTML(){}').toString('base64') }); } catch (_) {}
        return;
      }
      if (/jquery/.test(u)) {
        try { await page.cdp.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from('window.$=window.jQuery=function(){return{on(){},ready(f){},css(){return this}}};').toString('base64') }); } catch (_) {}
        return;
      }
      if (/firebase|gstatic|googleapis/.test(u)) {
        const stub = 'export const initializeApp=()=>({}),getFirestore=()=>null,getAuth=()=>null,getMessaging=()=>null,doc=()=>null,getDoc=async()=>({exists:()=>false}),setDoc=async()=>{},updateDoc=async()=>{},increment=()=>0,serverTimestamp=()=>0,GoogleAuthProvider=class{},signInWithPopup=async()=>({}),signOut=async()=>{},onAuthStateChanged=()=>()=>{},collection=()=>null,getDocs=async()=>({docs:[],forEach(){}}),query=()=>null,where=()=>null,orderBy=()=>null,limit=()=>null,addDoc=async()=>({}),deleteDoc=async()=>{},onSnapshot=()=>()=>{},getToken=async()=>null,onMessage=()=>{},isSupported=async()=>false;';
        try { await page.cdp.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from(stub).toString('base64') }); } catch (_) {}
        return;
      }
      try { await page.cdp.send('Fetch.failRequest', { requestId: ev.requestId, errorReason: 'Aborted' }); } catch (_) {}
    });

    await waitForLoad(page.cdp, base + '/raiden_patcher.html');
    await page.cdp.eval(`(async () => {
      for (let i = 0; i < 40; i++) {
        if (document.getElementById('cr-guard-template-status')?.textContent) break;
        await new Promise(r => setTimeout(r, 100));
      }
    })()`);

    const ui = await page.cdp.eval(`(() => {
      const has = (id) => !!document.getElementById(id);
      const tabCreate = document.getElementById('tab-create');
      const tabApply = document.getElementById('tab-apply');
      tabCreate.click();
      const creatorShown = getComputedStyle(document.getElementById('creator-section')).display !== 'none';
      const guardBox = has('cr-guard-box');
      const guardStatus = document.getElementById('cr-guard-template-status')?.textContent || '';
      const metaFields = document.querySelectorAll('#cr-meta-fields input').length;
      tabApply.click();
      const stepperShown = getComputedStyle(document.getElementById('rp-stepper')).display !== 'none';
      const applyDisabled = document.getElementById('btn-apply-patch')?.disabled;
      return {
        hasGuardBox: guardBox,
        hasMetaBox: has('cr-meta-box'),
        hasCreditsBox: has('cr-credits-box'),
        hasLockBox: has('cr-lock-box'),
        hasConsent: has('chk-legal-consent'),
        creatorShown,
        stepperShown,
        applyDisabled,
        metaFields,
        guardStatus,
      };
    })()`);

    check(ui.hasGuardBox && ui.hasMetaBox && ui.hasCreditsBox && ui.hasLockBox && ui.hasConsent, 'todos os painéis existem no DOM', JSON.stringify(ui));
    check(ui.creatorShown && ui.stepperShown, 'alternância entre abas Aplicar / Criar funciona', JSON.stringify(ui));
    check(ui.applyDisabled === true, 'botão Aplicar inicia desabilitado até consentimento', JSON.stringify(ui));
    check(ui.metaFields === 9, '9 campos ISO9660 renderizados em #cr-meta-fields', 'metaFields=' + ui.metaFields);
    check(/raiden_guard\.elf disponível/.test(ui.guardStatus), 'status do raiden_guard.elf detectado corretamente: ' + ui.guardStatus.slice(0, 70), ui.guardStatus);

    const localErrs = [...page.errors, ...page.consoleErrs].filter((m) =>
      /rpt_|raiden_|iso9660|patch_worker|crypto_stuff|does not provide an export|is not defined|before initialization|SyntaxError|TypeError|ReferenceError/.test(m)
    );
    check(localErrs.length === 0, 'zero erros nos módulos JS locais ao carregar raiden_patcher.html', localErrs.join('\n     '));
    await closePage(port, page);
  }

  // ── 4) Benchmark REAL no Chrome (ISO ~112 MB em OPFS + Web Workers + WebCrypto + single-pass MIPS guard) ──
  console.log('\n=== [4/4] Benchmark REAL no Chrome (~112 MB ISO em OPFS) ===');
  {
    const page = await newPage(port, base);
    await waitForLoad(page.cdp, base + '/__blank');

    const bench = await page.cdp.eval(`(async () => {
      const { ISO9660 } = await import('/scripts/IUP/iso9660.js');
      const { analyzeTrees, assemblePlainRptToSink } = await import('/scripts/IUP/rpt_builder.js');
      const { listFiles } = await import('/scripts/IUP/rpt_builder.js');
      const { applyOps, cleanupWorkDir } = await import('/scripts/IUP/rpt_ops.js');
      const { createEncryptSink, createDecryptStream, decryptPrefixBytes } = await import('/scripts/IUP/crypto_stuff.js');
      const GUARD = await import('/scripts/raiden_mips_guard.js');
      const { parseManifestXml, parsePostSections, extractPatchPayload } = await import('/__snippet.mjs').then(async (s) => {
        const p = await import('/__post.mjs');
        return { ...s, ...p };
      });
      const { RPT_PASSWORD } = await import('/scripts/IUP/rpt_config.js');
      const { sha256Blob } = await import('/scripts/IUP/rpt_sha256.js');

      const root = await navigator.storage.getDirectory();
      const benchDir = await root.getDirectoryHandle('raiden_bench_' + Date.now(), { create: true });

      // Helpers determinísticos rápidos (xorshift32 — muito mais rápido que getRandomValues para 112 MB)
      const fillPseudo = (n, seed = 0x12345678) => {
        const u8 = new Uint8Array(n);
        const u32 = new Uint32Array(u8.buffer, 0, n >>> 2);
        let x = seed >>> 0;
        for (let i = 0; i < u32.length; i++) {
          x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
          u32[i] = x >>> 0;
        }
        return u8;
      };
      const makeGameElf = () => {
        const b = new Uint8Array(0x80 + 0x4000);
        const dv = new DataView(b.buffer);
        b.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1, 0], 0);
        dv.setUint16(16, 2, true);
        dv.setUint16(18, 8, true);
        dv.setUint32(20, 1, true);
        dv.setUint32(24, 0x00100100, true);
        dv.setUint32(28, 52, true);
        dv.setUint16(40, 52, true);
        dv.setUint16(42, 32, true);
        dv.setUint16(44, 1, true);
        dv.setUint32(52, 1, true);
        dv.setUint32(56, 0x80, true);
        dv.setUint32(60, 0x00100000, true);
        dv.setUint32(64, 0x00100000, true);
        dv.setUint32(68, 0x4000, true);
        dv.setUint32(72, 0x8000, true);
        dv.setUint32(76, 7, true);
        dv.setUint32(80, 64, true);
        dv.setUint32(0x180, 0x27BDFFF0, true);
        return b;
      };
      const put = async (dir, path, bytes) => {
        const parts = path.split('/');
        let d = dir;
        for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
        const fh = await d.getFileHandle(parts.at(-1), { create: true });
        const w = await fh.createWritable();
        await w.write(bytes);
        await w.close();
      };

      const MB = 1024 * 1024;
      const tSetup0 = performance.now();
      const origSrc = await benchDir.getDirectoryHandle('orig_src', { create: true });
      const modSrc = await benchDir.getDirectoryHandle('mod_src', { create: true });

      const cnf = new TextEncoder().encode('BOOT2 = cdrom0:\\\\SLUS_214.19;1\\r\\nVER = 1.00\\r\\nVMODE = NTSC\\r\\n');
      const elfOrig = makeGameElf();
      const elfMod = elfOrig.slice(); elfMod[0x200] ^= 0x55; elfMod[0x201] ^= 0xAA;
      const bigAfs = fillPseudo(48 * MB, 0x11111111); // 48 MB idêntico
      const introOrig = fillPseudo(${BIG_MB} * MB, 0x22222222); // arquivo grande editado no meio
      const introMod = introOrig.slice();
      introMod.set(new TextEncoder().encode('LEGENDA_PT_BR_CHROME_BENCH'), 24 * MB);
      const creditsTxt = new TextEncoder().encode('Traduzido por BitMundo.net — benchmark Chrome real');

      await put(origSrc, 'SYSTEM.CNF', cnf);
      await put(origSrc, 'SLUS_214.19', elfOrig);
      await put(origSrc, 'DATA/BIG.AFS', bigAfs);
      await put(origSrc, 'MOVIE/INTRO.PSS', introOrig);

      await put(modSrc, 'SYSTEM.CNF', cnf);
      await put(modSrc, 'SLUS_214.19', elfMod);
      await put(modSrc, 'DATA/BIG.AFS', bigAfs);
      await put(modSrc, 'MOVIE/INTRO.PSS', introMod);
      await put(modSrc, 'DATA/CREDITS.TXT', creditsTxt);

      // 8 arquivos variados (2 MB cada = 16 MB) para exercitar o pool de Web Workers em paralelo
      const modPayloads = new Map();
      for (let i = 1; i <= 8; i++) {
        const a = fillPseudo(2 * MB, 0x33330000 + i);
        const b = a.slice();
        if (i % 2 === 0) {
          b[1000] ^= 0xff; // inject
        } else {
          // edição maior (> 4 KB) → delta
          for (let k = 0; k < 6000; k++) b[50000 + k] ^= 0x5a;
        }
        await put(origSrc, \`DATA/MOD\${i}.BIN\`, a);
        await put(modSrc, \`DATA/MOD\${i}.BIN\`, b);
        modPayloads.set(\`DATA/MOD\${i}.BIN\`, b);
      }

      const origIsoFh = await benchDir.getFileHandle('orig.iso', { create: true });
      const modIsoFh = await benchDir.getFileHandle('mod.iso', { create: true });
      await ISO9660.BuildISO(origSrc, await origIsoFh.createWritable(), { volumeLabel: 'ORIG_PS2' });
      await ISO9660.BuildISO(modSrc, await modIsoFh.createWritable(), { volumeLabel: 'MOD_PS2' });
      const origIso = await origIsoFh.getFile();
      const modIso = await modIsoFh.getFile();
      const isoMB = origIso.size / MB;
      const setupMs = performance.now() - tSetup0;

      // 1) MD5 via Web Worker real (/scripts/md5_worker.js)
      const md5Res = await new Promise((resolve, reject) => {
        const t0 = performance.now();
        const w = new Worker('/scripts/md5_worker.js', { type: 'module' });
        w.onmessage = (e) => {
          if (e.data.type === 'result') {
            w.terminate();
            resolve({ md5: e.data.md5, ms: performance.now() - t0 });
          } else if (e.data.type === 'error') {
            w.terminate();
            reject(new Error(e.data.message));
          }
        };
        w.onerror = (err) => { w.terminate(); reject(new Error(err.message || 'md5_worker error')); };
        w.postMessage({ file: origIso });
      });

      // Monitor de responsividade da thread principal (maior stall do event loop)
      const measureStall = () => {
        let maxGap = 0;
        let last = performance.now();
        let active = true;
        const tick = () => {
          const now = performance.now();
          const gap = now - last;
          if (gap > maxGap) maxGap = gap;
          last = now;
          if (active) setTimeout(tick, 10);
        };
        setTimeout(tick, 10);
        return () => { active = false; return maxGap; };
      };

      // 2a) analyzeTrees COM pool de Web Workers (sobre MontarPastaVirtual!)
      const origVfs = await ISO9660.MontarPastaVirtual(origIso);
      const modVfs = await ISO9660.MontarPastaVirtual(modIso);
      const origFiles = await listFiles(origVfs);
      const modFiles = await listFiles(modVfs);

      const payWorkerDir = await benchDir.getDirectoryHandle('pay_w', { create: true });
      const stopStallW = measureStall();
      const tW0 = performance.now();
      const resW = await analyzeTrees({ origFiles, modFiles, payloadDir: payWorkerDir, useWorkers: true });
      const analyzeWorkerMs = performance.now() - tW0;
      const stallWorkerMs = stopStallW();

      // 2b) analyzeTrees SEM Web Workers (para comparação real no navegador!)
      const paySeqDir = await benchDir.getDirectoryHandle('pay_s', { create: true });
      const stopStallS = measureStall();
      const tS0 = performance.now();
      const resS = await analyzeTrees({ origFiles, modFiles, payloadDir: paySeqDir, useWorkers: false });
      const analyzeSeqMs = performance.now() - tS0;
      const stallSeqMs = stopStallS();

      // 3) Workers de novo, com cache de disco quente (separa efeito de cache de problema real)
      const payW2Dir = await benchDir.getDirectoryHandle('pay_w2', { create: true });
      const stopStallW2 = measureStall();
      const tW2 = performance.now();
      await analyzeTrees({ origFiles, modFiles, payloadDir: payW2Dir, useWorkers: true });
      const analyzeWorker2Ms = performance.now() - tW2;
      const stallWorker2Ms = stopStallW2();

      // 3) Montagem + Criptografia streaming direto no OPFS (WebCrypto AES-256-CBC)
      const rptFh = await benchDir.getFileHandle('bench.rpt', { create: true });
      const meta = {
        gameName: 'BenchPS2',
        version: '1.0',
        author: 'BitMundo',
        targetMd5: md5Res.md5,
        desc: 'Benchmark real no Chrome com OPFS e trava MIPS',
        isoMeta: { volumeId: 'RAIDEN_BENCH', publisherId: 'BitMundo' },
        failText: 'ISO adulterada ou revendida!',
        sectorGuard: { enabled: true, checkPvd: true, checkUdfPvd: true, checkSystemCnf: true },
      };
      const tEnc0 = performance.now();
      const encSink = await createEncryptSink(RPT_PASSWORD, rptFh);
      await assemblePlainRptToSink({ ops: resW.ops, meta, payloadDir: payWorkerDir, sink: encSink });
      const encMs = performance.now() - tEnc0;
      const rptFile = await rptFh.getFile();

      // 4) Preview instantâneo do .rpt (decryptPrefixBytes 64 KB)
      const tPrev0 = performance.now();
      const takeLen = Math.min(rptFile.size, 65536);
      const prefBuf = new Uint8Array(await rptFile.slice(0, Math.floor(takeLen / 16) * 16).arrayBuffer());
      const prefDec = await decryptPrefixBytes(RPT_PASSWORD, prefBuf, takeLen >= rptFile.size);
      const prevMs = performance.now() - tPrev0;
      const prefMagic = new TextDecoder().decode(prefDec.slice(0, 4));

      // 5) Aplicar patch COMPLETO em streaming + single-pass BuildISO + injeção MIPS guard
      const applyTmp = await benchDir.getDirectoryHandle('apply_tmp', { create: true });
      const outIsoFh = await benchDir.getFileHandle('patched.iso', { create: true });
      const tApp0 = performance.now();

      const tDec0 = performance.now();
      const decStream = createDecryptStream(RPT_PASSWORD, rptFile);
      const { xml, payloadMap } = await extractPatchPayload(decStream, applyTmp, { useRamPayloads: true });
      const { ops } = parseManifestXml(xml);
      const post = parsePostSections(xml);
      const decExtractMs = performance.now() - tDec0;

      const gTpl = await GUARD.fetchGuardTemplate();
      let injected = null, bootNode = null, applyOpsMs = 0, buildIsoMs = 0, tBuildStart = 0;

      await ISO9660.PatchISO(origIso, applyTmp, await outIsoFh.createWritable(), {
        isoMeta: post.isoMeta,
        beforeBuild: async (patchDir) => {
          const tOps0 = performance.now();
          const payloadRoot = await applyTmp.getDirectoryHandle('patch_ops', { create: true });
          await applyOps({ ops, filesRoot: patchDir, payloadRoot, payloadMap });
          applyOpsMs = performance.now() - tOps0;
          tBuildStart = performance.now();
        },
        prepareTree: async ({ allFiles }) => {
          bootNode = allFiles.find((f) => f.name.toUpperCase().replace(/;\\d+$/, '') === 'SLUS_214.19');
          const elfBytes = new Uint8Array(await (await bootNode.handle.getFile()).arrayBuffer());
          injected = GUARD.injectMipsGuardIntoElf(elfBytes, gTpl, { failText: post.failText });
          bootNode.overrideBytes = injected.elf;
          bootNode.size = injected.elf.length;
        },
        onLayoutReady: async ({ pvdSector, udfPvdSector, udfPvdLba, getFileEntry }) => {
          const shaRaw = async (u8) => new Uint8Array(await crypto.subtle.digest('SHA-256', u8));
          const cnfEntry = getFileEntry('SYSTEM.CNF');
          const cnfBytes = new Uint8Array(await (await cnfEntry.handle.getFile()).arrayBuffer());
          GUARD.patchGuardHashesInPlace(bootNode.overrideBytes, injected.guardFileOffset, {
            sectorChecks: [
              { lba: 16, size: 2048, sha256: await shaRaw(pvdSector) },
              { lba: udfPvdLba, size: 2048, sha256: await shaRaw(udfPvdSector) },
              { lba: cnfEntry.isoLba, size: cnfBytes.length, sha256: await shaRaw(cnfBytes) },
            ],
          }, injected.guardFileSize);
        },
      });
      buildIsoMs = performance.now() - tBuildStart;
      const totalApplyMs = performance.now() - tApp0;

      // 6) Verificação byte a byte da ISO gerada + PVD + UDF PVD + guard MIPS
      const outIso = await outIsoFh.getFile();
      const outVfs = await ISO9660.MontarPastaVirtual(outIso);
      const outFiles = await listFiles(outVfs);
      const outMap = new Map(outFiles.map((f) => [f.parts.join('/').toUpperCase(), f.handle]));

      const pvdVol = new TextDecoder().decode(new Uint8Array(await outIso.slice(16 * 2048 + 40, 16 * 2048 + 52).arrayBuffer()));
      const pvdPub = new TextDecoder().decode(new Uint8Array(await outIso.slice(16 * 2048 + 318, 16 * 2048 + 326).arrayBuffer()));
      const outElf = new Uint8Array(await (await outMap.get('SLUS_214.19').getFile()).arrayBuffer());
      const guardRead = GUARD.readMipsGuardFromElf(outElf);
      const realSha16 = new Uint8Array(await crypto.subtle.digest('SHA-256', await outIso.slice(16 * 2048, 17 * 2048).arrayBuffer()));
      const realSha32 = new Uint8Array(await crypto.subtle.digest('SHA-256', await outIso.slice(32 * 2048, 33 * 2048).arrayBuffer()));
      const eqU8 = (a, b) => a && b && a.length === b.length && a.every((v, i) => v === b[i]);

      const introOutSha = await sha256Blob(await outMap.get('MOVIE/INTRO.PSS').getFile());
      const introModSha = await sha256Blob(new Blob([introMod]));
      const bigOutSha = await sha256Blob(await outMap.get('DATA/BIG.AFS').getFile());
      const bigOrigSha = await sha256Blob(new Blob([bigAfs]));
      const credOutTxt = new TextDecoder().decode(await (await outMap.get('DATA/CREDITS.TXT').getFile()).arrayBuffer());

      // Cleanup
      await cleanupWorkDir(root, [benchDir.name]);

      return {
        isoMB,
        setupMs,
        md5Res,
        analyzeWorkerMs,
        stallWorkerMs,
        analyzeSeqMs,
        analyzeWorker2Ms,
        stallWorker2Ms,
        stallSeqMs,
        statsW: resW.stats,
        statsS: resS.stats,
        encMs,
        rptBytes: rptFile.size,
        prevMs,
        prefMagic,
        decExtractMs,
        applyOpsMs,
        buildIsoMs,
        totalApplyMs,
        outIsoMB: outIso.size / MB,
        verify: {
          pvdVol,
          pvdPub,
          guardChecks: guardRead.sectorChecks.length,
          guardFailText: guardRead.failText,
          sha16Match: eqU8(guardRead.sectorChecks[0]?.sha256, realSha16),
          sha32Match: eqU8(guardRead.sectorChecks[1]?.sha256, realSha32),
          introMatch: introOutSha === introModSha,
          bigMatch: bigOutSha === bigOrigSha,
          credMatch: credOutTxt === new TextDecoder().decode(creditsTxt),
          ramPayloadsCount: payloadMap ? payloadMap.size : 0,
        },
      };
    })()`);

    const v = bench.verify;
    check(bench.prefMagic === 'RPTP', `preview rápido 64 KB (.rpt): ${bench.prevMs.toFixed(1)} ms (magic=${bench.prefMagic})`, 'magic inválido: ' + bench.prefMagic);
    check(v.pvdVol === 'RAIDEN_BENCH' && v.pvdPub === 'BitMundo', 'single-pass <IsoMeta> gravado no PVD', JSON.stringify(v));
    check(v.guardChecks === 3 && v.guardFailText === 'ISO adulterada ou revendida!', 'guard MIPS injetado no ELF com 3 verificações', JSON.stringify(v));
    check(v.sha16Match && v.sha32Match, 'SHA-256 no guard MIPS == setores 16 e 32 REAIS da ISO final', JSON.stringify(v));
    check(v.introMatch && v.bigMatch && v.credMatch, 'todos os arquivos da ISO final batem bit-a-bit', JSON.stringify(v));
    check(bench.statsW.same === bench.statsS.same && bench.statsW.delta === bench.statsS.delta && bench.statsW.inject === bench.statsS.inject && bench.statsW.replace === bench.statsS.replace,
      'pool de Web Workers produz exatamente a mesma classificação que execução sequencial',
      JSON.stringify({ w: bench.statsW, s: bench.statsS }));

    console.log('\n📊 RESULTADOS REAIS NO CHROME (OPFS + WebCrypto + Web Workers):');
    console.log(`   ISO de teste:                 ${bench.isoMB.toFixed(1)} MB (setup OPFS: ${bench.setupMs.toFixed(0)} ms)`);
    console.log(`   MD5 (md5_worker.js):          ${bench.md5Res.ms.toFixed(1)} ms  (${(bench.isoMB / (bench.md5Res.ms / 1000)).toFixed(1)} MB/s)`);
    console.log(`   Criar patch (com Workers):    ${bench.analyzeWorkerMs.toFixed(1)} ms  (maior stall UI: ${bench.stallWorkerMs.toFixed(1)} ms)`);
    console.log(`   Criar patch (Workers, quente): ${bench.analyzeWorker2Ms.toFixed(1)} ms  (maior stall UI: ${bench.stallWorker2Ms.toFixed(1)} ms)`);
    console.log(`   Criar patch (sem Workers):    ${bench.analyzeSeqMs.toFixed(1)} ms  (maior stall UI: ${bench.stallSeqMs.toFixed(1)} ms)`);
    console.log(`   Classificação:                same=${bench.statsW.same}, inject=${bench.statsW.inject}, delta=${bench.statsW.delta}, replace=${bench.statsW.replace}`);
    console.log(`   Montar + Criptografar .rpt:   ${bench.encMs.toFixed(1)} ms  (tamanho final: ${(bench.rptBytes / 1024).toFixed(1)} KB)`);
    console.log(`   Preview cabeçalho (64 KB):    ${bench.prevMs.toFixed(2)} ms`);
    console.log(`   Aplicar — decrypt + extrair:  ${bench.decExtractMs.toFixed(1)} ms  (${v.ramPayloadsCount} payload(s) direto em RAM)`);
    console.log(`   Aplicar — applyOps:           ${bench.applyOpsMs.toFixed(1)} ms`);
    console.log(`   Aplicar — BuildISO 1-pass:    ${bench.buildIsoMs.toFixed(1)} ms  (${(bench.outIsoMB / (bench.buildIsoMs / 1000)).toFixed(1)} MB/s)`);
    console.log(`   APLICAR TOTAL:                ${bench.totalApplyMs.toFixed(1)} ms  (${(bench.outIsoMB / (bench.totalApplyMs / 1000)).toFixed(1)} MB/s)`);

    check(page.errors.length === 0, 'zero exceções no benchmark do Chrome', page.errors.join(' | '));
    await closePage(port, page);
  }
} finally {
  if (proc) {
    try { proc.kill(); } catch (_) {}
  }
  server.close();
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
}

console.log(failed ? `\n❌ ${failed} FALHA(S)` : '\n✅ TODOS OS TESTES E BENCHMARK NO CHROME REAL PASSARAM!');
process.exit(failed ? 1 : 0);
