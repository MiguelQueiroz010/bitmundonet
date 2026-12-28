/**
 * rpt_builder.js
 * Criação de patches RPT v2 no navegador: compara a árvore de arquivos da ISO ORIGINAL com a MODIFICADA
 * (ISO virtual ou pasta) e grava só o que mudou:
 *   - arquivo novo                        → replace
 *   - mesmo tamanho, poucos bytes mudaram → inject  [offset, old, new]
 *   - demais modificados                  → delta VCDIFF (xdelta-compatível) pré-gerado em passagem única
 *   - delta não compensa                  → replace
 *   - arquivo idêntico                    → NADA (nunca vai para o patch)
 *
 * Usa o motor single-pass `rpt_analyzer.js` e escalonamento LPT no pool de Web Workers (`patch_worker.js`)
 * para que arquivos grandes (ex.: jogos de PS2 como Genji) sejam processados em paralelo sem travar a UI.
 */

import { scanDiff, analyzeFilePair } from './rpt_analyzer.js';
import { RPT_PAYLOAD_PREFIX } from './rpt_ops.js';

export { scanDiff };

const HUGE_FILE_THRESHOLD = 128 * 1024 * 1024;
const MAX_CONCURRENT_HUGE = 2;

export const normKey = (parts) => parts.map(p => p.replace(/;\d+$/, '').toUpperCase()).join('/');
const cleanName = (n) => n.replace(/;\d+$/, '');

/** Lista recursivamente os arquivos de uma pasta. */
export async function listFiles(dir, prefix = [], out = []) {
    for await (const [name, h] of dir.entries()) {
        if (h.kind === 'directory') await listFiles(h, [...prefix, name], out);
        else out.push({ parts: [...prefix, name], handle: h });
    }
    return out;
}

async function writeRawBytes(payloadDir, name, u8) {
    const fh = await payloadDir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    try {
        await w.write(u8);
        await w.close();
    } catch (e) { try { await w.abort(); } catch (_) {} throw e; }
    return u8.length;
}

async function writePayload(payloadDir, name, data, codec) {
    const fh = await payloadDir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    try {
        const blob = data instanceof Blob ? data : new Blob([data]);
        let s = blob.stream();
        if (codec !== 'none') s = s.pipeThrough(new CompressionStream(codec));
        const r = s.getReader();
        for (;;) { const { value, done } = await r.read(); if (done) break; await w.write(value); }
        await w.close();
    } catch (e) { try { await w.abort(); } catch (_) {} throw e; }
    return (await fh.getFile()).size;
}

// ── Pool de Web Workers (apenas no navegador) ────────────────────────────────

function createWorkerPool(size) {
    const workerUrl = new URL('../patch_worker.js', import.meta.url);
    const workers = [];
    for (let i = 0; i < size; i++) workers.push({ w: new Worker(workerUrl, { type: 'module' }), busy: false });
    let nextId = 1;

    const runOn = (slot, payload, onProg) => new Promise((resolve, reject) => {
        const id = nextId++;
        slot.busy = true;
        const onMsg = (ev) => {
            const m = ev.data;
            if (!m || m.id !== id) return;
            if (m.type === 'progress') { if (onProg) onProg(m.frac, m.msg); return; }
            slot.w.removeEventListener('message', onMsg);
            slot.w.removeEventListener('error', onErr);
            slot.busy = false;
            if (m.type === 'done') resolve(m.result);
            else reject(new Error(m.message || 'Erro no worker de patch.'));
        };
        const onErr = (ev) => {
            slot.w.removeEventListener('message', onMsg);
            slot.w.removeEventListener('error', onErr);
            slot.busy = false;
            reject(ev.error || new Error(ev.message || 'Falha no worker de patch.'));
        };
        slot.w.addEventListener('message', onMsg);
        slot.w.addEventListener('error', onErr);
        slot.w.postMessage({ id, ...payload });
    });

    const terminate = () => {
        for (const s of workers) { try { s.w.terminate(); } catch (_) {} }
    };

    return { workers, runOn, terminate };
}

