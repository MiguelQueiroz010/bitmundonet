/**
 * rpt_analyzer.js
 * Motor unificado single-pass para análise e pré-geração de deltas VCDIFF na criação de patches RPT v2.
 * Compartilhado entre Web Workers (patch_worker.js) e execução in-process (rpt_builder.js).
 *
 * Para arquivos de mesmo tamanho:
 *   - Lê original e modificado EM PARALELO uma única vez (double-buffered, comparação BigUint64Array 8 B/iter).
 *   - Arquivos 100% idênticos terminam em 1 única varredura (zero SHA-256, zero VCDIFF).
 *   - Assim que encontra a primeira diferença mínima (edição no lugar <= 20% da janela), pré-gera
 *     imediatamente o delta VCDIFF (janelas COPY-only para prefixo/trechos iguais + COPY/ADD para diffs),
 *     eliminando a segunda passagem de encode e a quarta passagem de verificação!
 *   - Para arquivos > 192 MB, o SHA-256 do prefixo idêntico é calculado uma única vez e clonado via Sha256.clone().
 *   - Janelas com > 20% de alteração caem no encodeWindow completo (±reach) com verificação imediata em RAM.
 */

import { Sha256, sha256Blob } from './rpt_sha256.js';
import {
    VCDIFF_HEADER,
    encodeVcdiff,
    encodeCopyOnlyWindow,
    encodeInPlaceRunsWindow,
    encodeWindow,
    packEncodedWindow,
    scanWindowDiff,
} from './rpt_vcdiff_encoder.js';
import { applyVcdiff } from './rpt_vcdiff.js';
import { LIMITS } from './rpt_ops.js';

export const MAX_INJECT_RUNS = 2000;
export const MAX_INJECT_CHANGED = 4 * 1024;
export const MERGE_GAP = 8;
export const DELTA_WORTH = 0.85;
export const COMPRESS_LIMIT = 64 * 1024 * 1024;
export const RAM_DELTA_LIMIT = 64 * 1024 * 1024;
const NATIVE_SHA_MAX = 192 * 1024 * 1024;
const INPLACE_RATIO = 0.20;
const SCAN_CHUNK = 8 * 1024 * 1024;

const fmtMB = (n) => n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

function hexUpper(u8) {
    let o = '';
    for (let i = 0; i < u8.length; i++) o += u8[i].toString(16).padStart(2, '0').toUpperCase();
    return o;
}

function concatUint8(chunks, totalLen) {
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
}

async function compressToUint8(data, codec) {
    const src = data instanceof Blob ? data : new Blob([data]);
    if (codec === 'none') return new Uint8Array(await src.arrayBuffer());
    const buf = await new Response(src.stream().pipeThrough(new CompressionStream(codec))).arrayBuffer();
    return new Uint8Array(buf);
}

/**
 * Compara dois Blobs de mesmo tamanho em blocos de 8 MB usando BigUint64Array
 * e saída antecipada se ultrapassar MAX_INJECT_CHANGED.
 */
export async function scanDiff(a, b, onChunk, { earlyExit = true } = {}) {
    const runs = [];
    let overflow = false;
    let changed = 0;
    const size = a.size;

    const readPair = (off) => Promise.all([
        a.slice(off, Math.min(off + SCAN_CHUNK, size)).arrayBuffer(),
        b.slice(off, Math.min(off + SCAN_CHUNK, size)).arrayBuffer(),
    ]);

    const recordDiff = (off, i) => {
        changed++;
        if (earlyExit && (changed > MAX_INJECT_CHANGED || overflow)) return true;
        if (overflow) return false;
        const p = off + i;
        const last = runs[runs.length - 1];
        if (last && p - last[1] < MERGE_GAP) last[1] = p + 1;
        else if (runs.length >= MAX_INJECT_RUNS) overflow = true;
        else runs.push([p, p + 1]);
        return false;
    };

    let nextP = size > 0 ? readPair(0) : null;
    for (let off = 0; off < size; off += SCAN_CHUNK) {
        const [ab, bb] = await nextP;
        const nextOff = off + SCAN_CHUNK;
        nextP = nextOff < size ? readPair(nextOff) : null;

        const x = new Uint8Array(ab);
        const y = new Uint8Array(bb);
        const len = x.length;
        const n8 = len >>> 3;

        if (n8 > 0 && ((x.byteOffset | y.byteOffset) & 7) === 0) {
            const x64 = new BigUint64Array(x.buffer, x.byteOffset, n8);
            const y64 = new BigUint64Array(y.buffer, y.byteOffset, n8);
            for (let q = 0; q < n8; q++) {
                if (x64[q] === y64[q]) continue;
                const base = q << 3;
                for (let j = 0; j < 8; j++) {
                    const i = base + j;
                    if (x[i] === y[i]) continue;
                    if (recordDiff(off, i)) return { identical: false, runs: null, changed, earlyExit: true };
                }
            }
            for (let i = n8 << 3; i < len; i++) {
                if (x[i] === y[i]) continue;
                if (recordDiff(off, i)) return { identical: false, runs: null, changed, earlyExit: true };
            }
        } else {
            for (let i = 0; i < len; i++) {
                if (x[i] === y[i]) continue;
                if (recordDiff(off, i)) return { identical: false, runs: null, changed, earlyExit: true };
            }
        }
        if (onChunk) onChunk(Math.min(1, nextOff / size));
    }
    return { identical: changed === 0, runs: overflow ? null : runs, changed, earlyExit: false };
}

