import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as G from '../scripts/raiden_mips_guard.js';
import * as M from '../scripts/raiden_isometa.js';
import { ISO9660 } from '../scripts/IUP/iso9660.js';
import { createIsoVfs } from '../scripts/IUP/iso_vfs.js';

function makeFakeElf({ entry = 0x00100100, vaddr = 0x00100000, filesz = 0x2000, memsz = 0x4000, extraMarkers = false } = {}) {
  const phoff = 52;
  const codeOff = 0x80;
  const total = codeOff + filesz;
  const b = Buffer.alloc(total);
  // ELF32 MIPS LE header
  b.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1, 0], 0);
  b.writeUInt16LE(2, 16);      // ET_EXEC
  b.writeUInt16LE(8, 18);      // EM_MIPS
  b.writeUInt32LE(1, 20);      // EV_CURRENT
  b.writeUInt32LE(entry, 24);  // e_entry
  b.writeUInt32LE(phoff, 28);  // e_phoff
  b.writeUInt32LE(0, 32);      // e_shoff
  b.writeUInt16LE(52, 40);     // e_ehsize
  b.writeUInt16LE(32, 42);     // e_phentsize
  b.writeUInt16LE(1, 44);      // e_phnum
  // PT_LOAD
  b.writeUInt32LE(1, phoff + 0);       // p_type = PT_LOAD
  b.writeUInt32LE(codeOff, phoff + 4); // p_offset
  b.writeUInt32LE(vaddr, phoff + 8);   // p_vaddr
  b.writeUInt32LE(vaddr, phoff + 12);  // p_paddr
  b.writeUInt32LE(filesz, phoff + 16); // p_filesz
  b.writeUInt32LE(memsz, phoff + 20);  // p_memsz
  b.writeUInt32LE(7, phoff + 24);      // PF_R|PF_W|PF_X
  b.writeUInt32LE(64, phoff + 28);     // p_align

  // Put recognizable MIPS NOP / instruction at entry
  if (entry >= vaddr && entry + 4 <= vaddr + filesz) {
    b.writeUInt32LE(0x27BDFFF0, codeOff + (entry - vaddr)); // addiu $sp, $sp, -16
  }

  if (extraMarkers) {
    let p = codeOff + 0x200;
    const put = (tag, reserve, init = 0) => {
      b.write(tag, p, 'latin1');
      p += tag.length;
      if (init) b[p] = init;
      p += reserve;
    };
    put('RAIDENGRD1', 16);
    put('RAIDENSEC1', 4 + G.MAX_GUARD_SECTORS * 40);
    put('RAIDENCRDT', 256);
    put('RAIDENFAIL', 256);
    put('RAIDENMOK1', 16);
    put('RAIDENMFL1', 16);
    put('RAIDENGCP1', 1, 0);
  }
  return new Uint8Array(b);
}

// 1) inspectElf32 + MIPS encoders
{
  const elf = makeFakeElf();
  const info = G.inspectElf32(elf);
  assert.equal(info.entry, 0x00100100);
  assert.equal(info.loadSegments.length, 1);
  assert.equal(info.vaddrToFileOffset(0x00100100), 0x180);
  assert.equal(info.vaddrToFileOffset(0x02000000), -1);

  assert.equal(G.assembleMipsJal(0x01D00000, 0x00100100), (0x0C000000 | (0x01D00000 >>> 2)) >>> 0);
  assert.equal(G.assembleMipsJump(0x01D00000, 0x00100100), (0x08000000 | (0x01D00000 >>> 2)) >>> 0);
  assert.throws(() => G.assembleMipsJal(0x01D00002), /alinhado/);
  assert.throws(() => G.assembleMipsJal(0x20000000, 0x00100100), /256 MB/);
  console.log('ok: inspectElf32 + assembleMipsJal/Jump');
}

// 2) parseSectorSpecs
{
  assert.deepEqual(G.parseSectorSpecs(''), []);
  assert.deepEqual(G.parseSectorSpecs('16:1, 32:1, 0x100:2'), [
    { lba: 16, size: 2048 },
    { lba: 32, size: 2048 },
    { lba: 256, size: 4096 },
  ]);
  assert.throws(() => G.parseSectorSpecs('abc'), /inválida/);
  assert.throws(() => G.parseSectorSpecs('1,2,3,4,5,6,7,8,9'), /No máximo 8/);
  console.log('ok: parseSectorSpecs');
}