// ── Execução in-process (Node.js ou spill de delta > 64 MB) ──────────────────

async function analyzeSingleInProcess({ path, orig, mod, payloadDir, nextName, prog }) {
    const res = await analyzeFilePair({
        path, orig, mod,
        onProgress: prog,
        spillSinkFactory: async () => {
            const tmpName = `${nextName()}.delta`;
            const handle = await payloadDir.getFileHandle(tmpName, { create: true });
            const writer = await handle.createWritable();
            return {
                name: tmpName,
                handle,
                writer,
                cleanup: () => payloadDir.removeEntry(tmpName).catch(() => {}),
            };
        },
    });

    if (res.kind === 'same') return { kind: 'same' };
    if (res.kind === 'inject') {
        return {
            kind: 'inject',
            op: { type: 'inject', path: res.path, srcSha256: res.srcSha256, sha256: res.sha256, patches: res.patches, bytes: res.bytes, reason: res.reason },
            bytes: 0,
        };
    }

    const name = nextName();
    let bytes;
    if (res.spillHandle) {
        bytes = await writePayload(payloadDir, name, await res.spillHandle.getFile(), 'deflate-raw');
        await payloadDir.removeEntry(res.spillName).catch(() => {});
    } else if (res.payloadBytes) {
        bytes = await writeRawBytes(payloadDir, name, res.payloadBytes);
    } else {
        bytes = await writePayload(payloadDir, name, mod, res.codec);
    }

    const op = {
        type: res.kind, path: res.path, payloadName: name, codec: res.codec,
        sha256: res.sha256, size: res.size, bytes, reason: res.reason,
    };
    if (res.kind === 'delta') op.srcSha256 = res.srcSha256;
    return {
        kind: res.kind,
        op,
        bytes,
        fallback: res.kind === 'replace' && res.reason && res.reason.startsWith('delta não compensa'),
    };
}

/**
 * @param {object} o
 * @param {Array<{parts:string[],handle}>} o.origFiles arquivos da ISO original
 * @param {Array<{parts:string[],handle}>} o.modFiles  arquivos da versão modificada
 * @param {FileSystemDirectoryHandle} o.payloadDir     onde gravar os conteúdos (delta/replace)
 * @param {(frac:number,msg:string)=>void} [o.onProgress]
 * @param {boolean} [o.useWorkers=true]
 * @returns {Promise<{ops:Array, stats:object}>}
 */
