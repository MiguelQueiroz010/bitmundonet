import crypto from 'node:crypto';
import { Md5 } from '../scripts/IUP/rpt_md5.js';
import { encryptBytes, decryptBytes } from '../scripts/IUP/crypto_stuff.js';
import { scanDiff } from '../scripts/IUP/rpt_builder.js';
import { encodeVcdiff } from '../scripts/IUP/rpt_vcdiff_encoder.js';
import { applyVcdiff } from '../scripts/IUP/rpt_vcdiff.js';
import { ISO9660 } from '../scripts/IUP/iso9660.js';
import { createIsoVfs } from '../scripts/IUP/iso_vfs.js';

const fmt = (mb, ms) => `${mb.toFixed(1)} MB em ${ms.toFixed(1)} ms (${(mb / (ms / 1000)).toFixed(1)} MB/s)`;

const SIZE = 32 * 1024 * 1024;
const buf = crypto.randomBytes(SIZE);

// 1) MD5 unrolled
{
  const t0 = performance.now();
  new Md5().update(buf).digestHex();
  const dt = performance.now() - t0;
  console.log('MD5 (unrolled):       ', fmt(SIZE / 1048576, dt));
}

// 2) AES-256-CBC WebCrypto
{
  const t0 = performance.now();
  const ct = await encryptBytes('bit.raiden', buf);
  const dtEnc = performance.now() - t0;
  const t1 = performance.now();
  await decryptBytes('bit.raiden', ct);
  const dtDec = performance.now() - t1;
  console.log('AES-256-CBC Encrypt:  ', fmt(SIZE / 1048576, dtEnc));
  console.log('AES-256-CBC Decrypt:  ', fmt(SIZE / 1048576, dtDec));
}

// 3) scanDiff 64-bit (idêntico)
{
  const blobA = new Blob([buf]);
  const blobB = new Blob([buf]);
  const t0 = performance.now();
  await scanDiff(blobA, blobB);
  const dt = performance.now() - t0;
  console.log('scanDiff 64-bit (=):  ', fmt(SIZE / 1048576, dt));
}

// 4) scanDiff 64-bit (early exit após 16 KB alterados)
{
  const mod = Buffer.from(buf);
  for (let i = 0; i < 16384; i++) mod[i] ^= 0xff;
  const t0 = performance.now();
  const res = await scanDiff(new Blob([buf]), new Blob([mod]));
  const dt = performance.now() - t0;
  console.log(`scanDiff early-exit:   ${dt.toFixed(1)} ms (earlyExit=${res.earlyExit})`);
}

// 5) VCDIFF encode + decode (edição leve em 32 MB)
{
  const mod = Buffer.from(buf);
  mod.write('TRADUCAO_PT_BR_TESTE', 1000000);
  mod.write('LEGENDA_FINAL_123456', 18000000);
  const chunks = [];
  const t0 = performance.now();
  await encodeVcdiff({
    source: new Blob([buf]), target: new Blob([mod]),
    sink: { write: async (u) => { chunks.push(u); } },
  });
  const dtEnc = performance.now() - t0;
  const delta = Buffer.concat(chunks);
  const t1 = performance.now();
  await applyVcdiff({
    delta: new Uint8Array(delta), source: new Blob([buf]),
    sink: { write: async () => {} },
  });
  const dtDec = performance.now() - t1;
  console.log('VCDIFF Encode (edit): ', fmt(SIZE / 1048576, dtEnc), `delta=${delta.length} B`);
  console.log('VCDIFF Decode (RAM):  ', fmt(SIZE / 1048576, dtDec));
}

// 6) BuildISO BufferedWriter (8 MB) + double-buffer (16 MB)
{
  const vfs = await createIsoVfs({
    isoFile: new Blob([buf]),
    tree: [{ name: 'DATA.BIN', lba: 0, size: buf.length }],
  });
  let totalBytes = 0, writeCalls = 0;
  const outStream = {
    getWriter: () => ({
      write: async (u8) => { totalBytes += u8.length; writeCalls++; },
      close: async () => {},
    }),
  };
  const t0 = performance.now();
  await ISO9660.BuildISO(vfs, outStream, {});
  const dt = performance.now() - t0;
  console.log('BuildISO (buffered):  ', fmt(totalBytes / 1048576, dt), `IPC writes=${writeCalls}`);
}
