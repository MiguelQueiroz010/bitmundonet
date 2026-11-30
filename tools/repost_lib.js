/**
 * Regras puras do repost (sem rede/Firestore) - testáveis com `node tools/repost_lib.test.js`.
 */

export const MAX_ATTEMPTS = 3;
export const BACKOFF_MINUTES = 120; // espera = BACKOFF_MINUTES * tentativas já feitas

/** Erro que não adianta repetir (token/permissão/configuração). */
export class PermanentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PermanentError';
    this.permanent = true;
  }
}

/** Códigos da Graph API que indicam token/permissão/conta - repetir só gera mais chamadas falhas. */
const PERMANENT_GRAPH_CODES = new Set([10, 102, 190, 200, 283, 368]);

export function isPermanentGraphError(data) {
  const code = data && data.error && data.error.code;
  return PERMANENT_GRAPH_CODES.has(code);
}

/** Remove o token de qualquer texto de erro antes de logar/gravar no Firestore. */
export function redact(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) {
    if (s && s.length > 6) out = out.split(s).join('***');
  }
  return out.replace(/access_token=[^&\s"']+/gi, 'access_token=***');
}

/**
 * Decide se ainda vale tentar uma rede para um vídeo.
 * existing: documento reposted_videos; prefix: 'ig' | 'fb' | 'reddit'.
 */
export function shouldTry(existing, prefix, { forced = false, enabled = false, repost = false, now = Date.now() } = {}) {
  if (!(forced || enabled)) return false;
  // "repost": o usuário pediu um vídeo específico, então postar de novo é intencional.
  if (forced && repost) return true;
  if (existing[`${prefix}Posted`]) return false;
  if (forced) return true;
  if (existing[`${prefix}GaveUp`]) return false;
  const attempts = existing[`${prefix}Attempts`] || 0;
  if (attempts >= MAX_ATTEMPTS) return false;
  const last = existing[`${prefix}LastAttemptAt`];
  if (last && attempts > 0) {
    const waitMs = BACKOFF_MINUTES * 60 * 1000 * attempts;
    if (now - new Date(last).getTime() < waitMs) return false;
  }
  return true;
}

/** Só vídeos recentes entram no repost automático (evita despejar o histórico na Página). */
export function filterRecent(videos, maxAgeDays, now = Date.now()) {
  if (!maxAgeDays || maxAgeDays <= 0) return videos;
  const limit = maxAgeDays * 86400000;
  return videos.filter(v => {
    const t = v.published ? new Date(v.published).getTime() : NaN;
    return Number.isFinite(t) && now - t <= limit;
  });
}

export const DEFAULT_CAPTION_TEMPLATE = '{title}\n\nVeja mais em: https://bitraiden.org\n{hashtags}';
export const DEFAULT_HASHTAGS = '#romhacking #ps2 #traducao #bitraiden #games';

/** Modelo ÚNICO de legenda, usado pelo Instagram e pela Página do Facebook. */
export function renderCaption(template, vars = {}, maxLen = 2200) {
  const tpl = template && template.trim() ? template : DEFAULT_CAPTION_TEMPLATE;
  const v = {
    title: vars.title || '',
    description: (vars.description || '').slice(0, 400),
    url: vars.url || '',
    hashtags: vars.hashtags || DEFAULT_HASHTAGS
  };
  return tpl
    .replace(/\{title\}/g, () => v.title)
    .replace(/\{description\}/g, () => v.description)
    .replace(/\{url\}/g, () => v.url)
    .replace(/\{hashtags\}/g, () => v.hashtags)
    .slice(0, maxLen);
}