// 3) injectMipsGuardIntoElf (e_entry mode) + patchGuardHashesInPlace
{
  const game = makeFakeElf({ entry: 0x00100100, vaddr: 0x00100000, filesz: 0x2000, memsz: 0x4000 });
  const tpl = makeFakeElf({ entry: 0x01D00000, vaddr: 0x01D00000, filesz: 0x1000, memsz: 0x2000, extraMarkers: true });
  const h16 = crypto.createHash('sha256').update('sector16').digest();
  const res = G.injectMipsGuardIntoElf(game, tpl, {
    sectorChecks: [{ lba: 16, size: 2048, sha256: new Uint8Array(h16) }],
    credits: 'BitMundo',
    failText: 'ISO adulterada!',
  });

  const infoAfter = G.inspectElf32(res.elf);
  assert.equal(infoAfter.entry, 0x01D00000);
  assert.equal(infoAfter.phnum, 2);
  assert.equal(infoAfter.loadSegments.length, 2);
  assert.equal(infoAfter.shnum, 0);

  const read = G.readMipsGuardFromElf(res.elf);
  assert.equal(read.guard.origEntry, 0x00100100);
  assert.equal(read.guard.flags, 0);
  assert.equal(read.sectorChecks.length, 1);
  assert.equal(read.sectorChecks[0].lba, 16);
  assert.deepEqual(Buffer.from(read.sectorChecks[0].sha256), h16);
  assert.equal(read.credits, 'BitMundo');
  assert.equal(read.failText, 'ISO adulterada!');

  // Atualização in-place não muda tamanho do ELF
  const lenBefore = res.elf.length;
  const h32 = crypto.createHash('sha256').update('sector32').digest();
  G.patchGuardHashesInPlace(res.elf, res.guardFileOffset, {
    sectorChecks: [
      { lba: 16, size: 2048, sha256: new Uint8Array(h16) },
      { lba: 32, size: 2048, sha256: new Uint8Array(h32) },
    ],
    failMedia: { type: 'image', lba: 500, size: 640 * 448 * 4, width: 640, height: 448, durationSec: 0 },
  }, res.guardFileSize);
  assert.equal(res.elf.length, lenBefore);
  const read2 = G.readMipsGuardFromElf(res.elf);
  assert.equal(read2.sectorChecks.length, 2);
  assert.deepEqual(Buffer.from(read2.sectorChecks[1].sha256), h32);
  assert.equal(read2.failMedia.lba, 500);
  assert.equal(read2.failMedia.type, 'image');
  console.log('ok: injectMipsGuardIntoElf (e_entry) + patchGuardHashesInPlace');
}

// 4) injectMipsGuardIntoElf (custom hookVaddr jal mode)
{
  const game = makeFakeElf({ entry: 0x00100100, vaddr: 0x00100000, filesz: 0x2000, memsz: 0x4000 });
  const tpl = makeFakeElf({ entry: 0x01D00000, vaddr: 0x01D00000, filesz: 0x1000, memsz: 0x2000, extraMarkers: true });
  const res = G.injectMipsGuardIntoElf(game, tpl, {
    hookVaddr: 0x00100100,
    sectorChecks: [{ lba: 16, size: 2048 }],
  });
  const info = G.inspectElf32(res.elf);
  assert.equal(info.entry, 0x00100100); // e_entry preservado
  const fileOff = info.vaddrToFileOffset(0x00100100);
  const patchedInsn = new DataView(res.elf.buffer, res.elf.byteOffset).getUint32(fileOff, true);
  assert.equal(patchedInsn, G.assembleMipsJal(0x01D00000, 0x00100100));
  const read = G.readMipsGuardFromElf(res.elf);
  assert.equal(read.guard.flags, 1);
  assert.equal(read.guard.hookVaddr, 0x00100100);
  assert.equal(read.guard.origInsn, 0x27BDFFF0);
  console.log('ok: injectMipsGuardIntoElf (custom hookVaddr jal)');
}

