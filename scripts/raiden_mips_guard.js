/**
 * raiden_mips_guard.js
 * Injeta uma trava MIPS de verificação de setor (raiden_guard.elf) diretamente no executável
 * de boot do jogo PS2 (SLUS/SLES/SLPM), sem precisar alterar BOOT2 nem adicionar RAIDEN.ELF.
 *
 * Funciona no navegador e no Node 19+ (WebCrypto).
 */

export const GUARD_URL = '/scripts/raiden_guard.elf';
export const MAX_GUARD_SECTORS = 8;
export const GUARD_FAIL_TEXT_MAX = 255;
export const GUARD_DEFAULT_BASE = 0x01D00000;
export const GUARD_MEDIA_TYPE = Object.freeze({ NONE: 0, IMAGE: 1, MOVIE_PSS: 2 });

const M_GRD  = 'RAIDENGRD1'; // + u32 orig_entry, u32 hook_vaddr, u32 orig_insn, u8 flags, u8[3] rsv (16 B)
const M_SEC  = 'RAIDENSEC1'; // + u16 count, u16 rsv, 8 * (u32 lba, u32 size, u8[32] sha) (324 B)
const M_CRED = 'RAIDENCRDT'; // + u8 len, char[255] (256 B)
const M_FAIL = 'RAIDENFAIL'; // + u8 len, char[255] (256 B)
const M_MOK  = 'RAIDENMOK1'; // + u8 type, u32 lba, u32 size, u16 w, u16 h, u16 dur, u8 rsv (16 B)
const M_MFL  = 'RAIDENMFL1'; // + u8 type, u32 lba, u32 size, u16 w, u16 h, u16 dur, u8 rsv (16 B)
const M_CAPS = 'RAIDENGCP1'; // + u8 caps (1 B)

const ALL_MARKERS = [M_GRD, M_SEC, M_CRED, M_FAIL, M_MOK, M_MFL, M_CAPS];

const enc = new TextEncoder();
const dec = new TextDecoder();

