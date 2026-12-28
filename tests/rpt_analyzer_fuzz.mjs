import crypto from 'node:crypto';
import { analyzeFilePair } from '../scripts/IUP/rpt_analyzer.js';
import { encodeVcdiff } from '../scripts/IUP/rpt_vcdiff_encoder.js';
import { applyVcdiff } from '../scripts/IUP/rpt_vcdiff.js';

const inflate = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
const rnd = (n) => crypto.randomBytes(n);
let bad = 0, total = 0;

async function apply(delta, src, asBlob) {
    const out = [];
    await applyVcdiff({ delta: asBlob ? new Blob([delta]) : delta, source: new Blob([src]), sink: { write: async (u) => out.push(Buffer.from(u)) } });
    return Buffer.concat(out);
}
async function check(label, o, m) {
    total++;
    try {
        const r = await analyzeFilePair({ path: 'X', orig: new Blob([o]), mod: new Blob([m]) });
        if (r.kind !== 'delta') return;
        const delta = await inflate(r.payloadBytes);
        for (const asBlob of [false, true]) {
            const got = await apply(delta, o, asBlob);
            if (!got.equals(m)) throw new Error('resultado difere (blob=' + asBlob + ')');
        }
    } catch (e) { bad++; console.log('FALHOU', label, e.message); }
}

const W = 8 * 1024 * 1024;
for (const size of [W, W + 1, 2 * W - 5, 3 * W, 3 * W + 777, 20_000_123]) {
    const base = rnd(size);
    // edições nas bordas de janela e com tamanhos variados (acima de 4 KB para virar delta)
    for (const off of [0, W - 3000, W - 1, W, W + 5, 2 * W - 100, size - 6000]) {
        if (off < 0 || off + 6000 > size) continue;
        const m = Buffer.from(base); rnd(6000).copy(m, off);
        await check(`size=${size} off=${off}`, base, m);
    }
    const multi = Buffer.from(base);
    for (let k = 0; k < 40; k++) { const p = Math.floor(Math.random() * (size - 500)); rnd(300).copy(multi, p); }
    await check(`size=${size} multi`, base, multi);
    // tamanhos diferentes
    await check(`size=${size} insert`, base, Buffer.concat([base.subarray(0, 100), rnd(77), base.subarray(100)]));
    await check(`size=${size} truncate`, base, base.subarray(0, size - 1234));
    await check(`size=${size} append`, base, Buffer.concat([base, rnd(5000)]));
}
console.log(bad ? `${bad}/${total} FALHAS` : `${total} casos OK`);
process.exit(bad ? 1 : 0);
