/**
 * rpt_md5.js
 * MD5 (RFC 1321) incremental em JS puro, otimizado para ISOs de vários GB.
 *
 * Diferenças para a versão antiga (md5_worker.js):
 *  - lê as palavras direto do buffer do chunk (Int32Array), sem copiar o chunk nem alocar um Array por bloco de 64 B;
 *  - só aritmética int32 (`| 0`), sem `& 0xFFFFFFFF` em doubles;
 *  - tabelas K/S pré-computadas e 4 laços de 16 passos sem desvio interno.
 * Assume CPU little-endian (todos os navegadores/dispositivos relevantes).
 */

const K = new Int32Array(64);
for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;

/** Processa 1 bloco de 64 bytes = 16 palavras de `m` a partir de `o` (64 rodadas desenroladas). */
function block(st, m, o) {
    let a = st[0], b = st[1], c = st[2], d = st[3], t = 0;
    const m0 = m[o], m1 = m[o + 1], m2 = m[o + 2], m3 = m[o + 3];
    const m4 = m[o + 4], m5 = m[o + 5], m6 = m[o + 6], m7 = m[o + 7];
    const m8 = m[o + 8], m9 = m[o + 9], m10 = m[o + 10], m11 = m[o + 11];
    const m12 = m[o + 12], m13 = m[o + 13], m14 = m[o + 14], m15 = m[o + 15];

    // Round 1 (FF)
    t = (a + ((b & c) | (~b & d)) + m0 + K[0]) | 0;  a = (b + ((t << 7) | (t >>> 25))) | 0;
    t = (d + ((a & b) | (~a & c)) + m1 + K[1]) | 0;  d = (a + ((t << 12) | (t >>> 20))) | 0;
    t = (c + ((d & a) | (~d & b)) + m2 + K[2]) | 0;  c = (d + ((t << 17) | (t >>> 15))) | 0;
    t = (b + ((c & d) | (~c & a)) + m3 + K[3]) | 0;  b = (c + ((t << 22) | (t >>> 10))) | 0;
    t = (a + ((b & c) | (~b & d)) + m4 + K[4]) | 0;  a = (b + ((t << 7) | (t >>> 25))) | 0;
    t = (d + ((a & b) | (~a & c)) + m5 + K[5]) | 0;  d = (a + ((t << 12) | (t >>> 20))) | 0;
    t = (c + ((d & a) | (~d & b)) + m6 + K[6]) | 0;  c = (d + ((t << 17) | (t >>> 15))) | 0;
    t = (b + ((c & d) | (~c & a)) + m7 + K[7]) | 0;  b = (c + ((t << 22) | (t >>> 10))) | 0;
    t = (a + ((b & c) | (~b & d)) + m8 + K[8]) | 0;  a = (b + ((t << 7) | (t >>> 25))) | 0;
    t = (d + ((a & b) | (~a & c)) + m9 + K[9]) | 0;  d = (a + ((t << 12) | (t >>> 20))) | 0;
    t = (c + ((d & a) | (~d & b)) + m10 + K[10]) | 0; c = (d + ((t << 17) | (t >>> 15))) | 0;
    t = (b + ((c & d) | (~c & a)) + m11 + K[11]) | 0; b = (c + ((t << 22) | (t >>> 10))) | 0;
    t = (a + ((b & c) | (~b & d)) + m12 + K[12]) | 0; a = (b + ((t << 7) | (t >>> 25))) | 0;
    t = (d + ((a & b) | (~a & c)) + m13 + K[13]) | 0; d = (a + ((t << 12) | (t >>> 20))) | 0;
    t = (c + ((d & a) | (~d & b)) + m14 + K[14]) | 0; c = (d + ((t << 17) | (t >>> 15))) | 0;
    t = (b + ((c & d) | (~c & a)) + m15 + K[15]) | 0; b = (c + ((t << 22) | (t >>> 10))) | 0;

    // Round 2 (GG)
    t = (a + ((b & d) | (c & ~d)) + m1 + K[16]) | 0;  a = (b + ((t << 5) | (t >>> 27))) | 0;
    t = (d + ((a & c) | (b & ~c)) + m6 + K[17]) | 0;  d = (a + ((t << 9) | (t >>> 23))) | 0;
    t = (c + ((d & b) | (a & ~b)) + m11 + K[18]) | 0; c = (d + ((t << 14) | (t >>> 18))) | 0;
    t = (b + ((c & a) | (d & ~a)) + m0 + K[19]) | 0;  b = (c + ((t << 20) | (t >>> 12))) | 0;
    t = (a + ((b & d) | (c & ~d)) + m5 + K[20]) | 0;  a = (b + ((t << 5) | (t >>> 27))) | 0;
    t = (d + ((a & c) | (b & ~c)) + m10 + K[21]) | 0; d = (a + ((t << 9) | (t >>> 23))) | 0;
    t = (c + ((d & b) | (a & ~b)) + m15 + K[22]) | 0; c = (d + ((t << 14) | (t >>> 18))) | 0;
    t = (b + ((c & a) | (d & ~a)) + m4 + K[23]) | 0;  b = (c + ((t << 20) | (t >>> 12))) | 0;
    t = (a + ((b & d) | (c & ~d)) + m9 + K[24]) | 0;  a = (b + ((t << 5) | (t >>> 27))) | 0;
    t = (d + ((a & c) | (b & ~c)) + m14 + K[25]) | 0; d = (a + ((t << 9) | (t >>> 23))) | 0;
    t = (c + ((d & b) | (a & ~b)) + m3 + K[26]) | 0;  c = (d + ((t << 14) | (t >>> 18))) | 0;
    t = (b + ((c & a) | (d & ~a)) + m8 + K[27]) | 0;  b = (c + ((t << 20) | (t >>> 12))) | 0;
    t = (a + ((b & d) | (c & ~d)) + m13 + K[28]) | 0; a = (b + ((t << 5) | (t >>> 27))) | 0;
    t = (d + ((a & c) | (b & ~c)) + m2 + K[29]) | 0;  d = (a + ((t << 9) | (t >>> 23))) | 0;
    t = (c + ((d & b) | (a & ~b)) + m7 + K[30]) | 0;  c = (d + ((t << 14) | (t >>> 18))) | 0;
    t = (b + ((c & a) | (d & ~a)) + m12 + K[31]) | 0; b = (c + ((t << 20) | (t >>> 12))) | 0;

    // Round 3 (HH)
    t = (a + (b ^ c ^ d) + m5 + K[32]) | 0;  a = (b + ((t << 4) | (t >>> 28))) | 0;
    t = (d + (a ^ b ^ c) + m8 + K[33]) | 0;  d = (a + ((t << 11) | (t >>> 21))) | 0;
    t = (c + (d ^ a ^ b) + m11 + K[34]) | 0; c = (d + ((t << 16) | (t >>> 16))) | 0;
    t = (b + (c ^ d ^ a) + m14 + K[35]) | 0; b = (c + ((t << 23) | (t >>> 9))) | 0;
    t = (a + (b ^ c ^ d) + m1 + K[36]) | 0;  a = (b + ((t << 4) | (t >>> 28))) | 0;
    t = (d + (a ^ b ^ c) + m4 + K[37]) | 0;  d = (a + ((t << 11) | (t >>> 21))) | 0;
    t = (c + (d ^ a ^ b) + m7 + K[38]) | 0;  c = (d + ((t << 16) | (t >>> 16))) | 0;
    t = (b + (c ^ d ^ a) + m10 + K[39]) | 0; b = (c + ((t << 23) | (t >>> 9))) | 0;
    t = (a + (b ^ c ^ d) + m13 + K[40]) | 0; a = (b + ((t << 4) | (t >>> 28))) | 0;
    t = (d + (a ^ b ^ c) + m0 + K[41]) | 0;  d = (a + ((t << 11) | (t >>> 21))) | 0;
    t = (c + (d ^ a ^ b) + m3 + K[42]) | 0;  c = (d + ((t << 16) | (t >>> 16))) | 0;
    t = (b + (c ^ d ^ a) + m6 + K[43]) | 0;  b = (c + ((t << 23) | (t >>> 9))) | 0;
    t = (a + (b ^ c ^ d) + m9 + K[44]) | 0;  a = (b + ((t << 4) | (t >>> 28))) | 0;
    t = (d + (a ^ b ^ c) + m12 + K[45]) | 0; d = (a + ((t << 11) | (t >>> 21))) | 0;
    t = (c + (d ^ a ^ b) + m15 + K[46]) | 0; c = (d + ((t << 16) | (t >>> 16))) | 0;
    t = (b + (c ^ d ^ a) + m2 + K[47]) | 0;  b = (c + ((t << 23) | (t >>> 9))) | 0;

    // Round 4 (II)
    t = (a + (c ^ (b | ~d)) + m0 + K[48]) | 0;  a = (b + ((t << 6) | (t >>> 26))) | 0;
    t = (d + (b ^ (a | ~c)) + m7 + K[49]) | 0;  d = (a + ((t << 10) | (t >>> 22))) | 0;
    t = (c + (a ^ (d | ~b)) + m14 + K[50]) | 0; c = (d + ((t << 15) | (t >>> 17))) | 0;
    t = (b + (d ^ (c | ~a)) + m5 + K[51]) | 0;  b = (c + ((t << 21) | (t >>> 11))) | 0;
    t = (a + (c ^ (b | ~d)) + m12 + K[52]) | 0; a = (b + ((t << 6) | (t >>> 26))) | 0;
    t = (d + (b ^ (a | ~c)) + m3 + K[53]) | 0;  d = (a + ((t << 10) | (t >>> 22))) | 0;
    t = (c + (a ^ (d | ~b)) + m10 + K[54]) | 0; c = (d + ((t << 15) | (t >>> 17))) | 0;
    t = (b + (d ^ (c | ~a)) + m1 + K[55]) | 0;  b = (c + ((t << 21) | (t >>> 11))) | 0;
    t = (a + (c ^ (b | ~d)) + m8 + K[56]) | 0;  a = (b + ((t << 6) | (t >>> 26))) | 0;
    t = (d + (b ^ (a | ~c)) + m15 + K[57]) | 0; d = (a + ((t << 10) | (t >>> 22))) | 0;
    t = (c + (a ^ (d | ~b)) + m6 + K[58]) | 0;  c = (d + ((t << 15) | (t >>> 17))) | 0;
    t = (b + (d ^ (c | ~a)) + m13 + K[59]) | 0; b = (c + ((t << 21) | (t >>> 11))) | 0;
    t = (a + (c ^ (b | ~d)) + m4 + K[60]) | 0;  a = (b + ((t << 6) | (t >>> 26))) | 0;
    t = (d + (b ^ (a | ~c)) + m11 + K[61]) | 0; d = (a + ((t << 10) | (t >>> 22))) | 0;
    t = (c + (a ^ (d | ~b)) + m2 + K[62]) | 0;  c = (d + ((t << 15) | (t >>> 17))) | 0;
    t = (b + (d ^ (c | ~a)) + m9 + K[63]) | 0;  b = (c + ((t << 21) | (t >>> 11))) | 0;

    st[0] = (st[0] + a) | 0; st[1] = (st[1] + b) | 0; st[2] = (st[2] + c) | 0; st[3] = (st[3] + d) | 0;
}

