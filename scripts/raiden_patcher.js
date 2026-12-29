/**
 * raiden_patcher.js  (v3)
 * - Stepper UI (3 etapas) e Worker MD5 em background (não trava a UI)
 * - Patch .RPT v1 (arquivos inteiros) e v2 (operações replace / delta xdelta / inject — ver IUP/RPT_FORMAT.md)
 * - delta/inject só são aplicados se o SHA-256 do arquivo da ISO do USUÁRIO bater: o patch nunca carrega
 *   conteúdo original do jogo; ele só descreve como transformar o arquivo que o usuário já possui.
 * - Pasta temporária própria (apagada ao final), validação de caminhos e limites contra patches corrompidos
 * - Firebase: contador anônimo de usos por patch (sem nome de ISO)
 * - showSaveFilePicker para salvar o resultado
 */

import { RPT_PASSWORD } from './IUP/rpt_config.js';   // senha compartilhada com o criador de patches (ver aviso no arquivo)

const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;   // XML de metadados + operações
const MAX_ENTRIES        = 20000;             // arquivos dentro do .rpt

import { decryptBytes, decryptPrefixBytes, createDecryptStream, decryptFileToHandle } from "./IUP/crypto_stuff.js";
import { ISO9660 } from './IUP/iso9660.js';
import { normalizeOps, applyOps, cleanupWorkDir, createPayloadFile, parseRelPath, RPT_PAYLOAD_PREFIX, LIMITS } from './IUP/rpt_ops.js';
import { sha256Blob } from './IUP/rpt_sha256.js';
import * as ISOMETA from './raiden_isometa.js';   // metadados do PVD / wrapper de créditos (pós-processamento)
import * as GUARD from './raiden_mips_guard.js';   // trava MIPS por verificação de setor direto no ELF do jogo

// ═══════════════════════════════════════════════════════
// ESTADO GLOBAL
// ═══════════════════════════════════════════════════════

const isoInput = document.getElementById('file-iso');
const patchInput = document.getElementById('file-patch');
let isoFile         = null;
let patchFile       = null;
let debugDirHandle  = null;

let isoMd5          = null;   // resultado MD5 da ISO (string hex)
let isoMd5Done      = false;
let patchMeta       = null;   // { gameName, version, author, targetMd5, desc, fileCount }

let md5Worker       = null;   // Web Worker

// ═══════════════════════════════════════════════════════
// REFERÊNCIAS DOM
// ═══════════════════════════════════════════════════════

const btnSelectIso     = document.getElementById('btn-select-iso');
const btnSelectPatch   = document.getElementById('btn-select-patch');
const btnApplyPatch    = document.getElementById('btn-apply-patch');
const labelIso         = document.getElementById('label-iso');
const labelPatch       = document.getElementById('label-patch');
const spaceLbl         = document.getElementById('space-lbl');
const storageLbl       = document.getElementById('storage-lbl');
const animOverlay      = document.getElementById('anim-overlay');
const btnCloseAnim     = document.getElementById('btn-close-anim');

// Cards
const cardStep1 = document.getElementById('card-step-1');
const cardStep2 = document.getElementById('card-step-2');
const cardStep3 = document.getElementById('card-step-3');

// Stepper
const stepInd1 = document.getElementById('step-indicator-1');
const stepInd2 = document.getElementById('step-indicator-2');
const stepInd3 = document.getElementById('step-indicator-3');
const connector12 = document.getElementById('connector-1-2');
const connector23 = document.getElementById('connector-2-3');

// MD5
const md5Area  = document.getElementById('md5-area');
const md5Bar   = document.getElementById('md5-bar');
const md5Value = document.getElementById('md5-value');

// Patch Summary
const patchSummary   = document.getElementById('patch-summary');
const summaryGrid    = document.getElementById('summary-grid');
const md5MatchBadge  = document.getElementById('md5-match-badge');

// Firebase counter
const firebaseCounter     = document.getElementById('firebase-counter');
const firebaseCounterText = document.getElementById('firebase-counter-text');

// Modal MD5 mismatch
const modalMd5     = document.getElementById('modal-md5-mismatch');
const modalText    = document.getElementById('modal-md5-text');
const modalCancel  = document.getElementById('modal-cancel-btn');
const modalProceed = document.getElementById('modal-proceed-btn');

// "Aplicar só o patch" — pula o wrapper de créditos/mídia mesmo que o .rpt traga essas seções
const chkSkipCredits     = document.getElementById('chk-skip-credits');
const wrapSkipCredits    = document.getElementById('wrap-skip-credits');

// Debug
const chkDebugMode       = document.getElementById('chk-debug-mode');
const debugSection       = document.getElementById('debug-section');
const debugControls      = document.getElementById('debug-controls');
const btnToggleDebugUi   = document.getElementById('btn-toggle-debug-ui');
const btnSelectDebugFolder = document.getElementById('btn-select-debug-folder');
const labelDebugFolder   = document.getElementById('label-debug-folder');
const btnApplyDebug      = document.getElementById('btn-apply-debug');
const chkLegal           = document.getElementById('chk-legal-consent');

// ═══════════════════════════════════════════════════════
// STEPPER UI
// ═══════════════════════════════════════════════════════

function setStepActive(step) {
    // Reset
    [stepInd1, stepInd2, stepInd3].forEach(el => el.classList.remove('active'));
    [connector12, connector23].forEach(el => el.classList.remove('active'));

    if (step >= 1) stepInd1.classList.add('active');
    if (step >= 2) {
        stepInd1.classList.remove('active');
        stepInd1.classList.add('done');
        connector12.classList.add('active');
        stepInd2.classList.add('active');
        unlockCard(cardStep2);
    }
    if (step >= 3) {
        stepInd2.classList.remove('active');
        stepInd2.classList.add('done');
        connector23.classList.add('active');
        stepInd3.classList.add('active');
        unlockCard(cardStep3);
    }
}

function unlockCard(card) {
    card.style.opacity = '1';
    card.style.pointerEvents = 'auto';
    card.classList.add('active-card');
}

// ═══════════════════════════════════════════════════════
// SELEÇÃO DE ISO
// ═══════════════════════════════════════════════════════

function selectIso(file) {
    isoFile = file;
    labelIso.textContent = file.name;
    labelIso.style.display = 'block';
    btnSelectIso.classList.add('loaded');
    patchInput.disabled = false;
    startMD5Worker(file);
}

// ═══════════════════════════════════════════════════════
// MD5 WORKER
// ═══════════════════════════════════════════════════════

