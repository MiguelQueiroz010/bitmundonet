// Prepara o boot antes de distribuir os arquivos e usa os LBAs definitivos da saída.
import * as Guard from './raiden_mips_guard.js';
import { configureBootWrapper, setWrapperChecks, readWrapperMarkers } from './raiden_isometa.js';
import { Sha256 } from './IUP/rpt_sha256.js';

const SECTOR = 2048;
const sectors = bytes => Math.ceil(bytes.length / SECTOR);
const hash = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const clean = name => name.replace(/;\d+$/, '').toUpperCase();
const contents = async node => new Uint8Array(await (await node.handle.getFile()).arrayBuffer());

async function findBoot(rootDir) {
    const cnf = rootDir.files.find(f => clean(f.name) === 'SYSTEM.CNF');
    if (!cnf) throw new Error('SYSTEM.CNF ausente na raiz da ISO.');
    const text = new TextDecoder('latin1').decode(await contents(cnf));
    const match = text.match(/^\s*BOOT2?\s*=\s*cdrom0:[\\/]*([^;\s]+)/im);
    if (!match) throw new Error('BOOT2 ausente no SYSTEM.CNF.');
    const parts = clean(match[1]).split(/[\\/]/);
    const name = parts.pop();
    let dir = rootDir;
    for (const part of parts) dir = dir?.subdirs.find(d => clean(d.name) === part);
    const boot = dir?.files.find(f => clean(f.name) === name);
    if (!boot) throw new Error('Executável de boot não encontrado: ' + match[1]);
    return boot;
}

// Alguns setores (tabelas de diretório, padding...) só existem durante a escrita.
// O acumulador lê somente a interseção de cada bloco com as regiões solicitadas.
function streamedChecks(ranges, boot, apply) {
    const pending = ranges.filter(r => !r.sha256);
    if (!pending.length) {
        apply();
        return {};
    }
    for (const r of pending) {
        r.start = r.lba * SECTOR;
        r.end = r.start + r.size;
        r.read = 0;
        r.hash = new Sha256();
    }
    return {
        observeBytes(position, chunk) {
            for (const r of pending) {
                const start = Math.max(position, r.start);
                const end = Math.min(position + chunk.length, r.end);
                if (start >= end) continue;
                r.hash.update(chunk.subarray(start - position, end - position));
                r.read += end - start;
            }
        },
        finishChecks() {
            for (const r of pending) {
                if (r.read !== r.size) throw new Error('Leitura incompleta no setor ' + r.lba);
                r.sha256 = Uint8Array.from(r.hash.digestHex().match(/../g), h => parseInt(h, 16));
            }
            apply();
            return { offset: boot.isoLba * SECTOR, data: boot.overrideBytes };
        },
    };
}

export function bootHooks({ guard, wrapper, spec, credits, failText, media, failMedia }) {
    if (!guard && !wrapper) throw new Error('O ELF de verificação não está disponível. Recarregue a página.');
    if (!guard && (spec?.hookAddr || failMedia)) {
        throw new Error('O endereço de hook e a imagem de falha exigem raiden_guard.elf. Use a mensagem de falha em texto com o ELF disponível.');
    }
    let boot, original, injected;
    const tail = [];
    return {
        async prepareTree({ rootDir }) {
            boot = await findBoot(rootDir);
            if (!guard && boot.size > 12 * 1024 * 1024)
                throw new Error('ELF do jogo acima de 12 MiB. Este jogo exige raiden_guard.elf.');
            original = await contents(boot);
            if (guard) {
                injected = Guard.injectMipsGuardIntoElf(original, guard, {
                    credits, failText, hookVaddr: parseInt(spec?.hookAddr || '0', 16),
                });
                boot.overrideBytes = injected.elf;
            } else {
                // O wrapper ocupa o caminho de BOOT2. O ELF original fica alinhado no fim
                // da área de dados, para ser verificado e carregado por LBA pelo wrapper.
                const info = Guard.inspectElf32(original);
                if (!info.loadSegments.length || info.loadSegments.some(s =>
                    s.vaddr + s.memsz > 0x01000000 || s.offset + s.filesz > original.length || s.filesz > s.memsz))
                    throw new Error('O ELF do jogo não cabe na área de carga do inicializador. Use raiden_guard.elf.');
                if (readWrapperMarkers(original).boot) throw new Error('A ISO já usa o inicializador Raiden.');
                boot.overrideBytes = new Uint8Array(Math.max(original.length, wrapper.length));
                tail.push(original);
            }
            boot.size = boot.overrideBytes.length;
            if (media) tail.push(media.data);
            if (failMedia) tail.push(failMedia.data);
            return { extraTailSectors: tail.reduce((n, bytes) => n + sectors(bytes), 0) };
        },
        async onLayoutReady({ pvdSector, udfPvdSector, udfPvdLba, tailStartLba, totalSectors, allFiles }) {
            const ranges = [];
            const add = (lba, size) => {
                if (!Number.isSafeInteger(size) || size < 1 || size > 0xffffffff ||
                    lba + Math.ceil(size / SECTOR) > totalSectors)
                    throw new Error('Verificação fora da ISO no setor ' + lba);
                if (lba < boot.isoLba + sectors(boot.overrideBytes) && lba + Math.ceil(size / SECTOR) > boot.isoLba)
                    throw new Error('O ELF de boot não pode conter o hash de si próprio.');
                if (!ranges.some(r => r.lba === lba && r.size === size)) ranges.push({ lba, size });
            };
            if (!spec || spec.checkPvd) add(16, SECTOR);
            if (!spec || spec.checkUdfPvd) add(udfPvdLba, SECTOR);
            for (const sp of Guard.parseSectorSpecs(spec?.extraSectors)) add(sp.lba, sp.size);
            const names = (spec?.extraFiles || '').split(',').map(s => s.trim()).filter(Boolean);
            if (spec?.checkSystemCnf) names.push('SYSTEM.CNF');
            for (const name of names) {
                const file = allFiles.find(f => !f.parent.parent && clean(f.name) === clean(name));
                if (!file) throw new Error('Arquivo de verificação ausente na raiz: ' + name);
                add(file.isoLba, file.size);
            }
            if (!ranges.length) throw new Error('Selecione ao menos um setor ou arquivo para verificar.');
            const limit = guard ? Guard.MAX_GUARD_SECTORS : 2;
            if (ranges.length > limit) throw new Error('O ELF disponível aceita até ' + limit + ' verificações. Ajuste os setores e arquivos no criador.');
            for (const r of ranges) {
                if (r.size === SECTOR && r.lba === 16) r.sha256 = await hash(pvdSector);
                if (r.size === SECTOR && r.lba === udfPvdLba) r.sha256 = await hash(udfPvdSector);
            }

            let apply;
            if (guard) {
                const okMedia = media ? { ...media, lba: tailStartLba } : null;
                const fail = failMedia ? { ...failMedia, lba: tailStartLba + (media ? sectors(media.data) : 0) } : null;
                apply = () => Guard.patchGuardHashesInPlace(boot.overrideBytes, injected.guardFileOffset,
                    { sectorChecks: ranges, okMedia, failMedia: fail }, injected.guardFileSize);
            } else {
                const elf = { lba: tailStartLba, size: original.length };
                const built = configureBootWrapper(wrapper, elf, await hash(original),
                    { credits, failText, media }, tailStartLba + sectors(original));
                apply = () => {
                    setWrapperChecks(built.wrapper, ranges);
                    boot.overrideBytes.set(built.wrapper);
                };
            }
            return { extraMediaBlocks: tail, ...streamedChecks(ranges, boot, apply) };
        },
    };
}