export async function analyzeTrees({ origFiles, modFiles, payloadDir, onProgress, useWorkers = true }) {
    const origMap = new Map(origFiles.map(f => [normKey(f.parts), f]));
    const stats = { same: 0, replace: 0, delta: 0, inject: 0, fallback: 0, payloadBytes: 0 };
    let counter = 0;
    const nextName = () => `p${String(++counter).padStart(6, '0')}.bin`;

    const canUseWorkers = useWorkers && typeof Worker !== 'undefined' && typeof globalThis.location !== 'undefined';

    if (!canUseWorkers) {
        const ops = [];
        for (let i = 0; i < modFiles.length; i++) {
            const mf = modFiles[i];
            const path = mf.parts.map(cleanName).join('/');
            const prog = (f, msg) => onProgress && onProgress((i + f) / modFiles.length, msg || path);
            prog(0, `Comparando: ${path}`);
            const mod = await mf.handle.getFile();
            const of = origMap.get(normKey(mf.parts));
            const orig = of ? await of.handle.getFile() : null;
            const res = await analyzeSingleInProcess({ path, orig, mod, payloadDir, nextName, prog });
            if (res.kind === 'same') { stats.same++; continue; }
            if (res.fallback) stats.fallback++;
            ops.push(res.op);
            stats[res.kind]++;
            stats.payloadBytes += res.bytes || 0;
            prog(1);
        }
        return { ops, stats };
    }

    // Pool de Web Workers com escalonamento LPT (arquivos maiores começam primeiro junto com os menores!)
    const poolSize = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    let pool = null;
    const results = new Array(modFiles.length).fill(null);
    let totalBytes = 0;
    let doneBytes = 0;

    const recordWorkerResult = async (idx, path, mod, orig, r) => {
        if (r.kind === 'same') {
            results[idx] = { kind: 'same' };
            return;
        }
        if (r.kind === 'spill_delta') {
            const res = await analyzeSingleInProcess({
                path, orig, mod, payloadDir, nextName,
                prog: (f, msg) => onProgress && onProgress(totalBytes ? Math.min(1, doneBytes / totalBytes) : 0, msg || path),
            });
            results[idx] = res;
            return;
        }
        if (r.kind === 'inject') {
            results[idx] = {
                kind: 'inject',
                op: { type: 'inject', path, srcSha256: r.srcSha256, sha256: r.sha256, patches: r.patches, bytes: r.bytes, reason: r.reason },
                bytes: 0,
            };
            return;
        }
        const name = nextName();
        let bytes;
        if (r.payloadBuf) {
            bytes = await writeRawBytes(payloadDir, name, new Uint8Array(r.payloadBuf));
        } else {
            bytes = await writePayload(payloadDir, name, mod, r.codec);
        }
        const op = {
            type: r.kind, path, payloadName: name, codec: r.codec,
            sha256: r.sha256, size: r.size, bytes, reason: r.reason,
        };
        if (r.kind === 'delta') op.srcSha256 = r.srcSha256;
        results[idx] = {
            kind: r.kind,
            op,
            bytes,
            fallback: r.kind === 'replace' && r.reason && r.reason.startsWith('delta não compensa'),
        };
    };

    try {
        const items = [];
        for (let i = 0; i < modFiles.length; i++) {
            const mf = modFiles[i];
            const path = mf.parts.map(cleanName).join('/');
            const mod = await mf.handle.getFile();
            const of = origMap.get(normKey(mf.parts));
            const orig = of ? await of.handle.getFile() : null;
            const weight = Math.max(mod.size, orig ? orig.size : 0, 1);
            totalBytes += weight;
            items.push({ idx: i, path, orig, mod, weight, huge: weight > HUGE_FILE_THRESHOLD, done: false });
        }

        // LPT: maiores primeiro para maximizar paralelismo e reduzir tempo total de parede
        items.sort((a, b) => b.weight - a.weight);

        const activeCount = Math.min(poolSize, Math.max(1, items.length));
        pool = createWorkerPool(activeCount);

        let activeHuge = 0;
        const pickNext = () => {
            for (let i = 0; i < items.length; i++) {
                const it = items[i];
                if (it.done) continue;
                if (it.huge && activeHuge >= MAX_CONCURRENT_HUGE) continue;
                it.done = true;
                if (it.huge) activeHuge++;
                return it;
            }
            return null;
        };

        const workerProg = new Map();
        const emitGlobalProgress = (msg) => {
            if (!onProgress) return;
            let partial = 0;
            for (const v of workerProg.values()) partial += v;
            onProgress(totalBytes ? Math.min(1, (doneBytes + partial) / totalBytes) : 1, msg);
        };

        const workerLoop = async (slot, slotIdx) => {
            for (;;) {
                const item = pickNext();
                if (!item) break;
                const { idx, path, orig, mod, weight, huge } = item;
                workerProg.set(slotIdx, 0);
                emitGlobalProgress(`Comparando: ${path}`);
                try {
                    const r = await pool.runOn(slot, { task: 'analyze', path, orig, mod }, (f, msg) => {
                        workerProg.set(slotIdx, Math.max(0, Math.min(1, f)) * weight);
                        emitGlobalProgress(msg || path);
                    });
                    await recordWorkerResult(idx, path, mod, orig, r);
                } finally {
                    workerProg.delete(slotIdx);
                    doneBytes += weight;
                    if (huge) activeHuge--;
                }
                emitGlobalProgress(`Analisado: ${path}`);
            }
        };

        await Promise.all(pool.workers.map((slot, idx) => workerLoop(slot, idx)));
    } finally {
        if (pool) pool.terminate();
    }

    // Preserva ordem determinística dos ops (igual à ordem de modFiles)
    const ops = [];
    for (const res of results) {
        if (!res || res.kind === 'same') { stats.same++; continue; }
        if (res.fallback) stats.fallback++;
        ops.push(res.op);
        stats[res.kind]++;
        stats.payloadBytes += res.bytes || 0;
    }
    return { ops, stats };
}