function startMD5Worker(file) {
    // Mostrar área de MD5
    md5Area.classList.add('visible');
    md5Bar.style.width = '0%';
    md5Value.className = 'rp-md5-value computing';
    md5Value.textContent = 'Calculando MD5...';
    isoMd5 = null;
    isoMd5Done = false;

    // Avança para step 2 (ISO selecionada)
    setStepActive(2);

    // Criar worker
    if (md5Worker) md5Worker.terminate();
    md5Worker = new Worker('/scripts/md5_worker.js', { type: 'module' });

    md5Worker.onmessage = (e) => {
        const { type, value, md5, message } = e.data;

        if (type === 'progress') {
            const pct = Math.floor(value * 100);
            md5Bar.style.width = pct + '%';
            md5Value.textContent = `Calculando... ${pct}%`;
        }

        if (type === 'result') {
            isoMd5 = md5;
            isoMd5Done = true;
            md5Bar.style.width = '100%';
            md5Bar.style.background = 'linear-gradient(90deg,#00aa55,#00ff88)';
            md5Value.className = 'rp-md5-value done-val';
            md5Value.textContent = `MD5: ${md5}`;
            md5Worker.terminate();
            md5Worker = null;
            // Atualizar badge de compatibilidade se patch já estiver carregado
            if (patchMeta) updateMd5CompatBadge();
            checkReady();
        }

        if (type === 'error') {
            md5Value.className = 'rp-md5-value error-val';
            md5Value.textContent = `Erro: ${message}`;
            console.error('MD5 Worker error:', message);
        }
    };

    md5Worker.onerror = (err) => {
        console.error('Worker falhou:', err);
        md5Value.className = 'rp-md5-value error-val';
        md5Value.textContent = 'Erro no cálculo MD5.';
    };

    md5Worker.postMessage({ file });
}

// ═══════════════════════════════════════════════════════
// SELEÇÃO DE PATCH
// ═══════════════════════════════════════════════════════

async function selectPatch(file) {
    patchFile = file;
    labelPatch.textContent = file.name;
    labelPatch.style.display = 'block';
    btnSelectPatch.classList.add('loaded');
    await loadPatchMetadata(file);
    checkReady();
}

// ═══════════════════════════════════════════════════════
// LEITURA DE METADADOS DO PATCH
// ═══════════════════════════════════════════════════════

// Interpreta o XML do patch (metadados + <Ops>). Patches v1 não têm <Ops> e continuam funcionando.
function parseManifestXml(xmlStr) {
    const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    // Em patches v2 um XML malformado é fatal; em v1 mantemos a tolerância antiga.
    if (doc.querySelector('parsererror') && /<Ops[\s>]/.test(xmlStr))
        throw new Error('O manifesto XML do patch está malformado.');

    const get = (tag) => {
        const el = doc.querySelector(tag);
        return el ? el.textContent.trim() : null;
    };
    const a = (el, n) => el.getAttribute(n);
    const raw = [...doc.querySelectorAll('Ops > Op')].map(el => ({
        type: a(el, 'type'), path: a(el, 'path'), payload: a(el, 'payload'), codec: a(el, 'codec'),
        sha256: a(el, 'sha256'), srcSha256: a(el, 'srcSha256'), size: a(el, 'size'),
        patches: [...el.querySelectorAll('Patch')].map(p => ({ offset: a(p, 'offset'), old: a(p, 'old'), new: a(p, 'new') })),
    }));

    return {
        meta: {
            gameName:  get('GameName')  || get('Game')    || 'N/A',
            version:   get('Version')   || get('Ver')     || 'N/A',
            author:    get('Author')    || get('Creator') || 'N/A',
            targetMd5: get('TargetMD5') || get('MD5')     || get('BaseMD5') || null,
            desc:      get('Resumo')    || get('Description') || get('Desc') || null,
        },
        ops: normalizeOps(raw),   // lança erro se houver caminho/hash/tipo inválido
    };
}

function countOps(ops) {
    const s = { replace: 0, delta: 0, inject: 0 };
    for (const o of ops) s[o.type]++;
    return s;
}

async function loadPatchMetadata(file) {
    try {
        patchMeta = null;
        patchSummary.classList.remove('visible');
        md5MatchBadge.innerHTML = '';

        // Indicar carregando
        patchSummary.classList.add('visible');
        summaryGrid.innerHTML = `<span class="rp-sum-key" style="grid-column:1/-1;color:var(--rp-text-dim);font-style:italic;">⏳ Lendo patch...</span>`;

        // Lê apenas os primeiros 64 KB (expandindo até 4 MB se o XML for grande) com WebCrypto nativo: preview instantâneo!
        const steps = [64 * 1024, 512 * 1024, MAX_MANIFEST_BYTES + 4096];
        let decBytes = null;
        let xmlEnd = -1;
        let magic = '';
        for (const maxHdr of steps) {
            const takeLen = Math.min(file.size, maxHdr);
            const isWhole = takeLen >= file.size;
            const alignedSize = Math.floor(takeLen / 16) * 16;
            const encBytes = new Uint8Array(await file.slice(0, alignedSize).arrayBuffer());
            try {
                decBytes = await decryptPrefixBytes(RPT_PASSWORD, encBytes, isWhole);
            } catch (e) {
                console.warn("Não foi possível descriptografar o patch para ler metadados.", e);
                patchSummary.classList.remove('visible');
                return;
            }
            magic = new TextDecoder().decode(decBytes.slice(0, 4));
            if (magic !== 'RPTP') break;
            xmlEnd = 6;
            while (xmlEnd < decBytes.length && decBytes[xmlEnd] !== 0) xmlEnd++;
            if (xmlEnd < decBytes.length || isWhole) break;
        }

        // Verificar magic RPTP (primeiros 4 bytes após descriptografia)
        if (magic !== 'RPTP') {
            patchMeta = { invalid: 'Formato inválido — não é um patch RPT válido.' };
            summaryGrid.innerHTML = `<span class="rp-sum-key" style="grid-column:1/-1;color:var(--rp-red);">❌ ${escHtml(patchMeta.invalid)}</span>`;
            return;
        }

        // Estrutura: [4 magic][2 reservado][XML string][0x00][arquivos...]
        const xmlStart = 6;
        if (xmlEnd >= decBytes.length || xmlEnd - xmlStart > MAX_MANIFEST_BYTES)
            throw new Error('Manifesto do patch ausente ou grande demais.');

        const xmlStr = new TextDecoder('utf-8').decode(decBytes.slice(xmlStart, xmlEnd));
        const { meta, ops } = parseManifestXml(xmlStr);

        patchMeta = { ...meta, ops, opsSummary: countOps(ops), post: parsePostSections(xmlStr) };
        renderPatchSummary();
    } catch (e) {
        console.error('Erro ao ler metadados do patch:', e);
        patchMeta = { invalid: e.message };   // bloqueia o botão de aplicar
        summaryGrid.innerHTML = `<span class="rp-sum-key" style="grid-column:1/-1;color:var(--rp-red);">❌ Patch recusado: ${escHtml(e.message)}</span>`;
    }
}

