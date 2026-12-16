import { dbPromise, authPromise } from './db-context.js';
import { doc, getDoc, setDoc, increment, onSnapshot } from "https://www.gstatic.com/firebasejs/9.17.1/firebase-firestore.js";
import { onAuthStateChanged, GoogleAuthProvider, signInWithPopup } from "https://www.gstatic.com/firebasejs/9.17.1/firebase-auth.js";

const POLL_CACHE_KEY = 'bitmundo_poll_config';

export const DEFAULT_POLL_CONFIG = {
    enabled: true,
    sectionTitle: "Enquetes",
    mode: "embed",
    embedUrl: "https://widget.livepix.gg/embed/254c0c4a-babf-496a-8216-b6424b2d2e7c",
    embedHeight: 350,
    customPoll: {
        id: "poll_default",
        question: "Qual projeto você gostaria de ver em seguida?",
        description: "",
        allowVoteChange: true,
        showResultsBeforeVote: true,
        closed: false,
        options: [
            { id: "opt_1", label: "Opção 1", emoji: "🎮" },
            { id: "opt_2", label: "Opção 2", emoji: "🔥" }
        ]
    }
};

export function extractSafeEmbedUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let url = raw.trim();
    if (!url) return '';

    const srcMatch = url.match(/src=["']([^"']+)["']/i);
    if (srcMatch && srcMatch[1]) {
        url = srcMatch[1].trim();
    }

    try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            return parsed.href;
        }
    } catch (e) {}
    return '';
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function mergePollConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const customSrc = src.customPoll && typeof src.customPoll === 'object' ? src.customPoll : {};
    const rawOpts = Array.isArray(customSrc.options) ? customSrc.options : DEFAULT_POLL_CONFIG.customPoll.options;

    const cleanOptions = rawOpts
        .filter(o => o && typeof o.label === 'string' && o.label.trim() !== '')
        .map((o, idx) => ({
            id: (typeof o.id === 'string' && o.id.trim()) ? o.id.trim() : `opt_${idx + 1}`,
            label: o.label.trim(),
            emoji: typeof o.emoji === 'string' ? o.emoji.trim() : ''
        }));

    return {
        enabled: src.enabled !== false,
        sectionTitle: (typeof src.sectionTitle === 'string' && src.sectionTitle.trim()) ? src.sectionTitle.trim() : DEFAULT_POLL_CONFIG.sectionTitle,
        mode: src.mode === 'custom' ? 'custom' : 'embed',
        embedUrl: typeof src.embedUrl === 'string' ? src.embedUrl : DEFAULT_POLL_CONFIG.embedUrl,
        embedHeight: Math.min(1200, Math.max(180, parseInt(src.embedHeight, 10) || DEFAULT_POLL_CONFIG.embedHeight)),
        customPoll: {
            id: (typeof customSrc.id === 'string' && customSrc.id.trim()) ? customSrc.id.trim() : DEFAULT_POLL_CONFIG.customPoll.id,
            question: typeof customSrc.question === 'string' ? customSrc.question.trim() : DEFAULT_POLL_CONFIG.customPoll.question,
            description: typeof customSrc.description === 'string' ? customSrc.description.trim() : '',
            allowVoteChange: customSrc.allowVoteChange !== false,
            showResultsBeforeVote: customSrc.showResultsBeforeVote !== false,
            closed: customSrc.closed === true,
            options: cleanOptions
        }
    };
}

let unsubConfig = null;
let unsubCounts = null;
let unsubUserVote = null;
let unsubAuth = null;
let currentUser = null;
let isVoting = false;
let activePollSignature = '';

function cleanupVoteListeners() {
    if (unsubCounts) { unsubCounts(); unsubCounts = null; }
    if (unsubUserVote) { unsubUserVote(); unsubUserVote = null; }
}