// 5) detecção de colisão de memória
{
  const game = makeFakeElf({ entry: 0x00100100, vaddr: 0x00100000, filesz: 0x2000, memsz: 0x01E00000 });
  const tpl = makeFakeElf({ entry: 0x01D00000, vaddr: 0x01D00000, filesz: 0x1000, memsz: 0x2000, extraMarkers: true });
  assert.throws(() => G.injectMipsGuardIntoElf(game, tpl, {}), /Colisão de memória/);
  console.log('ok: detecção de colisão de memória entre jogo e guard');
}

// 6) fetchGuardTemplate
{
  const tpl = makeFakeElf({ entry: 0x01D00000, vaddr: 0x01D00000, filesz: 0x1000, memsz: 0x2000, extraMarkers: true });
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => tpl.buffer });
    assert.ok((await G.fetchGuardTemplate()) instanceof Uint8Array);
    globalThis.fetch = async () => ({ ok: false });
    assert.equal(await G.fetchGuardTemplate(), null);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('ok: fetchGuardTemplate');
}

// 7) BuildISO single-pass (isoMeta + prepareTree + onLayoutReady + overrideBytes + extraMediaBlocks)
{
  const S = 2048;
  const gameElf = makeFakeElf({ entry: 0x00100100, vaddr: 0x00100000, filesz: 0x2000, memsz: 0x4000 });
  const guardTpl = makeFakeElf({ entry: 0x01D00000, vaddr: 0x01D00000, filesz: 0x1000, memsz: 0x2000, extraMarkers: true });
  const cnfBytes = Buffer.from('BOOT2 = cdrom0:\\SLUS_214.19;1\r\nVER = 1.00\r\n');
  const failImg = new Uint8Array(64 * 448 * 4).fill(0x42);

  // Monta um Blob simples com esses arquivos e cria uma VFS
  const srcIso = new Uint8Array(100 * S);
  srcIso.set(cnfBytes, 20 * S);
  srcIso.set(gameElf, 21 * S);
  const vfs = await createIsoVfs({
    isoFile: new Blob([srcIso]),
    tree: [
      { name: 'SYSTEM.CNF', lba: 20, size: cnfBytes.length },
      { name: 'SLUS_214.19', lba: 21, size: gameElf.length },
    ],
  });

  const chunks = [];
  const outStream = {
    getWriter: () => ({
      write: async (u8) => { chunks.push(Buffer.from(u8)); },
      close: async () => {},
    }),
  };

  let injected = null, bootNode = null, pvdSha = null, udfPvdSha = null, elfLba = 0, elfSize = 0, tailLba = 0;
  await ISO9660.BuildISO(vfs, outStream, {
    isoMeta: { volumeId: 'RAIDEN_GUARD', publisherId: 'BitMundo', dates: { modified: 'now' } },
    prepareTree: async ({ allFiles }) => {
      bootNode = allFiles.find(f => f.name === 'SLUS_214.19');
      const orig = new Uint8Array(await (await bootNode.handle.getFile()).arrayBuffer());
      injected = G.injectMipsGuardIntoElf(orig, guardTpl, { failText: 'Sem revenda!' });
      bootNode.overrideBytes = injected.elf;
      bootNode.size = injected.elf.length;
      return { extraTailSectors: Math.ceil(failImg.length / S) };
    },
    onLayoutReady: async ({ pvdSector, udfPvdSector, udfPvdLba, tailStartLba }) => {
      elfLba = bootNode.isoLba;
      elfSize = bootNode.size;
      tailLba = tailStartLba;
      pvdSha = new Uint8Array(crypto.createHash('sha256').update(pvdSector).digest());
      udfPvdSha = new Uint8Array(crypto.createHash('sha256').update(udfPvdSector).digest());
      G.patchGuardHashesInPlace(bootNode.overrideBytes, injected.guardFileOffset, {
        sectorChecks: [
          { lba: 16, size: S, sha256: pvdSha },
          { lba: udfPvdLba, size: S, sha256: udfPvdSha },
        ],
        failMedia: { type: 'image', lba: tailStartLba, size: failImg.length, width: 64, height: 448, durationSec: 0 },
      }, injected.guardFileSize);
      return { extraMediaBlocks: [failImg] };
    },
  });

  const iso = Buffer.concat(chunks);
  assert.equal(iso.subarray(16 * S + 40, 16 * S + 52).toString('ascii'), 'RAIDEN_GUARD');
  assert.equal(iso.subarray(16 * S + 318, 16 * S + 326).toString('ascii'), 'BitMundo');

  // O SHA-256 gravado dentro do ELF da ISO final precisa bater com os setores 16 e 32 REAIS da ISO final!
  const elfInIso = new Uint8Array(iso.subarray(elfLba * S, elfLba * S + elfSize));
  const read = G.readMipsGuardFromElf(elfInIso);
  assert.equal(read.failText, 'Sem revenda!');
  assert.deepEqual(read.sectorChecks[0].sha256, new Uint8Array(crypto.createHash('sha256').update(iso.subarray(16 * S, 17 * S)).digest()));
  assert.deepEqual(read.sectorChecks[1].sha256, new Uint8Array(crypto.createHash('sha256').update(iso.subarray(32 * S, 33 * S)).digest()));
  assert.deepEqual(new Uint8Array(iso.subarray(tailLba * S, tailLba * S + failImg.length)), failImg);
  console.log('ok: BuildISO single-pass (isoMeta + guard MIPS + SHA-256 real dos setores 16/32 + failMedia)');
}