// Seções opcionais do manifesto aplicadas durante a montagem da ISO (<IsoMeta>, <Credits>, <Media>, <FailMedia>, <SectorGuard>).
// O manifesto vem do patch (não confiável): tudo é validado aqui, antes de qualquer gravação.
const MEDIA_MAX_BYTES = 64 * 1048576;
function parsePostSections(xmlStr) {
    const post = { isoMeta: null, credits: null, failText: null, media: null, failMedia: null, sectorGuard: null };
    if (!/<(IsoMeta|Credits|FailText|Media|FailMedia|SectorGuard)[\s>\/]/.test(xmlStr)) return post;
    const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('O manifesto XML do patch está malformado.');

    const im = doc.querySelector('RPT > IsoMeta');
    if (im) {
        const changes = {};
        for (const k of Object.keys(ISOMETA.ISO_FIELDS)) if (im.hasAttribute(k)) changes[k] = im.getAttribute(k);
        const numbers = {};
        for (const k of Object.keys(ISOMETA.ISO_NUM_FIELDS)) if (im.hasAttribute(k)) {
            const raw = im.getAttribute(k);
            if (!/^\d{1,5}$/.test(raw)) throw new Error(`Patch inválido: <IsoMeta ${k}> precisa ser um número.`);
            numbers[k] = Number(raw);
        }
        const dates = {};
        for (const k of ISOMETA.ISO_DATE_KEYS) if (im.hasAttribute(k)) dates[k] = im.getAttribute(k);
        if (Object.keys(numbers).length) changes.numbers = numbers;
        if (Object.keys(dates).length) changes.dates = dates;
        if (Object.keys(changes).length) { ISOMETA.validateMetaChanges(changes); post.isoMeta = changes; }
    }

    const cr = doc.querySelector('RPT > Credits');
    if (cr) {
        const text = cr.textContent.trim();
        if (new TextEncoder().encode(text).length > 255) throw new Error('Patch inválido: texto de créditos acima de 255 bytes.');
        if (text) post.credits = text;
    }

    const ft = doc.querySelector('RPT > FailText');
    if (ft) {
        const text = ft.textContent.trim();
        if (new TextEncoder().encode(text).length > 255) throw new Error('Patch inválido: mensagem de falha acima de 255 bytes.');
        if (text) post.failText = text;
    }

    const parseMediaEl = (el, tagName) => {
        if (!el) return null;
        const a = (n) => el.getAttribute(n);
        const type = a('type');
        if (type !== 'image' && type !== 'movie') throw new Error(`Patch inválido: <${tagName} type> deve ser "image" ou "movie".`);
        const payload = a('payload') || '';
        if (!payload.startsWith(RPT_PAYLOAD_PREFIX)) throw new Error(`Patch inválido: <${tagName} payload> fora de __rpt/.`);
        const parts = parseRelPath(payload.slice(RPT_PAYLOAD_PREFIX.length), `payload de ${tagName}`);
        if (parts.length !== 1) throw new Error(`Patch inválido: payload de ${tagName} deve ser um arquivo na raiz de __rpt/.`);
        const size = Number(a('size')), width = Number(a('width') || 0), height = Number(a('height') || 0), durationSec = Number(a('durationSec') || 0);
        if (!Number.isInteger(size) || size <= 0 || size > MEDIA_MAX_BYTES) throw new Error(`Patch inválido: mídia fora do limite (máx. ${MEDIA_MAX_BYTES / 1048576} MB).`);
        if (!/^[0-9a-f]{64}$/i.test(a('sha256') || '')) throw new Error(`Patch inválido: <${tagName} sha256> ausente ou malformado.`);
        if (!Number.isInteger(durationSec) || durationSec < 0 || durationSec > 3600) throw new Error('Patch inválido: duração da mídia.');
        if (type === 'image') {
            if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 1024 || height > 1024) throw new Error('Patch inválido: resolução da imagem.');
            if (size !== width * height * 4) throw new Error('Patch inválido: tamanho da imagem não bate com largura × altura × 4 (RGBA32).');
        }
        return { type, payloadName: parts[0], size, sha256: a('sha256').toLowerCase(), width, height, durationSec };
    };

    post.media = parseMediaEl(doc.querySelector('RPT > Media'), 'Media');
    post.failMedia = parseMediaEl(doc.querySelector('RPT > FailMedia'), 'FailMedia');

    const sg = doc.querySelector('RPT > SectorGuard');
    if (sg && sg.getAttribute('enabled') !== '0') {
        const a = (n) => (sg.getAttribute(n) || '').trim();
        const hookAddr = a('hookAddr');
        if (hookAddr && !/^0x[0-9a-f]{1,8}$/i.test(hookAddr)) throw new Error('Patch inválido: <SectorGuard hookAddr> deve ser hexadecimal (ex.: 0x00100000).');
        const extraSectors = a('extraSectors');
        if (extraSectors && !/^\s*(?:0x[0-9a-f]+|\d+)(?:\s*:\s*\d+)?(?:\s*,\s*(?:0x[0-9a-f]+|\d+)(?:\s*:\s*\d+)?)*\s*$/i.test(extraSectors)) {
            throw new Error('Patch inválido: <SectorGuard extraSectors> malformado (use LBA:setores separados por vírgula).');
        }
        post.sectorGuard = {
            enabled: true,
            hookAddr: hookAddr || '',
            checkPvd: a('checkPvd') !== '0' && sg.hasAttribute('checkPvd'),
            checkUdfPvd: a('checkUdfPvd') !== '0' && sg.hasAttribute('checkUdfPvd'),
            checkSystemCnf: a('checkSystemCnf') !== '0' && sg.hasAttribute('checkSystemCnf'),
            extraSectors,
            extraFiles: a('extraFiles'),
            mode: a('mode') || 'auto',
        };
    }
    return post;
}

function needsBoot(post) {
    return !!(post && (post.credits != null || post.failText != null || post.media || post.failMedia || post.sectorGuard));
}

