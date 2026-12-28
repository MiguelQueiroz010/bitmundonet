// Round-trip do analisador single-pass. Rodar: node tests/rpt_analyzer_selftest.mjs
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { analyzeFilePair } from '../scripts/IUP/rpt_analyzer.js';
import { applyVcdiff } from '../scripts/IUP/rpt_vcdiff.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const inflate = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
const rnd = (n) => crypto.randomBytes(n);
let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };

async function roundTrip(o, m) {
    const r = await analyzeFilePair({ path: 'X', orig: new Blob([o]), mod: new Blob([m]) });
    if (r.kind === 'delta') {
        const delta = await inflate(r.payloadBytes);
        const out = [];
        await applyVcdiff({ delta, source: new Blob([o]), sink: { write: async (u) => out.push(Buffer.from(u)) } });
        assert.ok(Buffer.concat(out).equals(m), 'delta não reproduz o alvo');
        assert.equal(r.sha256, sha(m)); assert.equal(r.srcSha256, sha(o));
    }
    return r;
}

const base = rnd(20_000_000);
assert.equal((await roundTrip(base, base)).kind, 'same'); ok('idêntico → same (1 varredura)');

const few = Buffer.from(base); few[5_000_000] ^= 0xff; few.write('TRADUCAO', 17_000_000);
const rInj = await roundTrip(base, few);
assert.equal(rInj.kind, 'inject'); ok('poucos bytes → inject');

const mid = Buffer.from(base); rnd(100_000).copy(mid, 9_000_000);
const rDel = await roundTrip(base, mid);
assert.equal(rDel.kind, 'delta'); assert.ok(rDel.bytes < 130_000, 'delta grande: ' + rDel.bytes); ok(`edição de 100 KB no meio → delta ${rDel.bytes} B round-trip OK`);

const heavy = Buffer.from(base); rnd(10_000_000).copy(heavy, 2_000_000);
const rHeavy = await roundTrip(base, heavy);
assert.ok(['delta', 'replace'].includes(rHeavy.kind)); ok(`janelas com >20% alteradas → ${rHeavy.kind}`);

const grown = Buffer.concat([base.subarray(0, 7_000_000), rnd(5000), base.subarray(7_000_000)]);
const rGrow = await roundTrip(base, grown);
assert.equal(rGrow.kind, 'delta'); assert.ok(rGrow.bytes < 1_000_000, 'inserção: ' + rGrow.bytes); ok('tamanhos diferentes (inserção) → delta ' + rGrow.bytes + ' B');

const rNew = await roundTrip(null, rnd(1000)); assert.equal(rNew.kind, 'replace'); ok('arquivo novo → replace');
console.log(`\n${n} grupos de teste passaram.`);
