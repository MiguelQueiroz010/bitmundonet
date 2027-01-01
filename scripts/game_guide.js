import { parseArticleTags } from './utils.js';

// Existing records have numeric IDs. Their covers live in the related project folders.
export function guideProject(game) {
  if (game.active === false || game.active === 'false') return '';
  const folder = String(game.cover || '').match(/^\/?projects\/[^/]+\/([\w-]+)\/media\//i)?.[1];
  const id = game.projectId ?? folder ?? game.id;
  return /^[\w-]+$/.test(id || '') ? id : '';
}

function esc(value) {
  return String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;');
}

function url(value) {
  const path = String(value || '').trim();
  if (!/^(https?:\/\/|\/(?!\/))/i.test(path) || /^https?:\/\/(www\.)?example\.com\//i.test(path)) return '';
  return esc(path);
}

function link(href, title) {
  return url(href) ? `<a class="guide-link" href="${url(href)}" target="_blank" rel="noopener noreferrer">${esc(title)} ↗</a>` : '';
}

function section(title, content) {
  return content ? `<section class="wiki-section"><h3>${title}</h3>${content}</section>` : '';
}

function article(title, value) {
  if (!value?.trim()) return '';
  return section(title, parseArticleTags(value.replaceAll('<', '&lt;').replaceAll('>', '&gt;')));
}

export function guideHTML(g) {
  const fields = [
    ['Plataforma', g.platform], ['Lançamento', g.release_year || g.year], ['Gênero', g.genre],
    ['Desenvolvimento', g.developer], ['Editora', g.publisher], ['Região', g.region],
    ['Tradução', g.translator]
  ].filter(([,value]) => value);
  const video = g.video_url || g.video;
  const media = (g.media?.length ? g.media : g.gallery || []).map(item => {
    const src = typeof item === 'string' ? item : item.src || item.url;
    if (!url(src)) return '';
    if (/video/i.test(item.type || '') || /youtu\.be|youtube\.com|\.mp4/i.test(src))
      return link(src, item.caption || 'Vídeo');
    return `<figure><img loading="lazy" src="${url(src)}" alt="${esc(item.caption || g.title)}"><figcaption>${esc(item.caption || item.type)}</figcaption></figure>`;
  }).join('');
  const songs = (g.ost || []).map(t => `<li>${esc(t.title || 'Faixa')} ${esc(t.duration)} ${link(t.url, 'Ouvir')}</li>`).join('');
  const tips = article('Detonado e dicas', g.guide_tips || g.tips) +
    link(g.guide_url, 'Abrir guia completo') +
    (g.links || []).map(l => link(l.url, l.label || l.url)).join('') +
    section('Cheats', (g.cheats || []).map(c => `<p>${esc(c.name)}</p><pre>${esc(c.value || c.code)}</pre>`).join(''));
  const parts = [
    ['visao', 'Visão geral', article('Introdução', g.summary) + link(video, 'Assistir ao vídeo')],
    ['historia', 'História', article('Enredo e contexto', g.lore) + article('Impacto cultural', g.impact)],
    ['desenvolvimento', 'Desenvolvimento', article('Processo criativo', g.dev_details) + article('Legado tecnológico', g.dev_legacy || g.legacy)],
    ['galeria', 'Galeria', section('Imagens e vídeos', media)],
    ['trilha', 'Trilha sonora', songs && section('Trilha sonora', '<ul>' + songs + '</ul>')],
    ['romhacking', 'RomHacking', article('Detalhes da tradução', g.details_dev || g.dev_notes) + article('Créditos', g.credits_hacker || g.hacker_credits)],
    ['dicas', g.cheats?.length ? 'Guia e cheats' : 'Guia e dicas', tips]
  ].filter(([, ,content]) => content);
  return `<div class="game-wiki">
    <h2>${esc(g.title)}</h2>
    <div class="detail-tabs" role="group" aria-label="Seções do guia">
      ${parts.map(([key,label],i) => `<button type="button" class="tab-btn" aria-pressed="${!i}" data-part="${key}">${label}</button>`).join('\n      ')}
    </div>
    <div class="wiki-container">
      <div class="wiki-main">
        ${parts.map(([key,,html],i) => `<div class="wiki-article" data-content="${key}"${i ? ' hidden' : ''}>${html}</div>`).join('\n        ')}
      </div>
      <aside class="wiki-sidebar">
        <div class="infobox-title">Dados técnicos</div>
        <table class="infobox-table">${fields.map(([k,v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('')}</table>
        ${url(g.cover) ? `<img class="guide-cover" loading="lazy" src="${url(g.cover)}" alt="Capa de ${esc(g.title)}">` : ''}
      </aside>
    </div>
  </div>`;
}

export function attachGuide(html, game) {
  if (!game) return html;
  return html.replace('</head>', '    <link rel="stylesheet" href="/css/library.css">\n    <script type="module" src="/scripts/project_guide.js"></script>\n</head>')
    .replace(/<p id="project-summary">[\s\S]*?<\/p>/, summary => summary + '\n                    <a href="#guia" class="guide-link guide-shortcut">Abrir guia do jogo ↓</a>')
    .replace('<main id="body">', () => `<main id="body">
        <div class="project-tabs" id="guia" role="group" aria-label="Página do jogo">
            <button type="button" aria-controls="project-details" aria-pressed="true">Projeto</button>
            <button type="button" aria-controls="game-guide" aria-pressed="false">Guia do jogo</button>
        </div>
        <section id="game-guide" hidden aria-label="Guia do jogo">${guideHTML(game)}</section>
        <div id="project-details">`)
    .replace('</main>', '</div>\n        </main>');
}