function cleanupAllListeners() {
    if (unsubConfig) { unsubConfig(); unsubConfig = null; }
    if (unsubAuth) { unsubAuth(); unsubAuth = null; }
    cleanupVoteListeners();
}

function showPollToast(message) {
    let toast = document.getElementById('bm-poll-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'bm-poll-toast';
        toast.style.cssText = [
            'position:fixed', 'bottom:24px', 'left:50%', 'transform:translateX(-50%)',
            'background:rgba(15,23,42,0.95)', 'color:#f8fafc', 'padding:10px 18px',
            'border-radius:10px', 'border:1px solid rgba(59,130,246,0.45)',
            'box-shadow:0 10px 25px rgba(0,0,0,0.5)', 'font-size:0.9rem',
            'font-weight:600', 'z-index:100000', 'opacity:0',
            'transition:opacity 0.25s ease', 'pointer-events:none'
        ].join(';');
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = '1';
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => { toast.style.opacity = '0'; }, 2800);
}

function renderCustomPollUI(contentEl, customPoll) {
    const options = customPoll.options || [];
    if (!customPoll.question || options.length < 2) {
        cleanupVoteListeners();
        contentEl.innerHTML = `<div class="bm-poll-empty">Nenhuma enquete personalizada configurada no momento.</div>`;
        return;
    }

    const statusBadge = customPoll.closed
        ? `<span class="bm-poll-badge closed">🔒 Votação Encerrada</span>`
        : `<span class="bm-poll-badge open">🟢 Votação Aberta</span>`;

    const descMarkup = customPoll.description
        ? `<p class="bm-poll-desc">${escapeHtml(customPoll.description)}</p>`
        : '';

    const optionsMarkup = options.map((opt) => {
        const emojiHtml = opt.emoji ? `<span class="bm-poll-emoji">${escapeHtml(opt.emoji)}</span>` : '';
        return `
            <button type="button" class="bm-poll-option" data-opt-id="${escapeHtml(opt.id)}" ${customPoll.closed ? 'disabled' : ''}>
                <span class="bm-poll-bar" style="width: 0%;"></span>
                <span class="bm-poll-option-content">
                    <span class="bm-poll-label-wrap">
                        ${emojiHtml}
                        <span class="bm-poll-label">${escapeHtml(opt.label)}</span>
                    </span>
                    <span class="bm-poll-right">
                        <span class="bm-poll-check" aria-hidden="true">✓</span>
                        <span class="bm-poll-stats">0%</span>
                    </span>
                </span>
            </button>
        `;
    }).join('');

    contentEl.innerHTML = `
        <div class="bm-poll-card" data-poll-id="${escapeHtml(customPoll.id)}">
            <div class="bm-poll-header">
                <div class="bm-poll-meta-row">
                    ${statusBadge}
                    <span class="bm-poll-total" id="bm-poll-total">0 votos</span>
                </div>
                <h3 class="bm-poll-question">${escapeHtml(customPoll.question)}</h3>
                ${descMarkup}
            </div>
            <div class="bm-poll-options">
                ${optionsMarkup}
            </div>
            <div class="bm-poll-footer" id="bm-poll-footer"></div>
        </div>
    `;

    let latestCounts = {};
    let currentUserChoice = null;

    const refreshVisuals = () => {
        const optionBtns = contentEl.querySelectorAll('.bm-poll-option');
        const totalEl = contentEl.querySelector('#bm-poll-total');
        const footerEl = contentEl.querySelector('#bm-poll-footer');

        let totalVotes = 0;
        options.forEach((opt) => {
            const count = Math.max(0, Number(latestCounts[opt.id]) || 0);
            totalVotes += count;
        });

        const revealResults = customPoll.showResultsBeforeVote || customPoll.closed || !!currentUserChoice;

        if (totalEl) {
            totalEl.textContent = `${totalVotes} ${totalVotes === 1 ? 'voto' : 'votos'}`;
        }

        optionBtns.forEach((btn) => {
            const optId = btn.getAttribute('data-opt-id');
            const count = Math.max(0, Number(latestCounts[optId]) || 0);
            const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
            const bar = btn.querySelector('.bm-poll-bar');
            const stats = btn.querySelector('.bm-poll-stats');
            const isVoted = currentUserChoice === optId;

            btn.classList.toggle('voted', isVoted);

            if (revealResults) {
                if (bar) bar.style.width = `${pct}%`;
                if (stats) stats.textContent = `${count} ${count === 1 ? 'voto' : 'votos'} • ${pct}%`;
            } else {
                if (bar) bar.style.width = '0%';
                if (stats) stats.textContent = 'Vote para ver';
            }
        });

        if (footerEl) {
            if (customPoll.closed) {
                footerEl.textContent = '🔒 Esta enquete foi encerrada.';
            } else if (!currentUser) {
                footerEl.textContent = '🔒 1 voto por conta Google — clique em uma opção para entrar e votar.';
            } else if (currentUserChoice) {
                footerEl.textContent = customPoll.allowVoteChange
                    ? '✓ Você votou nesta enquete. Clique em outra opção se quiser trocar.'
                    : '✓ Seu voto foi registrado (alteração desativada).';
            } else {
                footerEl.textContent = '✨ Clique em uma opção para registrar seu voto.';
            }
        }
    };

    contentEl.querySelectorAll('.bm-poll-option').forEach((btn) => {
        btn.addEventListener('click', () => {
            const optId = btn.getAttribute('data-opt-id');
            castVote(customPoll, optId);
        });
    });

    const subscribeVotes = async () => {
        cleanupVoteListeners();
        const db = await dbPromise;
        const pollDocId = `poll_${customPoll.id}`;

        unsubCounts = onSnapshot(
            doc(db, "reactions", pollDocId),
            (snap) => {
                latestCounts = snap.exists() ? (snap.data() || {}) : {};
                refreshVisuals();
            },
            (err) => {
                console.warn("[Poll] Erro ao escutar contagem de votos:", err);
                refreshVisuals();
            }
        );

        const subscribeUserChoice = (user) => {
            if (unsubUserVote) { unsubUserVote(); unsubUserVote = null; }
            currentUserChoice = null;
            if (!user) {
                refreshVisuals();
                return;
            }
            unsubUserVote = onSnapshot(
                doc(db, "reactions", pollDocId, "users", user.uid),
                (snap) => {
                    currentUserChoice = snap.exists() ? (snap.data()?.type || null) : null;
                    refreshVisuals();
                },
                (err) => {
                    console.warn("[Poll] Erro ao escutar voto do usuário:", err);
                    refreshVisuals();
                }
            );
        };

        subscribeUserChoice(currentUser);

        if (unsubAuth) { unsubAuth(); unsubAuth = null; }
        const auth = await authPromise;
        unsubAuth = onAuthStateChanged(auth, (user) => {
            currentUser = user;
            subscribeUserChoice(user);
        });
    };

    refreshVisuals();
    subscribeVotes();
}