const u16le = (u8, o) => (u8[o] | (u8[o + 1] << 8)) & 0xffff;
const u32le = (u8, o) => (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0;
function putU16le(u8, o, v) { u8[o] = v & 255; u8[o + 1] = (v >>> 8) & 255; }
function putU32le(u8, o, v) { u8[o] = v & 255; u8[o + 1] = (v >>> 8) & 255; u8[o + 2] = (v >>> 16) & 255; u8[o + 3] = (v >>> 24) & 255; }
const alignUp = (v, a) => (v + (a - 1)) & ~(a - 1);

function findMarker(buf, marker, startOff = 0, endOff = buf.length) {
  const m = enc.encode(marker);
  const lim = Math.min(endOff, buf.length) - m.length;
  outer: for (let i = startOff; i <= lim; i++) {
    for (let j = 0; j < m.length; j++) if (buf[i + j] !== m[j]) continue outer;
    return i + m.length;
  }
  return -1;
}

function requireMarker(buf, marker, minAfter, startOff = 0, endOff = buf.length) {
  const off = findMarker(buf, marker, startOff, endOff);
  if (off === -1) throw new Error(`Marcador "${marker}" não encontrado no template raiden_guard.elf.`);
  if (off + minAfter > endOff) throw new Error(`Espaço insuficiente após "${marker}" no raiden_guard.elf.`);
  return off;
}

// ───────────── ELF32 MIPS inspection ─────────────

export function inspectElf32(u8) {
  if (!(u8 instanceof Uint8Array) || u8.length < 52) {
    throw new Error('Arquivo não é um ELF32 válido (tamanho insuficiente).');
  }
  if (u8[0] !== 0x7f || u8[1] !== 0x45 || u8[2] !== 0x4c || u8[3] !== 0x46) {
    throw new Error('Assinatura ELF (7F 45 4C 46) ausente.');
  }
  if (u8[4] !== 1) throw new Error('Apenas ELF32 é suportado.');
  if (u8[5] !== 1) throw new Error('Apenas ELF little-endian (PS2) é suportado.');

  const type = u16le(u8, 16);
  const machine = u16le(u8, 18);
  if (machine !== 8) throw new Error(`Arquitetura ELF inválida (esperado MIPS=8, encontrado ${machine}).`);

  const entry = u32le(u8, 24);
  const phoff = u32le(u8, 28);
  const shoff = u32le(u8, 32);
  const flags = u32le(u8, 36);
  const ehsize = u16le(u8, 40);
  const phentsize = u16le(u8, 42);
  const phnum = u16le(u8, 44);
  const shentsize = u16le(u8, 46);
  const shnum = u16le(u8, 48);
  const shstrndx = u16le(u8, 50);

  if (phoff + phnum * phentsize > u8.length) {
    throw new Error('Program Header Table fora dos limites do ELF.');
  }

  const phdrs = [];
  const loadSegments = [];
  let maxVaddrEnd = 0;

  for (let i = 0; i < phnum; i++) {
    const o = phoff + i * phentsize;
    const p = {
      index: i,
      type: u32le(u8, o),
      offset: u32le(u8, o + 4),
      vaddr: u32le(u8, o + 8),
      paddr: u32le(u8, o + 12),
      filesz: u32le(u8, o + 16),
      memsz: u32le(u8, o + 20),
      flags: u32le(u8, o + 24),
      align: u32le(u8, o + 28),
    };
    phdrs.push(p);
    if (p.type === 1) {
      loadSegments.push(p);
      const end = (p.vaddr + p.memsz) >>> 0;
      if (end > maxVaddrEnd) maxVaddrEnd = end;
    }
  }

  const vaddrToFileOffset = (vaddr) => {
    const va = vaddr >>> 0;
    for (const s of loadSegments) {
      if (va >= s.vaddr && va < s.vaddr + s.filesz) {
        return s.offset + (va - s.vaddr);
      }
    }
    return -1;
  };

  return {
    type, machine, entry, phoff, shoff, flags, ehsize, phentsize, phnum,
    shentsize, shnum, shstrndx, phdrs, loadSegments, maxVaddrEnd, vaddrToFileOffset,
  };
}

// ───────────── Encoders de instruções MIPS R5900 ─────────────

export function assembleMipsJal(targetVaddr, pcVaddr = targetVaddr) {
  const t = targetVaddr >>> 0;
  if ((t & 3) !== 0) throw new Error(`Endereço alvo MIPS deve ser alinhado a 4 bytes: 0x${t.toString(16)}`);
  if (pcVaddr !== undefined && (((pcVaddr >>> 0) + 4) & 0xF0000000) !== (t & 0xF0000000)) {
    throw new Error(`Endereço alvo 0x${t.toString(16)} fora da região de 256 MB de PC=0x${(pcVaddr >>> 0).toString(16)}.`);
  }
  return (0x0C000000 | ((t >>> 2) & 0x03FFFFFF)) >>> 0;
}

export function assembleMipsJump(targetVaddr, pcVaddr = targetVaddr) {
  const t = targetVaddr >>> 0;
  if ((t & 3) !== 0) throw new Error(`Endereço alvo MIPS deve ser alinhado a 4 bytes: 0x${t.toString(16)}`);
  if (pcVaddr !== undefined && (((pcVaddr >>> 0) + 4) & 0xF0000000) !== (t & 0xF0000000)) {
    throw new Error(`Endereço alvo 0x${t.toString(16)} fora da região de 256 MB de PC=0x${(pcVaddr >>> 0).toString(16)}.`);
  }
  return (0x08000000 | ((t >>> 2) & 0x03FFFFFF)) >>> 0;
}

// ───────────── Parser de especificação de setores ("LBA:setores") ─────────────

/**
 * Converte string como "16:1, 32:1, 256:2" em [{ lba, size }] (size em bytes).
 */
export function parseSectorSpecs(str, sectorSize = 2048) {
  const out = [];
  const raw = String(str || '').trim();
  if (!raw) return out;
  for (const part of raw.split(',')) {
    const tok = part.trim();
    if (!tok) continue;
    const m = tok.match(/^(\d+|0x[0-9a-f]+)(?:\s*:\s*(\d+))?$/i);
    if (!m) throw new Error(`Especificação de setor inválida: "${tok}" (use LBA ou LBA:qtd, ex.: 16:1, 32:1).`);
    const lba = m[1].toLowerCase().startsWith('0x') ? parseInt(m[1], 16) : parseInt(m[1], 10);
    const count = m[2] ? parseInt(m[2], 10) : 1;
    if (!Number.isSafeInteger(lba) || lba < 0) throw new Error(`LBA inválido: "${tok}".`);
    if (!Number.isInteger(count) || count < 1 || count > 65536) throw new Error(`Quantidade de setores inválida em "${tok}" (1..65536).`);
    out.push({ lba, size: count * sectorSize });
  }
  if (out.length > MAX_GUARD_SECTORS) {
    throw new Error(`No máximo ${MAX_GUARD_SECTORS} verificações de setor são suportadas.`);
  }
  return out;
}

// ───────────── Fetch e validação do template ─────────────

export async function fetchGuardTemplate(url = GUARD_URL) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    const u8 = new Uint8Array(await res.arrayBuffer());
    const info = inspectElf32(u8);
    if (!info.loadSegments.length) return null;
    for (const m of ALL_MARKERS) {
      if (findMarker(u8, m) === -1) return null;
    }
    return u8;
  } catch (_) {
    return null;
  }
}