function renderPatchSummary() {
    if (!patchMeta) return;

    let html = '';

    // Bloco de Resumo — preserva quebras de linha do XML
    if (patchMeta.desc) {
        const descHtml = escHtml(patchMeta.desc).replace(/\n/g, '<br>');
        html += `<div class="rp-resumo-block">${descHtml}</div>`;
    } else {
        html += `
            <div class="rp-resumo-fallback">
                <span class="rp-sum-key">Jogo</span><span class="rp-sum-val">${escHtml(patchMeta.gameName)}</span>
                <span class="rp-sum-key">Versão</span><span class="rp-sum-val">${escHtml(patchMeta.version)}</span>
                <span class="rp-sum-key">Autor</span><span class="rp-sum-val">${escHtml(patchMeta.author)}</span>
            </div>`;
    }

    // Operações do patch v2
    const s = patchMeta.opsSummary;
    if (s && (s.replace || s.delta || s.inject)) {
        const parts = [];
        if (s.delta)   parts.push(`${s.delta} delta`);
        if (s.inject)  parts.push(`${s.inject} inject`);
        if (s.replace) parts.push(`${s.replace} substituição${s.replace > 1 ? 'ões' : ''}`);
        html += `
            <div class="rp-md5-target-row">
                <span class="rp-md5-target-label">OPERAÇÕES</span>
                <code class="rp-md5-target-val">${escHtml(parts.join(' · '))}</code>
            </div>`;
    }

    // Pós-processamento incluído no patch (metadados da ISO / tela de créditos / trava MIPS)
    const po = patchMeta.post;
    if (po && (po.isoMeta || po.credits !== null || po.failText !== null || po.media || po.failMedia || po.sectorGuard)) {
        const parts = [];
        if (po.isoMeta) parts.push(`metadados da ISO${po.isoMeta.volumeId !== undefined ? ` (volume “${po.isoMeta.volumeId.trim()}”)` : ''}`);
        if (needsBoot(po)) parts.push(po.sectorGuard ? 'verificação de setor' : 'SHA-256 do ELF e dos setores 16 e 32');
        if (po.credits !== null) parts.push('créditos');
        if (po.media) parts.push(po.media.type === 'movie' ? 'vídeo de abertura' : 'imagem de abertura');
        if (po.failMedia) parts.push('logo de aviso');
        html += `
            <div class="rp-md5-target-row">
                <span class="rp-md5-target-label">TAMBÉM APLICA</span>
                <code class="rp-md5-target-val">${escHtml(parts.join(' · '))}</code>
            </div>`;
    }

    if (wrapSkipCredits) {
        const hasWrapper = needsBoot(po);
        wrapSkipCredits.style.display = hasWrapper ? '' : 'none';
        if (!hasWrapper && chkSkipCredits) chkSkipCredits.checked = false;
    }

    // MD5 alvo sempre exibido se disponível
    if (patchMeta.targetMd5) {
        html += `
            <div class="rp-md5-target-row">
                <span class="rp-md5-target-label">MD5 ALVO</span>
                <code class="rp-md5-target-val">${escHtml(patchMeta.targetMd5)}</code>
            </div>`;
    }

    summaryGrid.innerHTML = html;
    patchSummary.classList.add('visible');

    // Contador Firebase
    loadFirebaseCounter(patchMeta.gameName, patchFile?.name);

    // Badge de compatibilidade MD5
    updateMd5CompatBadge();
}

function updateMd5CompatBadge() {
    if (!patchMeta || !patchMeta.targetMd5) {
        md5MatchBadge.innerHTML = '';
        return;
    }

    if (!isoMd5Done) {
        md5MatchBadge.innerHTML =
            `<span class="rp-md5-badge pending">⏳ Aguardando MD5 da ISO...</span>`;
        return;
    }

    const match = isoMd5?.toLowerCase() === patchMeta.targetMd5?.toLowerCase();
    if (match) {
        md5MatchBadge.innerHTML =
            `<span class="rp-md5-badge match">✓ MD5 Compatível — ISO Correta!</span>`;
    } else {
        md5MatchBadge.innerHTML =
            `<span class="rp-md5-badge nomatch">✗ MD5 Diferente — ISO pode não ser a versão correta</span>`;
    }
}

// ═══════════════════════════════════════════════════════
// CHECK READY
// ═══════════════════════════════════════════════════════

let applyingPatch = false;
function checkReady() {
    if (!isoFile) return;
    if (!patchFile) return;

    setStepActive(3);

    const invalid = !!patchMeta?.invalid;
    // Sem a caixa de declaração no HTML (página antiga em cache) o botão permanece bloqueado.
    const consent = !!chkLegal && chkLegal.checked;
    btnApplyPatch.disabled = applyingPatch || invalid || !consent;
    btnApplyPatch.classList.toggle('rp-pulse', !btnApplyPatch.disabled);

    const sizeTotal   = isoFile.size + patchFile.size;
    const spaceNeeded = isoFile.size + patchFile.size + 2147483648;
    if (invalid)        spaceLbl.textContent = 'Patch inválido — não pode ser aplicado';
    else if (!chkLegal) spaceLbl.textContent = 'Página desatualizada — recarregue com Ctrl+F5';
    else if (!consent)  spaceLbl.textContent = 'Marque a declaração acima para liberar o botão';
    else                spaceLbl.textContent = `Streaming nativo ativo · ${formatBytes(sizeTotal)} selecionados`;
    storageLbl.textContent = `Espaço recomendado: ${formatBytes(spaceNeeded)} livres`;
}

if (chkLegal) chkLegal.addEventListener('change', () => checkReady());

// ═══════════════════════════════════════════════════════
// APLICAR PATCH
// ═══════════════════════════════════════════════════════

const initialTitle = document.title;
let pendingTitle = false;
const notifyButton = document.getElementById('btn-patch-notifications');

function updateNotificationButton() {
    if (!('Notification' in window) || !notifyButton) {
        if (notifyButton) notifyButton.hidden = true;
        return;
    }
    notifyButton.textContent = Notification.permission === 'granted'
        ? 'Notificações do navegador ativadas'
        : Notification.permission === 'denied'
            ? 'Notificações bloqueadas no navegador'
            : 'Ativar notificações do navegador';
    notifyButton.disabled = Notification.permission !== 'default';
}
notifyButton?.addEventListener('click', async () => {
    try { await Notification.requestPermission(); }
    catch (error) { console.warn('Não foi possível ativar notificações:', error); }
    updateNotificationButton();
});
updateNotificationButton();

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && pendingTitle) {
        document.title = initialTitle;
        pendingTitle = false;
    }
});

