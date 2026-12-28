/**
 * patch_worker.js
 * Web Worker (módulo) para processamento paralelo na criação de patches RPT v2.
 * Delega toda a análise single-pass e pré-geração de deltas VCDIFF ao motor compartilhado `rpt_analyzer.js`.
 * Retorna ArrayBuffers como Transferables para zero-copy entre worker e thread principal.
 */
import { analyzeFilePair } from './IUP/rpt_analyzer.js';

self.onmessage = async (e) => {
    const { id, task, path, orig, mod } = e.data;
    const progress = (frac, msg) => self.postMessage({ id, type: 'progress', frac, msg });
    try {
        if (task !== 'analyze') throw new Error('Tarefa desconhecida no patch_worker: ' + task);

        const res = await analyzeFilePair({
            path,
            orig,
            mod,
            allowSpillSignal: true,
            onProgress: (f, msg) => progress(f, msg),
        });

        const payloadBuf = res.payloadBytes ? res.payloadBytes.buffer : null;
        const transfer = payloadBuf ? [payloadBuf] : [];
        const msg = {
            kind: res.kind,
            path: res.path,
            codec: res.codec,
            srcSha256: res.srcSha256,
            sha256: res.sha256,
            patches: res.patches,
            size: res.size,
            bytes: res.bytes,
            reason: res.reason,
            payloadBuf,
        };
        self.postMessage({ id, type: 'done', result: msg }, transfer);
    } catch (err) {
        self.postMessage({ id, type: 'error', message: err.message || String(err) });
    }
};
