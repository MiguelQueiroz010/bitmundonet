import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as C from '../scripts/IUP/crypto_stuff.js';

const SALT = Buffer.from([0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0xF1, 0xF0, 0xEE, 0x21, 0x22, 0x45]);

function nodeEncrypt(password, data) {
  const derived = crypto.pbkdf2Sync(password, SALT, 1000, 48, 'sha1');
  const cipher = crypto.createCipheriv('aes-256-cbc', derived.subarray(0, 32), derived.subarray(32, 48));
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

function makeMemHandle() {
  const chunks = [];
  let closed = false;
  return {
    getBytes: () => Buffer.concat(chunks),
    getFile: async () => new Blob(chunks),
    createWritable: async () => ({
      write: async (u8) => { chunks.push(Buffer.from(u8)); },
      close: async () => { closed = true; },
      abort: async () => { chunks.length = 0; closed = true; },
    }),
    isClosed: () => closed,
  };
}

const pw = 'bit.raiden';

// 1) Compatibilidade bit-a-bit com node:crypto em vários tamanhos
for (const size of [0, 1, 15, 16, 17, 31, 32, 1024, 65537]) {
  const plain = crypto.randomBytes(size);
  const expectedCt = nodeEncrypt(pw, plain);
  const gotCt = await C.encryptBytes(pw, plain);
  assert.deepEqual(Buffer.from(gotCt), expectedCt, `encryptBytes mismatch for size=${size}`);
  const gotPt = await C.decryptBytes(pw, expectedCt);
  assert.deepEqual(Buffer.from(gotPt), plain, `decryptBytes mismatch for size=${size}`);
}
console.log('ok: encryptBytes/decryptBytes bit-a-bit == node:crypto (0..65537 B)');

// 2) decryptPrefixBytes sobre prefixo truncado (múltiplo e não-múltiplo de 16)
{
  const plain = crypto.randomBytes(200_000);
  const ct = nodeEncrypt(pw, plain);
  const prefAligned = await C.decryptPrefixBytes(pw, ct.subarray(0, 65536), false);
  assert.equal(prefAligned.length, 65536);
  assert.deepEqual(Buffer.from(prefAligned), plain.subarray(0, 65536));
  const prefUnaligned = await C.decryptPrefixBytes(pw, ct.subarray(0, 65543), false);
  assert.equal(prefUnaligned.length, 65536);
  assert.deepEqual(Buffer.from(prefUnaligned), plain.subarray(0, 65536));
  const whole = await C.decryptPrefixBytes(pw, ct, true);
  assert.deepEqual(Buffer.from(whole), plain);
}
console.log('ok: decryptPrefixBytes (truncado alinhado, não-alinhado e arquivo inteiro)');

// 3) Streaming multi-chunk (> 16 MB) encrypt + decrypt
{
  const size = 18 * 1024 * 1024 + 123;
  const plain = crypto.randomBytes(size);
  const expectedCt = nodeEncrypt(pw, plain);

  const encOut = makeMemHandle();
  const sink = await C.createEncryptSink(pw, encOut);
  // escreve em pedaços irregulares cruzando o limite de 16 MB
  let off = 0;
  for (const step of [5 * 1024 * 1024 + 7, 11 * 1024 * 1024 + 13, size]) {
    const end = Math.min(off + step, size);
    if (end > off) await sink.write(plain.subarray(off, end));
    off = end;
  }
  await sink.close();
  assert.equal(encOut.isClosed(), true);
  assert.deepEqual(encOut.getBytes(), expectedCt, 'createEncryptSink multi-chunk mismatch');

  const decOut = makeMemHandle();
  await C.decryptFileToHandle(pw, new Blob([expectedCt]), decOut);
  assert.deepEqual(decOut.getBytes(), plain, 'decryptFileToHandle multi-chunk mismatch');

  // Testa também createDecryptStream diretamente
  const reader = C.createDecryptStream(pw, new Blob([expectedCt])).getReader();
  const parts = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(Buffer.from(value));
  }
  assert.deepEqual(Buffer.concat(parts), plain, 'createDecryptStream multi-chunk mismatch');
}
console.log('ok: createEncryptSink / createDecryptStream / decryptFileToHandle (>16 MB multi-chunk)');

// 4) encryptFileToHandle / decryptFileToHandle em arquivo de 0 bytes e exatamente 16 MB
for (const size of [0, 16 * 1024 * 1024]) {
  const plain = crypto.randomBytes(size);
  const expectedCt = nodeEncrypt(pw, plain);
  const encOut = makeMemHandle();
  await C.encryptFileToHandle(pw, new Blob([plain]), encOut);
  assert.deepEqual(encOut.getBytes(), expectedCt, `encryptFileToHandle mismatch size=${size}`);
  const decOut = makeMemHandle();
  await C.decryptFileToHandle(pw, new Blob([expectedCt]), decOut);
  assert.deepEqual(decOut.getBytes(), plain, `decryptFileToHandle mismatch size=${size}`);
}
console.log('ok: casos de borda 0 B e exatamente 16 MB');

// 5) Senha errada falha na decriptação
{
  const plain = Buffer.from('RPTP\x00\x00<RPT/>secret');
  const ct = nodeEncrypt(pw, plain);
  await assert.rejects(C.decryptBytes('senha-errada', ct));
}
console.log('ok: senha errada rejeitada');