function notifyPatchResult(success, detail = '') {
    if (!document.hidden) return;
    const title = success ? 'ISO pronta' : 'Falha ao aplicar patch';
    const body = success ? 'A ISO foi gerada e salva com sucesso.' : detail || 'Volte ao RaidenPatcher para ver o erro.';
    pendingTitle = true;
    document.title = title + ' — ' + initialTitle;
    if ('Notification' in window && Notification.permission === 'granted') {
        try {
            const notice = new Notification(title, { body, icon: '/fav/raiden_patcher-192.png', tag: 'raiden-patch-result' });
            notice.onclick = () => { window.focus(); notice.close(); };
        } catch (error) { console.warn('Notificação indisponível:', error); }
    }
}

btnApplyPatch.addEventListener('click', async () => {
    if (applyingPatch) return;
    if (!isoFile || !patchFile) return;
    if (patchMeta?.invalid) { showErrorBanner(patchMeta.invalid); return; }
    if (!chkLegal || !chkLegal.checked) return;

    // Verificar MD5 — se incompatível, mostrar modal
    if (patchMeta?.targetMd5 && isoMd5Done) {
        const match = isoMd5?.toLowerCase() === patchMeta.targetMd5?.toLowerCase();
        if (!match) {
            const proceed = await showMd5Modal(isoMd5, patchMeta.targetMd5);
            if (!proceed) return;
        }
    }

    applyingPatch = true;
    isoInput.disabled = patchInput.disabled = true;
    checkReady();
    let writableStream = null;
    try {
        if (!(ISO9660.HOOKS_VERSION >= 4))
            throw new Error('Aplicador desatualizado. Recarregue a página com Ctrl+F5.');
        const suggestedName = patchMeta?.gameName && patchMeta.gameName !== 'N/A'
            ? `${patchMeta.gameName.replace(/[^a-zA-Z0-9_\- ]/g,'_')}_Patched.iso`
            : 'Patched_Raiden.iso';

        if (typeof window.showSaveFilePicker !== 'function')
            throw new Error('Este navegador não oferece salvamento direto de ISO. No Android, use uma versão recente do Chrome com acesso ao armazenamento.');
        const saveHandle = await window.showSaveFilePicker({
            suggestedName,
            types: [{ description: 'ISO File', accept: { 'application/octet-stream': ['.iso'] } }]
        });
        try {
            writableStream = await saveHandle.createWritable();
        } catch (error) {
            if (error.name === 'NoModificationAllowedError')
                throw new DOMException('O navegador não conseguiu abrir a ISO de destino para gravação. Feche programas que estejam usando esse arquivo ou escolha outro nome ou pasta.', error.name);
            throw error;
        }
        startAnim();
        if (!navigator.storage?.getDirectory)
            throw new Error('Este navegador não oferece armazenamento temporário privado. Abra o aplicador no Chrome ou Edge em HTTPS ou localhost.');
        const workDirHandle = await navigator.storage.getDirectory();

        let success = false;
        try {
            await executeStreamingPatch(isoFile, patchFile, async () => writableStream, workDirHandle, {
                skipCredits: !!(chkSkipCredits && chkSkipCredits.checked),
            });
            success = true;
            notifyPatchResult(true);
        } finally {
            recordPatchUsage(patchFile.name, success).catch(() => {});
        }
    } catch (e) {
        hideInfoBanner();
        animOverlay.style.display = 'none';
        restartAnim();                       // sem isso a animação não reinicia numa nova tentativa
        if (writableStream) { try { await writableStream.abort(); } catch (_) { /* já fechado */ } }
        if (e.name !== 'AbortError') {
            console.error("Erro ao aplicar patch:", e);
            const message = e.name === 'QuotaExceededError'
                ? 'Espaço insuficiente para a ISO ou para os arquivos temporários do navegador.'
                : e.name === 'NoModificationAllowedError' && !e.message?.includes('ISO de destino')
                    ? 'A gravação foi bloqueada pelo sistema de arquivos. Feche programas usando a ISO e escolha outro nome ou uma pasta local com espaço disponível.'
                    : (e.message || 'Falha ao aplicar o patch.');
            showErrorBanner(message);
            notifyPatchResult(false, message);
        }
    } finally {
        applyingPatch = false;
        isoInput.disabled = patchInput.disabled = false;
        checkReady();
    }
});

btnCloseAnim.addEventListener('click', () => {
    animOverlay.style.display = 'none';
    restartAnim();
});

// ═══════════════════════════════════════════════════════
// MODAL MD5
// ═══════════════════════════════════════════════════════

function showMd5Modal(actualMd5, expectedMd5) {
    return new Promise((resolve) => {
        // expectedMd5 vem do patch (não confiável): sempre escapar antes de usar em innerHTML.
        modalText.innerHTML =
            `O MD5 da sua ISO:<br>
             <code style="color:#3af;font-size:0.75rem;">${escHtml(actualMd5 ?? 'Não calculado')}</code><br><br>
             MD5 esperado pelo patch:<br>
             <code style="color:#ffb700;font-size:0.75rem;">${escHtml(expectedMd5)}</code><br><br>
             Aplicar em uma ISO incorreta pode gerar um disco corrompido.`;

        modalMd5.classList.add('open');

        const cleanup = () => { modalMd5.classList.remove('open'); };

        modalProceed.onclick = () => { cleanup(); resolve(true); };
        modalCancel.onclick  = () => { cleanup(); resolve(false); };
    });
}

// ═══════════════════════════════════════════════════════
// FIREBASE — CONTADOR DE USOS
// ═══════════════════════════════════════════════════════

async function loadFirebaseCounter(gameName, patchFileName) {
    try {
        const { dbPromise } = await import('./db-context.js');
        const { doc, getDoc } = await import('https://www.gstatic.com/firebasejs/9.17.1/firebase-firestore.js');
        const db = await dbPromise;
        if (!db) return;

        const key = slugify(patchFileName || gameName);
        const ref = doc(db, 'patch_stats', key);
        const snap = await getDoc(ref);

        if (snap.exists()) {
            const count = snap.data().count || 0;
            firebaseCounterText.textContent =
                `🔥 ${count.toLocaleString('pt-BR')} ${count === 1 ? 'pessoa aplicou' : 'pessoas aplicaram'} este patch`;
            firebaseCounter.classList.add('visible');
        }
    } catch (e) {
        // Firebase não disponível — silencioso
        console.debug('Firebase counter indisponível:', e.message);
    }
}