// ───────────── Escrita de mídia/texto nos marcadores ─────────────

function writeTextMarker(buf, marker, text, startOff, endOff) {
  const off = requireMarker(buf, marker, 256, startOff, endOff);
  const bytes = enc.encode(text || '');
  if (bytes.length > GUARD_FAIL_TEXT_MAX) {
    throw new Error(`Texto de ${marker} excede ${GUARD_FAIL_TEXT_MAX} bytes UTF-8.`);
  }
  buf.fill(0, off, off + 256);
  buf[off] = bytes.length;
  if (bytes.length) buf.set(bytes, off + 1);
}

function writeMediaMarker(buf, marker, media, startOff, endOff) {
  const off = requireMarker(buf, marker, 16, startOff, endOff);
  if (!media || !media.type || media.type === GUARD_MEDIA_TYPE.NONE || media.type === 'none') {
    buf.fill(0, off, off + 16);
    return;
  }
  const typeCode = typeof media.type === 'number'
    ? media.type
    : media.type === 'image' ? GUARD_MEDIA_TYPE.IMAGE
    : media.type === 'movie' ? GUARD_MEDIA_TYPE.MOVIE_PSS
    : 0;
  buf[off] = typeCode;
  putU32le(buf, off + 1, media.lba >>> 0);
  putU32le(buf, off + 5, media.size >>> 0);
  putU16le(buf, off + 9, media.width || 0);
  putU16le(buf, off + 11, media.height || 0);
  putU16le(buf, off + 13, media.durationSec || 0);
  buf[off + 15] = 0;
}

function writeSectorTable(buf, sectorChecks, startOff, endOff) {
  const off = requireMarker(buf, M_SEC, 4 + MAX_GUARD_SECTORS * 40, startOff, endOff);
  const list = sectorChecks || [];
  if (list.length > MAX_GUARD_SECTORS) {
    throw new Error(`Trava MIPS suporta no máximo ${MAX_GUARD_SECTORS} verificações de setor (recebido ${list.length}).`);
  }
  buf.fill(0, off, off + 4 + MAX_GUARD_SECTORS * 40);
  putU16le(buf, off, list.length);
  putU16le(buf, off + 2, 0);
  let p = off + 4;
  for (const e of list) {
    putU32le(buf, p, e.lba >>> 0);
    putU32le(buf, p + 4, e.size >>> 0);
    if (e.sha256) {
      if (e.sha256 instanceof Uint8Array) {
        if (e.sha256.length !== 32) throw new Error('Hash SHA-256 inválido (esperado 32 bytes).');
        buf.set(e.sha256, p + 8);
      } else if (typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(e.sha256)) {
        for (let i = 0; i < 32; i++) buf[p + 8 + i] = parseInt(e.sha256.slice(i * 2, i * 2 + 2), 16);
      } else {
        throw new Error('Hash SHA-256 de setor malformado.');
      }
    }
    p += 40;
  }
}