async function castVote(customPoll, optionId) {
    if (customPoll.closed || isVoting) return;
    isVoting = true;

    try {
        const auth = await authPromise;
        if (!currentUser) {
            currentUser = auth.currentUser;
        }
        if (!currentUser) {
            const provider = new GoogleAuthProvider();
            const res = await signInWithPopup(auth, provider);
            currentUser = res.user;
        }
        if (!currentUser) return;

        const db = await dbPromise;
        const pollDocId = `poll_${customPoll.id}`;
        const userDocRef = doc(db, "reactions", pollDocId, "users", currentUser.uid);
        const countsDocRef = doc(db, "reactions", pollDocId);

        const userSnap = await getDoc(userDocRef);
        const oldOptionId = userSnap.exists() ? userSnap.data()?.type : null;

        if (oldOptionId === optionId) {
            showPollToast('Você já votou nesta opção.');
            return;
        }
        if (oldOptionId && !customPoll.allowVoteChange) {
            showPollToast('Esta enquete não permite alterar o voto.');
            return;
        }

        const updates = { [optionId]: increment(1) };
        if (oldOptionId) {
            updates[oldOptionId] = increment(-1);
        }

        await setDoc(userDocRef, {
            type: optionId,
            votedAt: new Date().toISOString()
        }, { merge: true });

        await setDoc(countsDocRef, updates, { merge: true });

        showPollToast(oldOptionId ? '🔄 Voto atualizado!' : '✅ Voto registrado!');
    } catch (e) {
        console.error('[Poll] Erro ao votar:', e);
        if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') {
            showPollToast('Login cancelado.');
        } else if (e.code === 'permission-denied') {
            showPollToast('Faça login para registrar seu voto.');
        } else {
            showPollToast('Não foi possível registrar seu voto.');
        }
    } finally {
        setTimeout(() => { isVoting = false; }, 500);
    }
}