export class Md5 {
    constructor() {
        this.st = new Int32Array([1732584193, -271733879, -1732584194, 271733878]);
        this.buf = new Uint8Array(64);
        this.buf32 = new Int32Array(this.buf.buffer);
        this.bufLen = 0;
        this.total = 0;
    }

    update(u8) {
        const n = u8.length;
        this.total += n;
        let i = 0;
        if (this.bufLen) {                                    // completa o bloco pendente
            const take = Math.min(64 - this.bufLen, n);
            this.buf.set(u8.subarray(0, take), this.bufLen);
            this.bufLen += take; i = take;
            if (this.bufLen < 64) return this;
            block(this.st, this.buf32, 0); this.bufLen = 0;
        }
        const blocks = (n - i) >>> 6;
        if (blocks) {
            if (((u8.byteOffset + i) & 3) === 0) {            // caminho rápido: lê direto do buffer do chunk
                const m = new Int32Array(u8.buffer, u8.byteOffset + i, blocks * 16);
                for (let k = 0; k < blocks; k++) block(this.st, m, k * 16);
            } else {                                          // desalinhado: copia cada bloco para o buffer interno
                for (let k = 0; k < blocks; k++) {
                    this.buf.set(u8.subarray(i + k * 64, i + k * 64 + 64), 0);
                    block(this.st, this.buf32, 0);
                }
            }
            i += blocks * 64;
        }
        if (i < n) { this.buf.set(u8.subarray(i), 0); this.bufLen = n - i; }
        return this;
    }

    digestHex() {
        const padLen = (this.bufLen < 56 ? 56 : 120) - this.bufLen;
        const pad = new Uint8Array(padLen + 8);
        pad[0] = 0x80;
        const dv = new DataView(pad.buffer);
        const bits = this.total * 8;
        dv.setUint32(padLen, bits >>> 0, true);
        dv.setUint32(padLen + 4, Math.floor(bits / 4294967296) >>> 0, true);
        const saved = this.total;
        this.update(pad);
        this.total = saved;
        let out = '';
        for (let w = 0; w < 4; w++) {
            const x = this.st[w];
            for (let j = 0; j < 4; j++) out += ((x >>> (j * 8)) & 0xff).toString(16).padStart(2, '0');
        }
        return out;
    }
}