async function recordPatchUsage(patchFileName, success) {
    try {
        const { dbPromise } = await import('./db-context.js');
        const {
            doc, getDoc, setDoc, updateDoc, increment, serverTimestamp
        } = await import('https://www.gstatic.com/firebasejs/9.17.1/firebase-firestore.js');
        const db = await dbPromise;
        if (!db) return;

        const key = slugify(patchFileName);
        const ref = doc(db, 'patch_stats', key);
        const snap = await getDoc(ref);

        if (snap.exists()) {
            await updateDoc(ref, {
                count: increment(1),
                lastApplied: serverTimestamp(),
                ...(success ? { successCount: increment(1) } : { failCount: increment(1) })
            });
        } else {
            await setDoc(ref, {
                patchName: patchFileName,
                count: 1,
                successCount: success ? 1 : 0,
                failCount:    success ? 0 : 1,
                createdAt: serverTimestamp(),
                lastApplied: serverTimestamp(),
            });
        }

        // Atualizar o counter na UI
        const updated = await getDoc(ref);
        if (updated.exists()) {
            const count = updated.data().count || 0;
            firebaseCounterText.textContent =
                `🔥 ${count.toLocaleString('pt-BR')} ${count === 1 ? 'pessoa aplicou' : 'pessoas aplicaram'} este patch`;
            firebaseCounter.classList.add('visible');
        }
    } catch (e) {
        console.debug('Não foi possível registrar uso no Firebase:', e.message);
    }
}

// ═══════════════════════════════════════════════════════
// DEBUG MODE
// ═══════════════════════════════════════════════════════

if (chkDebugMode) {
    chkDebugMode.addEventListener('change', (e) => {
        debugControls.style.display = e.target.checked ? 'flex' : 'none';
    });
}
if (btnToggleDebugUi) {
    btnToggleDebugUi.addEventListener('click', () => {
        debugSection.style.display = 'none';
    });
}
if (btnSelectDebugFolder) {
    btnSelectDebugFolder.addEventListener('click', async () => {
        try {
            debugDirHandle = await window.showDirectoryPicker({ mode: 'read' });
            labelDebugFolder.textContent = debugDirHandle.name;
            labelDebugFolder.style.display = 'block';
            btnSelectDebugFolder.classList.add('loaded');
            btnApplyDebug.disabled = false;
        } catch (e) {
            if (e.name !== 'AbortError') console.error("Erro ao selecionar pasta debug:", e);
        }
    });
}
if (btnApplyDebug) {
    btnApplyDebug.addEventListener('click', async () => {
        if (!debugDirHandle) return;
        try {
            const saveHandle = await window.showSaveFilePicker({
                suggestedName: 'Rebuilt_' + debugDirHandle.name + '.iso',
                types: [{ description: 'ISO File', accept: { 'application/octet-stream': ['.iso'] } }]
            });

            animOverlay.style.display = 'block';
            startAnim();

            const writableStream = await saveHandle.createWritable();
            await executeDebugFolderBuild(debugDirHandle, writableStream);
        } catch (e) {
            if (e.name !== 'AbortError') console.error("Erro na remontagem debug:", e);
            animOverlay.style.display = 'none';
        }
    });
}

// ═══════════════════════════════════════════════════════
// ALGORITMO DE STREAMING E PATCHING
// ═══════════════════════════════════════════════════════

async function loadMediaPayloadBytes(mediaMeta, tmpDir, payloadMap) {
    if (!mediaMeta) return null;
    let bytes;
    if (payloadMap && payloadMap.has(mediaMeta.payloadName)) {
        bytes = payloadMap.get(mediaMeta.payloadName);
    } else {
        const opsDir = await tmpDir.getDirectoryHandle('patch_ops');
        const mf = await (await opsDir.getFileHandle(mediaMeta.payloadName)).getFile();
        bytes = new Uint8Array(await mf.arrayBuffer());
    }
    if (bytes.length !== mediaMeta.size) throw new Error('A mídia do patch está incompleta.');
    if ((await sha256Blob(new Blob([bytes]))).toLowerCase() !== mediaMeta.sha256) {
        throw new Error('A mídia do patch está corrompida (SHA-256 não confere).');
    }
    return bytes;
}

async function executeStreamingPatch(origIsoFile, patchFile, openOutput, workDirHandle, { skipCredits = false } = {}) {
    const tmpName = 'raiden_tmp_' + crypto.randomUUID();
    const tmpDir  = await workDirHandle.getDirectoryHandle(tmpName, { create: true });

    try {
        updateStatusUI(1); setProgressUI(10);

        // ── 1+2. Descriptografar em memória (WebCrypto) + extrair payloads numa única passagem ──
        updateStatusUI(2); setProgressUI(15);
        const decStream = createDecryptStream(RPT_PASSWORD, patchFile, (progress) => {
            setProgressUI(15 + progress * 20);
        });
        const { xml, entries, payloadMap } = await extractPatchPayload(decStream, tmpDir, { useRamPayloads: true });
        const { ops } = parseManifestXml(xml);
        const post = parsePostSections(xml);
        if (skipCredits) {
            post.credits = null;
            post.failText = null;
            post.media = null;
            post.failMedia = null;
            post.sectorGuard = null;
        }
        console.log(`[RPT] ${entries.length} arquivo(s) no patch, ${ops.length} operação(ões).`);

        let hooks = {};
        if (needsBoot(post)) {
            const { bootHooks } = await import('./raiden_boot.js');
            const guard = post.sectorGuard && post.sectorGuard.mode !== 'wrapper'
                ? await GUARD.fetchGuardTemplate() : null;
            const loadMedia = async meta => meta
                ? { ...meta, data: await loadMediaPayloadBytes(meta, tmpDir, payloadMap) }
                : null;
            hooks = bootHooks({
                guard, wrapper: guard ? null : await ISOMETA.fetchWrapperTemplate(),
                spec: post.sectorGuard,
                credits: post.credits ?? undefined,
                failText: post.failText ?? undefined,
                media: await loadMedia(post.media),
                failMedia: await loadMedia(post.failMedia),
            });
        }

        updateStatusUI(4); setProgressUI(35);
        await ISO9660.PatchISO(origIsoFile, tmpDir, openOutput, {
            ...hooks,
            isoMeta: post.isoMeta || null,
            onProgress: (status, progMsg, fraction) => {
                if (status === 2) updateStatusUI(3);
                if (status === 4) {
                    if (typeof fraction === 'number') {
                        setProgressUI(50 + fraction * 48);
                        setStatusText(progMsg);
                    } else {
                        setProgressUI(Math.min(96, animProgress + 2));
                    }
                }
                if (status === 5) updateStatusUI(5);
            },
            beforeBuild: async (patchDir) => {
                if (!ops.length) return;
                const payloadRoot = await tmpDir.getDirectoryHandle('patch_ops', { create: true });
                const { report } = await applyOps({
                    ops, filesRoot: patchDir, payloadRoot, payloadMap,
                    onProgress: (f, msg) => { setProgressUI(Math.max(animProgress, 36 + f * 14)); setStatusText(msg); },
                });
                console.log('[RPT] operações aplicadas e verificadas:', report);
            },
        });

        setProgressUI(100);
        updateStatusUI(5);
        setTimeout(() => { triggerFinale(); }, 300);
        setTimeout(() => {
            btnCloseAnim.style.pointerEvents = 'auto';
            btnCloseAnim.style.opacity = '1';
        }, 2000);
    } finally {
        await cleanupWorkDir(workDirHandle, [tmpName]);
    }
}