// ── Montagem do arquivo ──────────────────────────────────────────────────────

const xmlEsc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Seções opcionais aplicadas no pós-processamento / single-pass do BuildISO:
//   <IsoMeta .../>   campos do Primary Volume Descriptor (atributos = chaves de ISO_FIELDS/numbers/dates)
//   <Credits>…</Credits> + <FailText>…</FailText> + <Media …/>   tela de créditos (wrapper RAIDEN.ELF)
//   <SectorGuard …/> + <FailMedia …/>   trava MIPS por verificação de setor direto no ELF do jogo
function buildPostXml(meta) {
    let x = '';
    const im = meta.isoMeta;
    if (im) {
        const a = [];
        for (const [k, v] of Object.entries(im)) if (typeof v === 'string') a.push(` ${k}="${xmlEsc(v)}"`);
        for (const [k, v] of Object.entries(im.numbers || {})) a.push(` ${k}="${xmlEsc(v)}"`);
        for (const [k, v] of Object.entries(im.dates || {})) a.push(` ${k}="${xmlEsc(v)}"`);
        if (a.length) x += `  <IsoMeta${a.join('')}/>\n`;
    }
    if (meta.credits) x += `  <Credits>${xmlEsc(meta.credits)}</Credits>\n`;
    if (meta.failText) x += `  <FailText>${xmlEsc(meta.failText)}</FailText>\n`;
    const m = meta.media;
    if (m) {
        x += `  <Media type="${xmlEsc(m.type)}" payload="${RPT_PAYLOAD_PREFIX}${xmlEsc(m.payloadName)}" size="${m.size}" sha256="${xmlEsc(m.sha256)}"`
           + ` width="${m.width || 0}" height="${m.height || 0}" durationSec="${m.durationSec || 0}"/>\n`;
    }
    const fm = meta.failMedia;
    if (fm) {
        x += `  <FailMedia type="${xmlEsc(fm.type)}" payload="${RPT_PAYLOAD_PREFIX}${xmlEsc(fm.payloadName)}" size="${fm.size}" sha256="${xmlEsc(fm.sha256)}"`
           + ` width="${fm.width || 0}" height="${fm.height || 0}" durationSec="${fm.durationSec || 0}"/>\n`;
    }
    const sg = meta.sectorGuard;
    if (sg) {
        const attrs = [];
        if (sg.enabled !== false) attrs.push('enabled="1"');
        if (sg.hookAddr) attrs.push(`hookAddr="${xmlEsc(sg.hookAddr)}"`);
        if (sg.checkPvd) attrs.push('checkPvd="1"');
        if (sg.checkUdfPvd) attrs.push('checkUdfPvd="1"');
        if (sg.checkSystemCnf) attrs.push('checkSystemCnf="1"');
        if (sg.extraSectors) attrs.push(`extraSectors="${xmlEsc(sg.extraSectors)}"`);
        if (sg.extraFiles) attrs.push(`extraFiles="${xmlEsc(sg.extraFiles)}"`);
        if (sg.mode) attrs.push(`mode="${xmlEsc(sg.mode)}"`);
        if (attrs.length) x += `  <SectorGuard${attrs.map(a => ' ' + a).join('')}/>\n`;
    }
    return x;
}