function renderPollConfig(rawCfg) {
    const section = document.getElementById('enquetes-section');
    const titleEl = document.getElementById('enquetes-title');
    const contentEl = document.getElementById('enquetes-content');
    const spacerEl = document.getElementById('enquetes-spacer');
    if (!section || !contentEl) return;

    const cfg = mergePollConfig(rawCfg);

    if (!cfg.enabled) {
        cleanupVoteListeners();
        activePollSignature = 'disabled';
        section.style.display = 'none';
        if (spacerEl) spacerEl.style.display = 'none';
        return;
    }

    section.style.display = '';
    if (spacerEl) spacerEl.style.display = '';
    if (titleEl) titleEl.textContent = cfg.sectionTitle || 'Enquetes';

    const signature = JSON.stringify(cfg);
    if (signature === activePollSignature) return;
    activePollSignature = signature;

    if (cfg.mode === 'custom') {
        renderCustomPollUI(contentEl, cfg.customPoll);
        return;
    }

    // Embed mode
    cleanupVoteListeners();
    const safeUrl = extractSafeEmbedUrl(cfg.embedUrl);
    if (!safeUrl) {
        contentEl.innerHTML = `<div class="bm-poll-empty">Nenhuma enquete configurada no momento.</div>`;
        return;
    }

    contentEl.innerHTML = `
        <iframe class="bm-poll-iframe"
            style="border-radius: 12px; border: none; width: 100%;"
            src="${escapeHtml(safeUrl)}"
            width="100%"
            height="${cfg.embedHeight}px"
            loading="lazy"
            allowfullscreen></iframe>
    `;
}

export async function initPollSection() {
    cleanupAllListeners();
    activePollSignature = '';

    const section = document.getElementById('enquetes-section');
    if (!section) return;

    // Immediate paint from localStorage cache if available
    try {
        const cached = localStorage.getItem(POLL_CACHE_KEY);
        if (cached) {
            renderPollConfig(JSON.parse(cached));
        }
    } catch (e) {}

    try {
        const db = await dbPromise;
        const auth = await authPromise;
        currentUser = auth.currentUser;

        const siteConfigRef = doc(db, "articles", "site_config_main");
        unsubConfig = onSnapshot(
            siteConfigRef,
            (snap) => {
                if (snap.exists() && snap.data().poll_config) {
                    const pollCfg = snap.data().poll_config;
                    try {
                        localStorage.setItem(POLL_CACHE_KEY, JSON.stringify(pollCfg));
                    } catch (e) {}
                    renderPollConfig(pollCfg);
                } else {
                    renderPollConfig(DEFAULT_POLL_CONFIG);
                }
            },
            (err) => {
                console.warn('[Poll] Erro ao sincronizar enquete do Firestore:', err);
            }
        );
    } catch (e) {
        console.warn('[Poll] Falha ao inicializar módulo de enquetes:', e);
    }
}

window.initPollSection = initPollSection;