async function executeDebugFolderBuild(debugDirHandle, writableStream) {
    updateStatusUI(4); setProgressUI(20);
    await ISO9660.BuildISO(debugDirHandle, writableStream, {
        volumeLabel: debugDirHandle.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_').substring(0, 32) || "RAIDEN_DEBUG",
        onProgress: (status, progMsg) => {
            if (status === 4) updateStatusUI(4);
            if (status === 5) updateStatusUI(5);
            setProgressUI(Math.min(95, animProgress + 5));
        }
    });

    setProgressUI(100);
    updateStatusUI(5);
    setTimeout(() => { triggerFinale(); }, 300);
    setTimeout(() => {
        btnCloseAnim.style.pointerEvents = 'auto';
        btnCloseAnim.style.opacity = '1';
    }, 2000);
}

// ═══════════════════════════════════════════════════════
// EXTRAÇÃO DO PAYLOAD DO PATCH (STREAMING + VALIDAÇÃO)
// ═══════════════════════════════════════════════════════

// Leitor sequencial sobre um ReadableStream, com limites e erro claro em arquivo truncado.
class ByteStream {
    constructor(stream) { this.r = stream.getReader(); this.buf = new Uint8Array(0); this.pos = 0; this.ended = false; }
    async _more() {
        if (this.ended) return false;
        const { value, done } = await this.r.read();
        if (done) { this.ended = true; return false; }
        if (this.pos >= this.buf.length) { this.buf = value; this.pos = 0; }
        else {
            const rest = this.buf.length - this.pos;
            const nb = new Uint8Array(rest + value.length);
            nb.set(this.buf.subarray(this.pos)); nb.set(value, rest);
            this.buf = nb; this.pos = 0;
        }
        return true;
    }
    async need(n) {
        while (this.buf.length - this.pos < n) { if (!(await this._more())) return false; }
        return true;
    }
    async take(n) {
        if (!(await this.need(n))) throw new Error('Patch truncado ou corrompido.');
        const out = this.buf.subarray(this.pos, this.pos + n);
        this.pos += n;
        return out;                       // view: use antes da próxima leitura
    }
    async cstring(max) {
        const bytes = [];
        for (;;) {
            if (!(await this.need(1))) throw new Error('Patch truncado ou corrompido.');
            const b = this.buf[this.pos++];
            if (b === 0) return new Uint8Array(bytes);
            if (bytes.length >= max) throw new Error('Patch inválido: campo de texto longo demais.');
            bytes.push(b);
        }
    }
    async copyTo(sink, n) {
        const FLUSH_SZ = 4 * 1024 * 1024;
        let rem = n;
        let outBuf = null, outPos = 0;
        const flush = async () => {
            if (outBuf && outPos > 0) {
                await sink.write(outPos === outBuf.length ? outBuf : outBuf.subarray(0, outPos));
                outPos = 0;
            }
        };
        while (rem > 0) {
            if (this.pos >= this.buf.length && !(await this._more())) throw new Error('Patch truncado: arquivo interno incompleto.');
            const k = Math.min(rem, this.buf.length - this.pos);
            const view = this.buf.subarray(this.pos, this.pos + k);
            this.pos += k;
            rem -= k;
            if (k >= FLUSH_SZ) {
                await flush();
                await sink.write(view);
            } else {
                if (!outBuf) outBuf = new Uint8Array(Math.min(n, FLUSH_SZ));
                if (outPos + k > outBuf.length) await flush();
                outBuf.set(view, outPos);
                outPos += k;
            }
        }
        await flush();
    }
    async readBytes(n) {
        const out = new Uint8Array(n);
        let written = 0;
        while (written < n) {
            if (this.pos >= this.buf.length && !(await this._more())) throw new Error('Patch truncado: arquivo interno incompleto.');
            const k = Math.min(n - written, this.buf.length - this.pos);
            out.set(this.buf.subarray(this.pos, this.pos + k), written);
            this.pos += k;
            written += k;
        }
        return out;
    }
    async release() { try { await this.r.cancel(); } catch (_) { /* já terminado */ } }
}

/**
 * Lê o .rpt já descriptografado (FileSystemFileHandle OU ReadableStream em memória) e grava:
 *   - entradas normais        → tmpDir/patch_files/<caminho>   (substituem arquivos da ISO — comportamento v1)
 *   - entradas "__rpt/..."    → tmpDir/patch_ops/<caminho>     (ou payloadMap em RAM se useRamPayloads)
 */
async function extractPatchPayload(source, tmpDir, { useRamPayloads = false } = {}) {
    const filesDir = await tmpDir.getDirectoryHandle('patch_files', { create: true });
    const opsDir   = await tmpDir.getDirectoryHandle('patch_ops',   { create: true });
    const stream = source instanceof ReadableStream ? source : (await source.getFile()).stream();
    const bs = new ByteStream(stream);
    const entries = [];
    const payloadMap = useRamPayloads ? new Map() : null;
    const RAM_ENTRY_MAX = 32 * 1024 * 1024;
    const RAM_TOTAL_MAX = 128 * 1024 * 1024;
    let ramUsed = 0;
    let xml = '';

    try {
        const head = await bs.take(6);
        if (new TextDecoder().decode(head.subarray(0, 4)) !== 'RPTP') throw new Error('Assinatura de patch inválida!');

        xml = new TextDecoder('utf-8').decode(await bs.cstring(MAX_MANIFEST_BYTES));

        while (await bs.need(8)) {               // <8 bytes sobrando = fim (tolerância do formato v1)
            const sz = await bs.take(8);
            const big = new DataView(sz.buffer, sz.byteOffset, 8).getBigUint64(0, true);
            if (big > BigInt(LIMITS.maxFileBytes)) throw new Error('Patch inválido: arquivo interno maior que 4 GiB.');
            const size = Number(big);

            const name = new TextDecoder().decode(await bs.cstring(LIMITS.maxPathChars));
            if (entries.length >= MAX_ENTRIES) throw new Error('Patch inválido: arquivos demais.');

            if (!name) { await bs.copyTo({ write: async () => {} }, size); continue; }   // entrada sem nome: ignora

            const norm = name.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\/+/, '');
            const isOp = norm.startsWith(RPT_PAYLOAD_PREFIX);
            const parts = parseRelPath(isOp ? norm.slice(RPT_PAYLOAD_PREFIX.length) : norm, 'arquivo do patch');

            if (isOp && payloadMap && size <= RAM_ENTRY_MAX && ramUsed + size <= RAM_TOTAL_MAX) {
                const bytes = await bs.readBytes(size);
                payloadMap.set(parts.join('/'), bytes);
                ramUsed += size;
            } else {
                const fh = await createPayloadFile(isOp ? opsDir : filesDir, parts);
                const writable = await fh.createWritable();
                try {
                    await bs.copyTo(writable, size);
                    await writable.close();
                } catch (e) {
                    try { await writable.abort(); } catch (_) { /* já fechado */ }
                    throw e;
                }
            }
            entries.push(norm);
        }
    } finally {
        await bs.release();
    }
    return { xml, entries, payloadMap };
}