export function buildManifestXml(meta, ops) {
    const t = (tag, v) => (v ? `  <${tag}>${xmlEsc(v)}</${tag}>\n` : '');
    let x = '<RPT>\n' + t('GameName', meta.gameName) + t('Version', meta.version) + t('Author', meta.author)
          + t('TargetMD5', meta.targetMd5) + t('Resumo', meta.desc) + buildPostXml(meta) + '  <Ops>\n';
    for (const o of ops) {
        const a = (n, v) => (v != null && v !== '' ? ` ${n}="${xmlEsc(v)}"` : '');
        if (o.type === 'inject') {
            x += `    <Op type="inject" path="${xmlEsc(o.path)}"${a('srcSha256', o.srcSha256)}${a('sha256', o.sha256)}>\n`;
            for (const p of o.patches) x += `      <Patch offset="0x${p.offset.toString(16).toUpperCase()}" old="${p.old}" new="${p.new}"/>\n`;
            x += '    </Op>\n';
        } else {
            x += `    <Op type="${o.type}" path="${xmlEsc(o.path)}" payload="${RPT_PAYLOAD_PREFIX}${o.payloadName}" codec="${o.codec}"`
               + `${a('srcSha256', o.srcSha256)}${a('sha256', o.sha256)}${a('size', o.size)}/>\n`;
        }
    }
    return x + '  </Ops>\n</RPT>';
}

/** Grava o fluxo RPT em texto claro (RPTP + XML + entradas) diretamente em um sink ({ write, close, abort }). */
export async function assemblePlainRptToSink({ ops, meta, payloadDir, sink, onProgress }) {
    const enc = new TextEncoder();
    try {
        await sink.write(new Uint8Array([0x52, 0x50, 0x54, 0x50, 0, 0])); // "RPTP" + 2 reservados
        await sink.write(enc.encode(buildManifestXml(meta, ops)));
        await sink.write(new Uint8Array([0]));

        const withPayload = ops.filter(o => o.payloadName);
        if (meta.media?.payloadName) withPayload.push({ payloadName: meta.media.payloadName });
        if (meta.failMedia?.payloadName) withPayload.push({ payloadName: meta.failMedia.payloadName });

        const FILE_CHUNK = 8 * 1024 * 1024;
        for (let i = 0; i < withPayload.length; i++) {
            const o = withPayload[i];
            const file = await (await payloadDir.getFileHandle(o.payloadName)).getFile();
            const size = new Uint8Array(8);
            new DataView(size.buffer).setBigUint64(0, BigInt(file.size), true);
            await sink.write(size);
            await sink.write(enc.encode(RPT_PAYLOAD_PREFIX + o.payloadName));
            await sink.write(new Uint8Array([0]));

            if (file.size <= FILE_CHUNK) {
                if (file.size > 0) await sink.write(new Uint8Array(await file.arrayBuffer()));
            } else {
                const readChunk = (off) => file.slice(off, Math.min(off + FILE_CHUNK, file.size)).arrayBuffer();
                let nextP = readChunk(0);
                for (let off = 0; off < file.size; off += FILE_CHUNK) {
                    const buf = await nextP;
                    const nextOff = off + FILE_CHUNK;
                    nextP = nextOff < file.size ? readChunk(nextOff) : null;
                    await sink.write(new Uint8Array(buf));
                }
            }
            if (onProgress) onProgress((i + 1) / withPayload.length);
        }
        await sink.close();
    } catch (e) {
        try { await sink.abort(); } catch (_) {}
        throw e;
    }
}

/** Grava o patch SEM criptografia (RPTP + XML + entradas) em plainHandle. */
export async function assemblePlainRpt({ ops, meta, payloadDir, plainHandle, onProgress }) {
    const w = await plainHandle.createWritable();
    return assemblePlainRptToSink({ ops, meta, payloadDir, sink: w, onProgress });
}