// 8) Fallback raiden_isometa.js verifySectors
{
  const S = 2048;
  const iso = Buffer.alloc(60 * S);
  const cnf = Buffer.from('BOOT2 = cdrom0:\\SLUS_214.19;1\r\n');
  const elf = makeFakeElf();
  cnf.copy(iso, 19 * S);
  Buffer.from(elf).copy(iso, 20 * S);
  const dirRec = (name, lba, size, isDir = false) => {
    const id = Buffer.from(name, 'latin1');
    const len = 33 + id.length + (id.length % 2 === 0 ? 1 : 0);
    const b = Buffer.alloc(len);
    b[0] = len; b.writeUInt32LE(lba, 2); b.writeUInt32BE(lba, 6);
    b.writeUInt32LE(size, 10); b.writeUInt32BE(size, 14);
    b[25] = isDir ? 2 : 0; b[32] = id.length; id.copy(b, 33);
    return b;
  };
  Buffer.concat([dirRec('\0', 18, S, true), dirRec('\x01', 18, S, true), dirRec('SYSTEM.CNF;1', 19, cnf.length), dirRec('SLUS_214.19;1', 20, elf.length)]).copy(iso, 18 * S);
  const pvd = Buffer.alloc(S); pvd[0] = 1; pvd.write('CD001', 1); pvd[6] = 1;
  dirRec('\0', 18, S, true).copy(pvd, 156); pvd.copy(iso, 16 * S);

  const tpl = new Uint8Array(4096); let p = 200;
  const mk = (s, n) => { tpl.set(new TextEncoder().encode(s), p); p += s.length + n; };
  mk('RAIDENBOOT', 40); mk('RAIDENCREDIT', 256); mk('RAIDENHASH1', 82); mk('RAIDENMEDIA', 16); mk('RAIDENFAIL', 256);

  const res = await M.buildCreditsWrapperPatches(M.bufferReader(new Uint8Array(iso)), tpl, {
    verifySectors: [{ lba: 16, size: S }, { lba: 18, size: S }],
  });
  const marks = M.readWrapperMarkers(res.append.data.subarray(0, res.wrapSize));
  assert.equal(marks.extra.length, 2);
  assert.equal(marks.extra[0].lba, 16);
  assert.deepEqual(marks.extra[0].sha256, new Uint8Array(crypto.createHash('sha256').update(iso.subarray(16 * S, 17 * S)).digest()));
  assert.equal(marks.extra[1].lba, 18);
  console.log('ok: raiden_isometa verifySectors fallback (RAIDENHASH1)');
}

console.log('\nTodos os testes de MIPS guard passaram.');