// ───────────── Injeção no ELF do jogo ─────────────

/**
 * Injeta o segmento PT_LOAD do raiden_guard.elf no fim do ELF do jogo, realoca a Program Header Table
 * e redireciona e_entry (ou injeta um `jal` em `opts.hookVaddr`).
 *
 * @param {Uint8Array} gameElfBytes
 * @param {Uint8Array} guardTemplateBytes
 * @param {object} [opts]
 * @param {Array<{lba:number,size:number,sha256?:Uint8Array|string}>} [opts.sectorChecks]
 * @param {string} [opts.credits]
 * @param {string} [opts.failText]
 * @param {object} [opts.okMedia]    { type, lba, size, width, height, durationSec }
 * @param {object} [opts.failMedia]  { type, lba, size, width, height, durationSec }
 * @param {number} [opts.hookVaddr]  opcional: endereço virtual MIPS onde gravar `jal guardEntry`
 * @returns {{ elf: Uint8Array, guardVaddr: number, guardEntry: number, origEntry: number, sectorChecksCount: number, guardFileOffset: number, guardFileSize: number }}
 */
export function injectMipsGuardIntoElf(gameElfBytes, guardTemplateBytes, opts = {}) {
  const game = inspectElf32(gameElfBytes);
  const guard = inspectElf32(guardTemplateBytes);
  if (!guard.loadSegments.length) throw new Error('raiden_guard.elf não contém segmento PT_LOAD.');

  // Verifica colisão de memória virtual entre o jogo e o guard
  for (const gs of guard.loadSegments) {
    const gStart = gs.vaddr >>> 0;
    const gEnd = (gs.vaddr + gs.memsz) >>> 0;
    for (const ls of game.loadSegments) {
      const lStart = ls.vaddr >>> 0;
      const lEnd = (ls.vaddr + ls.memsz) >>> 0;
      if (lStart < gEnd && gStart < lEnd) {
        throw new Error(
          `Colisão de memória: o jogo usa 0x${lStart.toString(16)}..0x${lEnd.toString(16)}, ` +
          `mas o guard ocupa 0x${gStart.toString(16)}..0x${gEnd.toString(16)}.`
        );
      }
    }
  }

  // Encontra qual segmento do guard contém os marcadores (geralmente o único PT_LOAD)
  let markerSegIdx = -1;
  for (let i = 0; i < guard.loadSegments.length; i++) {
    const s = guard.loadSegments[i];
    if (findMarker(guardTemplateBytes, M_GRD, s.offset, s.offset + s.filesz) !== -1) {
      markerSegIdx = i;
      break;
    }
  }
  if (markerSegIdx === -1) {
    throw new Error('Marcador RAIDENGRD1 não encontrado nos segmentos PT_LOAD do raiden_guard.elf.');
  }

  const sectorChecks = opts.sectorChecks || [];
  if (sectorChecks.length > MAX_GUARD_SECTORS) {
    throw new Error(`No máximo ${MAX_GUARD_SECTORS} verificações de setor são suportadas.`);
  }

  // Copia e preenche os dados dos segmentos do guard
  const segCopies = guard.loadSegments.map((s) => guardTemplateBytes.slice(s.offset, s.offset + s.filesz));
  const mBuf = segCopies[markerSegIdx];

  const hookVaddr = opts.hookVaddr ? (opts.hookVaddr >>> 0) : 0;
  let origInsn = 0;
  let hookFileOff = -1;
  if (hookVaddr !== 0) {
    if ((hookVaddr & 3) !== 0) throw new Error('hookVaddr precisa ser alinhado a 4 bytes.');
    hookFileOff = game.vaddrToFileOffset(hookVaddr);
    if (hookFileOff === -1 || hookFileOff + 4 > gameElfBytes.length) {
      throw new Error(`hookVaddr 0x${hookVaddr.toString(16)} não pertence a nenhum segmento PT_LOAD carregado do ELF.`);
    }
    origInsn = u32le(gameElfBytes, hookFileOff);
  }

  // Grava RAIDENGRD1
  const grdOff = requireMarker(mBuf, M_GRD, 16);
  putU32le(mBuf, grdOff, game.entry >>> 0);
  putU32le(mBuf, grdOff + 4, hookVaddr);
  putU32le(mBuf, grdOff + 8, origInsn);
  mBuf[grdOff + 12] = hookVaddr ? 1 : 0;
  mBuf[grdOff + 13] = 0; mBuf[grdOff + 14] = 0; mBuf[grdOff + 15] = 0;

  // Grava tabela de setores, textos e mídias
  writeSectorTable(mBuf, sectorChecks);
  if (opts.credits !== undefined) writeTextMarker(mBuf, M_CRED, opts.credits);
  if (opts.failText !== undefined) writeTextMarker(mBuf, M_FAIL, opts.failText);
  if (opts.okMedia !== undefined) writeMediaMarker(mBuf, M_MOK, opts.okMedia);
  if (opts.failMedia !== undefined) writeMediaMarker(mBuf, M_MFL, opts.failMedia);

  // Calcula layout do novo ELF:
  // [gameElfBytes original] [pad 64] [guard seg 0] [pad 64] ... [pad 4] [nova Program Header Table]
  const segOffsets = [];
  let cursor = gameElfBytes.length;
  for (let i = 0; i < segCopies.length; i++) {
    cursor = alignUp(cursor, 64);
    segOffsets.push(cursor);
    cursor += segCopies[i].length;
  }
  const newPhoff = alignUp(cursor, 4);
  const newPhnum = game.phnum + segCopies.length;
  const phentsize = game.phentsize || 32;
  const totalLen = newPhoff + newPhnum * phentsize;

  const out = new Uint8Array(totalLen);
  out.set(gameElfBytes, 0);

  for (let i = 0; i < segCopies.length; i++) {
    out.set(segCopies[i], segOffsets[i]);
  }

  // Copia Program Headers originais
  for (let i = 0; i < game.phnum; i++) {
    const srcO = game.phoff + i * phentsize;
    const dstO = newPhoff + i * phentsize;
    out.set(gameElfBytes.subarray(srcO, srcO + phentsize), dstO);
  }
  // Anexa novos Program Headers do guard
  for (let i = 0; i < segCopies.length; i++) {
    const gs = guard.loadSegments[i];
    const dstO = newPhoff + (game.phnum + i) * phentsize;
    putU32le(out, dstO + 0, 1); // PT_LOAD
    putU32le(out, dstO + 4, segOffsets[i]);
    putU32le(out, dstO + 8, gs.vaddr);
    putU32le(out, dstO + 12, gs.paddr || gs.vaddr);
    putU32le(out, dstO + 16, segCopies[i].length);
    putU32le(out, dstO + 20, gs.memsz);
    putU32le(out, dstO + 24, gs.flags || 7); // PF_R | PF_W | PF_X
    putU32le(out, dstO + 28, Math.max(gs.align || 64, 64));
  }

  // Atualiza cabeçalho ELF
  putU32le(out, 28, newPhoff);
  putU16le(out, 44, newPhnum);
  // Zera section headers (opcionais para o PS2 BIOS; evitam offsets quebrados)
  putU32le(out, 32, 0); // e_shoff
  putU16le(out, 48, 0); // e_shnum
  putU16le(out, 50, 0); // e_shstrndx

  const guardEntry = guard.entry >>> 0;
  if (hookVaddr !== 0) {
    const jal = assembleMipsJal(guardEntry, hookVaddr);
    putU32le(out, hookFileOff, jal);
    // e_entry permanece intacto
  } else {
    putU32le(out, 24, guardEntry);
  }

  return {
    elf: out,
    guardVaddr: guard.loadSegments[markerSegIdx].vaddr >>> 0,
    guardEntry,
    origEntry: game.entry >>> 0,
    hookVaddr,
    origInsn,
    sectorChecksCount: sectorChecks.length,
    guardFileOffset: segOffsets[markerSegIdx],
    guardFileSize: segCopies[markerSegIdx].length,
  };
}