/** Verifica uma única janela VCDIFF recém-codificada direto em RAM contra `expectedTgt`. */
async function verifySingleWindow(winBytes, seg, segPos, expectedTgt) {
    const delta = new Uint8Array(VCDIFF_HEADER.length + winBytes.length);
    delta.set(VCDIFF_HEADER, 0);
    delta.set(winBytes, VCDIFF_HEADER.length);
    const out = new Uint8Array(expectedTgt.length);
    let pos = 0;
    // Cria um Blob/slice virtual apenas do trecho referenciado não é preciso: `applyVcdiff` usa offset absoluto,
    // então expomos um adaptador leve `{ size, slice }` sobre `seg` deslocado em `segPos`.
    const srcView = {
        size: segPos + seg.length,
        slice: (a, b) => ({
            arrayBuffer: async () => {
                const s = seg.subarray(a - segPos, b - segPos);
                const copy = new Uint8Array(s.length);
                copy.set(s);
                return copy.buffer;
            },
        }),
    };
    await applyVcdiff({
        delta,
        source: srcView,
        sink: { write: async (u) => { out.set(u, pos); pos += u.length; } },
    });
    if (pos !== expectedTgt.length) return false;
    const n8 = pos >>> 3;
    if (n8 > 0 && ((out.byteOffset | expectedTgt.byteOffset) & 7) === 0) {
        const a64 = new BigUint64Array(out.buffer, out.byteOffset, n8);
        const b64 = new BigUint64Array(expectedTgt.buffer, expectedTgt.byteOffset, n8);
        for (let i = 0; i < n8; i++) if (a64[i] !== b64[i]) return false;
        for (let i = n8 << 3; i < pos; i++) if (out[i] !== expectedTgt[i]) return false;
        return true;
    }
    for (let i = 0; i < pos; i++) if (out[i] !== expectedTgt[i]) return false;
    return true;
}

async function hashPrefixOnce(blob, endPos) {
    const h = new Sha256();
    const CH = 16 * 1024 * 1024;
    const read = (off) => blob.slice(off, Math.min(off + CH, endPos)).arrayBuffer();
    let nextP = endPos > 0 ? read(0) : null;
    for (let off = 0; off < endPos; off += CH) {
        const buf = await nextP;
        const nextOff = off + CH;
        nextP = nextOff < endPos ? read(nextOff) : null;
        h.update(new Uint8Array(buf));
    }
    return h;
}

/**
 * Analisa um par `(orig, mod)` e retorna o resultado pronto para virar operação `.rpt`:
 *   - `{ kind: 'same', path }`
 *   - `{ kind: 'inject', path, srcSha256, sha256, patches, bytes, reason }`
 *   - `{ kind: 'delta', path, codec, srcSha256, sha256, size, bytes, reason, payloadBytes?, spillHandle?, spillName? }`
 *   - `{ kind: 'replace', path, codec, sha256, size, bytes, reason, payloadBytes? }`
 *   - `{ kind: 'spill_delta', path }` (apenas no worker quando o delta ultrapassa `ramDeltaLimit` e precisa gravar em disco)
 */