// ═══════════════════════════════════════════════════════
// UTILITÁRIOS
// ═══════════════════════════════════════════════════════

function formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024, sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function escHtml(str) {
    return String(str)
        .replace(/&/g,'&amp;').replace(/</g,'&lt;')
        .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function slugify(str) {
    return (str || 'unknown')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .substring(0, 64);
}

// Banner temporário (substitui alert() por UI inline). kind: 'info' | 'error'
let _infoBanner = null, _bannerTimer = null;
function showInfoBanner(msg, kind = 'info') {
    if (_infoBanner) _infoBanner.remove();
    clearTimeout(_bannerTimer);
    const err = kind === 'error';
    _infoBanner = document.createElement('div');
    _infoBanner.style.cssText = `
        position: fixed; bottom: 1.5rem; left: 50%; transform: translateX(-50%);
        z-index: 10000; background: ${err ? 'rgba(40,5,5,0.97)' : 'rgba(5,15,40,0.97)'};
        border: 1px solid ${err ? 'rgba(255,59,59,0.6)' : 'rgba(51,170,255,0.5)'};
        border-radius: 10px; padding: 0.9rem 1.5rem; cursor: pointer;
        font-family: 'Share Tech Mono', monospace; font-size: 0.82rem;
        color: ${err ? '#ffd0d0' : '#c8dff8'}; letter-spacing: 0.08em; max-width: 90vw; text-align: center;
        box-shadow: 0 0 30px ${err ? 'rgba(255,59,59,0.2)' : 'rgba(51,170,255,0.2)'}; animation: rp-fade-in 0.3s ease;
    `;
    _infoBanner.textContent = msg;               // textContent: nunca interpreta HTML
    _infoBanner.addEventListener('click', hideInfoBanner);
    document.body.appendChild(_infoBanner);
}
function showErrorBanner(msg) {
    showInfoBanner('⚠️ ' + msg + '  (clique para fechar)', 'error');
    _bannerTimer = setTimeout(hideInfoBanner, 20000);
}
function hideInfoBanner() {
    clearTimeout(_bannerTimer);
    if (_infoBanner) { _infoBanner.remove(); _infoBanner = null; }
}
function setStatusText(msg) {
    const el = document.getElementById('statusMsg');
    if (el) el.textContent = String(msg);
}

// ═══════════════════════════════════════════════════════
// PAINEL DE PROGRESSO (compacto)
// Antes era uma animação em tela cheia (canvas com partículas, relâmpagos e sombras recalculados a cada quadro) que
// competia com a gravação da ISO e travava o navegador. Agora é um cartão pequeno: anel SVG + texto, sem laço de animação.
// ═══════════════════════════════════════════════════════

const RING_LEN = 151;                       // 2π·24
let animProgress = 0, _lastPct = -1;
const _el = (id) => document.getElementById(id);

const MSGS = [
    [0,  'Iniciando...'],
    [18, 'Validando MD5 da ISO...'],
    [32, 'Extraindo arquivos modificados...'],
    [48, 'Construindo Árvore Path Table UDF...'],
    [76, 'Realocando blocos lógicos da ISO...'],
    [97, 'Finalizando...']
];

function startAnim() {
    restartAnim();
    animOverlay.style.display = 'block';
    document.body.classList.add('rp-recording');
}

function setProgressUI(p) {
    animProgress = Math.max(0, Math.min(100, p));
    document.documentElement.style.setProperty('--disc-progress', animProgress + '%');
    const pct = Math.floor(animProgress);
    if (pct === _lastPct) return;           // só mexe no DOM quando o número muda
    _lastPct = pct;
    _el('ringPath').style.strokeDashoffset = RING_LEN * (1 - animProgress / 100);
    _el('pctLabel').textContent = pct + '%';
}

function updateStatusUI(idxOrPercent) {
    let msg;
    if (idxOrPercent < MSGS.length) msg = MSGS[idxOrPercent][1];
    else { msg = MSGS[0][1]; for (const [t, m] of MSGS) if (idxOrPercent >= t) msg = m; }
    _el('statusMsg').textContent = msg;
}

function triggerFinale() {
    setProgressUI(100);
    document.body.classList.remove('rp-recording');
    _el('statusTitleText').textContent = 'CONCLUÍDO';
    animOverlay.classList.add('done');
}

function restartAnim() {
    document.body.classList.remove('rp-recording');
    document.documentElement.style.setProperty('--disc-progress', '0%');
    animProgress = 0; _lastPct = -1;
    animOverlay.classList.remove('done');
    _el('ringPath').style.strokeDashoffset = RING_LEN;
    _el('pctLabel').textContent = '0%';
    _el('statusTitleText').textContent = 'APLICANDO PATCH';
    _el('statusMsg').textContent = 'Iniciando...';
    btnCloseAnim.style.pointerEvents = ''; btnCloseAnim.style.opacity = '';
}

// O seletor nativo também pode ser usado enquanto os módulos ainda carregam.
function bindFileInput(input, onFile) {
    const receive = async () => {
        const file = input.files?.[0];
        if (!file) return;
        input.value = ''; // permite escolher o mesmo arquivo após uma correção
        try {
            await onFile(file);
        } catch (error) {
            console.error('Erro ao selecionar arquivo', error);
            showErrorBanner('Falha ao abrir ' + file.name + ' — ' + error.message);
        }
    };
    input.addEventListener('change', receive);
    if (input.files?.length) void receive();
}
bindFileInput(isoInput, selectIso);
bindFileInput(patchInput, selectPatch);