/**
 * Atualiza os hashes de setores e/ou ponteiros de mídia diretamente em um ELF já injetado,
 * SEM alterar o tamanho do ELF (seguro para rodar no callback onLayoutReady do BuildISO!).
 */
export function patchGuardHashesInPlace(injectedElfBytes, guardFileOffset, { sectorChecks, okMedia, failMedia } = {}, guardFileSize = injectedElfBytes.length - guardFileOffset) {
  const endOff = Math.min(injectedElfBytes.length, guardFileOffset + guardFileSize);
  if (sectorChecks !== undefined) writeSectorTable(injectedElfBytes, sectorChecks, guardFileOffset, endOff);
  if (okMedia !== undefined) writeMediaMarker(injectedElfBytes, M_MOK, okMedia, guardFileOffset, endOff);
  if (failMedia !== undefined) writeMediaMarker(injectedElfBytes, M_MFL, failMedia, guardFileOffset, endOff);
  return injectedElfBytes;
}

/**
 * Lê de volta todos os marcadores do guard em um ELF já injetado (para verificação/testes).
 */
export function readMipsGuardFromElf(elfBytes) {
  const out = {};
  const gOff = findMarker(elfBytes, M_GRD);
  if (gOff !== -1) {
    out.guard = {
      origEntry: u32le(elfBytes, gOff),
      hookVaddr: u32le(elfBytes, gOff + 4),
      origInsn: u32le(elfBytes, gOff + 8),
      flags: elfBytes[gOff + 12],
    };
  }
  const sOff = findMarker(elfBytes, M_SEC);
  if (sOff !== -1) {
    const count = u16le(elfBytes, sOff);
    out.sectorChecks = [];
    let p = sOff + 4;
    for (let i = 0; i < Math.min(count, MAX_GUARD_SECTORS); i++) {
      out.sectorChecks.push({
        lba: u32le(elfBytes, p),
        size: u32le(elfBytes, p + 4),
        sha256: elfBytes.slice(p + 8, p + 40),
      });
      p += 40;
    }
  }
  const cOff = findMarker(elfBytes, M_CRED);
  if (cOff !== -1) out.credits = dec.decode(elfBytes.subarray(cOff + 1, cOff + 1 + elfBytes[cOff]));
  const fOff = findMarker(elfBytes, M_FAIL);
  if (fOff !== -1) out.failText = dec.decode(elfBytes.subarray(fOff + 1, fOff + 1 + elfBytes[fOff]));
  const readMedia = (m) => {
    const mo = findMarker(elfBytes, m);
    if (mo === -1 || elfBytes[mo] === 0) return null;
    return {
      type: elfBytes[mo] === 1 ? 'image' : elfBytes[mo] === 2 ? 'movie' : 'unknown',
      lba: u32le(elfBytes, mo + 1),
      size: u32le(elfBytes, mo + 5),
      width: u16le(elfBytes, mo + 9),
      height: u16le(elfBytes, mo + 11),
      durationSec: u16le(elfBytes, mo + 13),
    };
  };
  out.okMedia = readMedia(M_MOK);
  out.failMedia = readMedia(M_MFL);
  const kOff = findMarker(elfBytes, M_CAPS);
  if (kOff !== -1) out.caps = { movie: !!(elfBytes[kOff] & 1) };
  return out;
}