export async function analyzeFilePair({
    path,
    orig,
    mod,
    onProgress,
    ramDeltaLimit = RAM_DELTA_LIMIT,
    allowSpillSignal = false,
    spillSinkFactory = null,
}) {
    const prog = (f, msg) => onProgress && onProgress(f, msg);

    const buildReplace = async (reason, precomputedSha = null) => {
        const sha256 = precomputedSha || await sha256Blob(mod);
        const codec = mod.size <= COMPRESS_LIMIT ? 'deflate-raw' : 'none';
        if (codec === 'deflate-raw') {
            const payloadBytes = await compressToUint8(mod, codec);
            return { kind: 'replace', path, codec, sha256, size: mod.size, bytes: payloadBytes.length, reason, payloadBytes };
        }
        return { kind: 'replace', path, codec, sha256, size: mod.size, bytes: mod.size, reason, payloadBytes: null };
    };

    if (!orig) return buildReplace('arquivo novo (não existe na ISO original)');

    // ── Caso 1: mesmo tamanho → SINGLE-PASS UNIFICADO (1 leitura, delta pré-gerado!) ──
    if (orig.size === mod.size) {
        const size = orig.size;
        if (size === 0) return { kind: 'same', path };

        const big = size > 256 * 1024 * 1024;
        const winSize = big ? 16 * 1024 * 1024 : 8 * 1024 * 1024;
        const reach = big ? 32 * 1024 * 1024 : 8 * 1024 * 1024;
        const maxDeltaBytes = Math.floor(size * DELTA_WORTH);
        const needsStreamSha = size > NATIVE_SHA_MAX;

        let hasDiff = false;
        let injectOk = size <= LIMITS.maxInjectFileBytes;
        const injectPatches = [];
        let injectChanged = 0;
        let injectSpanBytes = 0;

        let deltaActive = false;
        let deltaAborted = false;
        let deltaChunks = [];
        let deltaLen = 0;
        let copied = 0, added = 0;
        let srcHasher = null, modHasher = null;
        let prevSeg = null; // { pos, buf } — carregado apenas se uma janela tiver > 20% diff
        let curDiag = 0;
        let spill = null; // { handle, name, writer }
        const identicalWins = []; // [[pos, len], ...] emitidas como COPY-only no 1º diff

        const emitDelta = async (u8) => {
            if (deltaLen + u8.length > maxDeltaBytes) {
                deltaAborted = true;
                deltaActive = false;
                deltaChunks = null;
                if (spill) {
                    try { await spill.writer.abort(); } catch (_) {}
                    try { await spill.cleanup(); } catch (_) {}
                    spill = null;
                }
                return false;
            }
            deltaLen += u8.length;
            if (spill) {
                await spill.writer.write(u8);
            } else if (deltaLen <= ramDeltaLimit) {
                deltaChunks.push(u8);
            } else if (allowSpillSignal && !spillSinkFactory) {
                // Worker sem acesso direto ao payloadDir pede spill para a thread principal
                throw Object.assign(new Error('SPILL_DELTA'), { code: 'SPILL_DELTA' });
            } else if (spillSinkFactory) {
                spill = await spillSinkFactory();
                for (const c of deltaChunks) await spill.writer.write(c);
                deltaChunks = null;
                await spill.writer.write(u8);
            } else {
                deltaChunks.push(u8);
            }
            return true;
        };

        const loadFullSeg = async (segPos, segEnd) => {
            const len = segEnd - segPos;
            if (len <= 0) { prevSeg = null; return new Uint8Array(0); }
            const out = new Uint8Array(len);
            const rd = async (a, b) => new Uint8Array(await orig.slice(a, b).arrayBuffer());
            if (prevSeg) {
                const o0 = Math.max(segPos, prevSeg.pos), o1 = Math.min(segEnd, prevSeg.pos + prevSeg.buf.length);
                if (o1 > o0) {
                    out.set(prevSeg.buf.subarray(o0 - prevSeg.pos, o1 - prevSeg.pos), o0 - segPos);
                    if (o0 > segPos) out.set(await rd(segPos, o0), 0);
                    if (o1 < segEnd) out.set(await rd(o1, segEnd), o1 - segPos);
                    prevSeg = { pos: segPos, buf: out };
                    return out;
                }
            }
            out.set(await rd(segPos, segEnd), 0);
            prevSeg = { pos: segPos, buf: out };
            return out;
        };

        const readPair = (off) => Promise.all([
            orig.slice(off, Math.min(off + winSize, size)).arrayBuffer(),
            mod.slice(off, Math.min(off + winSize, size)).arrayBuffer(),
        ]);

        let nextP = readPair(0);
        try {
            for (let pos = 0; pos < size; pos += winSize) {
                const [ab, bb] = await nextP;
                const end = Math.min(pos + winSize, size);
                nextP = end < size ? readPair(end) : null;

                const ow = new Uint8Array(ab);
                const mw = new Uint8Array(bb);
                const winLen = mw.length;

                if (deltaAborted) {
                    // Delta descartado: só termina modHasher se > 192 MB; senão sai imediatamente!
                    if (modHasher) modHasher.update(mw);
                    else break;
                    prog(end / size, `Comparando: ${path}`);
                    continue;
                }

                const maxInPlace = Math.floor(winLen * INPLACE_RATIO);
                const scan = scanWindowDiff(ow, mw, maxInPlace, MERGE_GAP);

                if (scan.identical) {
                    if (!hasDiff) {
                        identicalWins.push([pos, winLen]);
                    } else {
                        if (srcHasher) { srcHasher.update(ow); modHasher.update(mw); }
                        copied += winLen;
                        await emitDelta(encodeCopyOnlyWindow(pos, winLen));
                    }
                    prog(end / size, hasDiff ? `Gerando delta: ${path}` : `Comparando: ${path}`);
                    continue;
                }

                // Primeira diferença detectada: inicializa o delta pré-gerado + prefixo COPY-only (zero reler disco!)
                if (!hasDiff) {
                    hasDiff = true;
                    deltaActive = true;
                    if (needsStreamSha && pos > 0) {
                        srcHasher = await hashPrefixOnce(orig, pos);
                        modHasher = srcHasher.clone();
                    } else if (needsStreamSha) {
                        srcHasher = new Sha256();
                        modHasher = new Sha256();
                    }
                    await emitDelta(VCDIFF_HEADER);
                    for (let k = 0; k < identicalWins.length; k++) {
                        const [p0, l0] = identicalWins[k];
                        copied += l0;
                        if (!(await emitDelta(encodeCopyOnlyWindow(p0, l0)))) break;
                    }
                    identicalWins.length = 0;
                    if (deltaAborted) {
                        if (modHasher) modHasher.update(mw);
                        else break;
                        continue;
                    }
                }

                if (srcHasher) { srcHasher.update(ow); modHasher.update(mw); }

                if (!scan.aborted) {
                    // Atualiza candidatos a inject direto da RAM (enquanto couber em <= 4 KB)
                    if (injectOk) {
                        injectChanged += scan.changed;
                        if (injectChanged > MAX_INJECT_CHANGED || injectPatches.length + scan.runs.length > MAX_INJECT_RUNS) {
                            injectOk = false;
                            injectPatches.length = 0;
                        } else {
                            for (let r = 0; r < scan.runs.length; r++) {
                                const s = scan.runs[r][0], e = scan.runs[r][1];
                                injectSpanBytes += (e - s);
                                if (injectSpanBytes > MAX_INJECT_CHANGED) {
                                    injectOk = false;
                                    injectPatches.length = 0;
                                    break;
                                }
                                injectPatches.push({
                                    offset: pos + s,
                                    old: hexUpper(ow.subarray(s, e)),
                                    new: hexUpper(mw.subarray(s, e)),
                                });
                            }
                        }
                    }

                    // PRÉ-GERA o delta VCDIFF diretamente dos runs desta janela (sem hash, sem reler!)
                    copied += winLen - scan.changed;
                    added += scan.changed;
                    const winBytes = encodeInPlaceRunsWindow(mw, pos, scan.runs, { withAdler: false });
                    await emitDelta(winBytes);
                    prog(end / size, `Gerando delta: ${path}`);
                    continue;
                }

                // Janela com > 20% alterado (ex.: inserção/deslocamento/re-encode): cai no encodeWindow completo
                injectOk = false;
                injectPatches.length = 0;
                const segPos = Math.max(0, pos - reach);
                const segEnd = Math.min(size, end + reach);
                const seg = await loadFullSeg(segPos, segEnd);
                const encRes = encodeWindow(seg, mw, pos + curDiag - segPos);
                copied += encRes.copied;
                added += encRes.added;
                const winBytes = packEncodedWindow({
                    segPos, tgt: mw,
                    data: encRes.data, inst: encRes.inst,
                    copyAddr: encRes.copyAddr, copyLen: encRes.copyLen,
                    withAdler: false,
                });
                const ok = await verifySingleWindow(winBytes, seg, segPos, mw);
                if (!ok) throw new Error(`Falha interna ao verificar janela delta de "${path}". Nada foi gravado.`);
                if (!(await emitDelta(winBytes))) {
                    if (!modHasher) break;
                }
                prog(end / size, `Gerando delta: ${path}`);
            }
        } catch (err) {
            if (spill) {
                try { await spill.writer.abort(); } catch (_) {}
                try { await spill.cleanup(); } catch (_) {}
            }
            if (err && err.code === 'SPILL_DELTA') {
                return { kind: 'spill_delta', path };
            }
            throw err;
        }

        if (!hasDiff) return { kind: 'same', path };

        if (injectOk && injectPatches.length > 0) {
            if (spill) {
                try { await spill.writer.abort(); } catch (_) {}
                try { await spill.cleanup(); } catch (_) {}
            }
            const [srcSha256, sha256] = await Promise.all([
                srcHasher ? Promise.resolve(srcHasher.digestHex()) : sha256Blob(orig),
                modHasher ? Promise.resolve(modHasher.digestHex()) : sha256Blob(mod),
            ]);
            const bytes = injectPatches.reduce((n, p) => n + p.old.length + p.new.length, 0) / 2;
            return {
                kind: 'inject', path, srcSha256, sha256,
                patches: injectPatches, bytes,
                reason: `${injectChanged} byte(s) alterado(s)`,
            };
        }

        if (deltaAborted) {
            const tot = copied + added;
            const pct = tot ? (100 * copied / tot) : 0;
            const modSha = modHasher ? modHasher.digestHex() : null;
            return buildReplace(
                `delta não compensa: só ~${pct.toFixed(0)}% do trecho analisado coincide com o original (busca de ±${reach / 1048576} MB; ` +
                `se o arquivo foi reempacotado/comprimido de novo, o conteúdo muda de lugar ou de forma)`,
                modSha
            );
        }

        // Delta VCDIFF válido já gerado em 1 única passagem!
        const [srcSha256, sha256] = await Promise.all([
            srcHasher ? Promise.resolve(srcHasher.digestHex()) : sha256Blob(orig),
            modHasher ? Promise.resolve(modHasher.digestHex()) : sha256Blob(mod),
        ]);
        const tot = copied + added;

        if (spill) {
            await spill.writer.close();
            const deltaBlob = await spill.handle.getFile();
            return {
                kind: 'delta', path, codec: 'deflate-raw', srcSha256, sha256, size: mod.size,
                bytes: deltaBlob.size,
                reason: `delta (pós-compressão) de ${fmtMB(mod.size)} (${tot ? (100 * copied / tot).toFixed(1) : 0}% igual ao original)`,
                spillHandle: spill.handle, spillName: spill.name, payloadBytes: null,
            };
        }

        const rawDelta = concatUint8(deltaChunks, deltaLen);
        deltaChunks = null;
        const comp = await compressToUint8(rawDelta, 'deflate-raw');
        return {
            kind: 'delta', path, codec: 'deflate-raw', srcSha256, sha256, size: mod.size,
            bytes: comp.length,
            reason: `delta ${fmtMB(comp.length)} de ${fmtMB(mod.size)} (${tot ? (100 * copied / tot).toFixed(1) : 0}% igual ao original)`,
            payloadBytes: comp,
        };
    }

    // ── Caso 2: tamanhos diferentes → encodeVcdiff otimizado (com fast-path diagonal) ──
    const big = orig.size > 256 * 1024 * 1024;
    const windowSize = big ? 16 * 1024 * 1024 : 4 * 1024 * 1024;
    const reach = big ? 32 * 1024 * 1024 : 8 * 1024 * 1024;
    const maxBytes = Math.floor(mod.size * DELTA_WORTH);
    const enc = {};
    const modHasher = mod.size > NATIVE_SHA_MAX ? new Sha256() : null;

    let ramChunks = [];
    let ramLen = 0;
    let spill = null;
    let deltaOk = false;

    try {
        await encodeVcdiff({
            source: orig, target: mod, maxBytes, stats: enc,
            windowSize, reach, checksum: false,
            onTargetChunk: modHasher ? (u) => modHasher.update(u) : undefined,
            sink: {
                write: async (u) => {
                    if (spill) {
                        await spill.writer.write(u);
                    } else if (ramLen + u.length <= ramDeltaLimit) {
                        ramChunks.push(u);
                        ramLen += u.length;
                    } else if (allowSpillSignal && !spillSinkFactory) {
                        throw Object.assign(new Error('SPILL_DELTA'), { code: 'SPILL_DELTA' });
                    } else if (spillSinkFactory) {
                        spill = await spillSinkFactory();
                        for (const c of ramChunks) await spill.writer.write(c);
                        ramChunks = null;
                        await spill.writer.write(u);
                    } else {
                        ramChunks.push(u);
                        ramLen += u.length;
                    }
                },
            },
            onProgress: (f) => prog(f * 0.85, `Gerando delta: ${path}`),
        });
        deltaOk = true;
    } catch (e) {
        if (spill) {
            try { await spill.writer.abort(); } catch (_) {}
            try { await spill.cleanup(); } catch (_) {}
            spill = null;
        }
        if (e && e.code === 'SPILL_DELTA') return { kind: 'spill_delta', path };
        if (e.code !== 'DELTA_TOO_LARGE') throw e;
    }

    if (!deltaOk) {
        const seen = enc.copied || 0, tot = (enc.copied || 0) + (enc.added || 0);
        const pct = tot ? (100 * seen / tot) : 0;
        const modSha = modHasher ? modHasher.digestHex() : null;
        return buildReplace(
            `delta não compensa: só ~${pct.toFixed(0)}% do trecho analisado coincide com o original (busca de ±${reach / 1048576} MB; ` +
            `se o arquivo foi reempacotado/comprimido de novo, o conteúdo muda de lugar ou de forma)`,
            mod.size > NATIVE_SHA_MAX ? null : modSha
        );
    }

    const [srcSha256, sha256] = await Promise.all([
        sha256Blob(orig),
        modHasher ? Promise.resolve(modHasher.digestHex()) : sha256Blob(mod),
    ]);
    const tot = (enc.copied || 0) + (enc.added || 0);

    if (spill) {
        await spill.writer.close();
        const deltaBlob = await spill.handle.getFile();
        const verifyH = new Sha256();
        await applyVcdiff({ delta: deltaBlob, source: orig, sink: { write: async (u) => { verifyH.update(u); } } });
        if (verifyH.digestHex() !== sha256) {
            try { await spill.cleanup(); } catch (_) {}
            throw new Error(`Falha interna ao verificar o delta de "${path}". Nada foi gravado.`);
        }
        return {
            kind: 'delta', path, codec: 'deflate-raw', srcSha256, sha256, size: mod.size,
            bytes: deltaBlob.size,
            reason: `delta de ${fmtMB(mod.size)} (${tot ? (100 * (enc.copied || 0) / tot).toFixed(1) : 0}% igual ao original)`,
            spillHandle: spill.handle, spillName: spill.name, payloadBytes: null,
        };
    }

    const rawDelta = concatUint8(ramChunks, ramLen);
    ramChunks = null;
    const verifyH = new Sha256();
    await applyVcdiff({ delta: rawDelta, source: orig, sink: { write: async (u) => { verifyH.update(u); } } });
    if (verifyH.digestHex() !== sha256) {
        throw new Error(`Falha interna ao verificar o delta de "${path}". Nada foi gravado.`);
    }
    const comp = await compressToUint8(rawDelta, 'deflate-raw');
    return {
        kind: 'delta', path, codec: 'deflate-raw', srcSha256, sha256, size: mod.size,
        bytes: comp.length,
        reason: `delta ${fmtMB(comp.length)} de ${fmtMB(mod.size)} (${tot ? (100 * (enc.copied || 0) / tot).toFixed(1) : 0}% igual ao original)`,
        payloadBytes: comp,
    };
}
