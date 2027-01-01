// Shared between the static build and live Firestore updates.
function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

function media(src) {
  return typeof src === 'string' && /^(https?:\/\/|\/?(?:projects|media)\/)/i.test(src)
    ? escape(src) : '';
}

function displayDate(value) {
  const date = value?.toDate?.() ?? value;
  return date instanceof Date ? date.toLocaleDateString('pt-BR') :
    String(date || '').replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, '$3/$2/$1');
}

export function articleMarkup(post) {
  const {id, title, image, author, _contentHtml} = post;
  return `<article class="article reader-article" data-article-id="${escape(id)}">
    <header>
      <small>${escape(displayDate(post._published || post.date || post.sortDate))} · ${escape(author || 'Bit.Raiden')}</small>
      <h3 class="article-title" tabindex="-1">${escape(title)}</h3>
      <button type="button" data-comments-jump>Ir aos comentários ↓</button>
    </header>
${media(image) ? `<img class="article-title-img" src="${media(image)}" alt="" loading="lazy">` : ''}
    <div class="article-content">${_contentHtml || ''}</div>
    <div id="reader-reactions"></div>
    <section class="reader-discussion">
      <h3 tabindex="-1">Comentários</h3>
      <div id="reader-comments" class="comments-list"><p>Carregando comentários…</p></div>
      <div class="comment-form-box" hidden>
        <form id="reader-form" style="display:none">
          <textarea aria-label="Seu comentário" placeholder="Escreva um comentário…" required></textarea>
          <button type="submit" class="comment-submit-btn">Enviar comentário</button>
        </form>
      </div>
    </section>
  </article>`;
}

function pager(count) {
  return `<div class="reader-pager">
    <button type="button" data-step="-1" disabled>‹ Mais recente</button>
    <span data-position>1 de ${count}</span>
    <button type="button" data-step="1"${count < 2 ? ' disabled' : ''}>Mais antiga ›</button>
  </div>`;
}

export function readerMarkup(posts) {
  if (!posts.length) return '<p>Nenhuma publicação disponível.</p>';
  return `<select aria-label="Escolher publicação">
    ${posts.map(p => `<option value="${escape(p.id)}">${escape(p.title)}</option>`).join('\n    ')}
  </select>
  ${pager(posts.length)}
  <div data-current>${articleMarkup(posts[0])}</div>
  ${pager(posts.length)}
  ${posts.slice(1).map(p => `<template>${articleMarkup(p)}</template>`).join('\n  ')}`;
}

function updated(project) {
  const value = project.updatedAt || project.migratedAt;
  return value?.toMillis?.() ?? (Date.parse(value) || 0);
}

function featured(projects) {
  return [...projects].sort((a,b) => updated(b) - updated(a)).slice(0,5);
}

function percentage(project) {
  if (project.status === 'Completo') return 100;
  const raw = String(project.progress?.global ?? '').trim().replace(',', '.');
  if (!/^\d+(\.\d+)?\s*%?$/.test(raw)) return null;
  return Math.min(100, parseFloat(raw));
}

function meter(value, title) {
  return value === null ? '' :
    `<progress class="project-meter" aria-label="Progresso de ${escape(title)}" max="100" value="${value}">${value}%</progress>`;
}

export function progressPanel(projects) {
  const rows = featured(projects).slice(0,3).map(project => {
    const value = percentage(project);
    return `<a data-no-pjax href="/projetos/${encodeURIComponent(project.id)}.html">
        <span>${escape(project.title)}</span>
        <strong>${value === null ? 'Sem dados' : value + '%'}</strong>
        ${meter(value, project.title)}
      </a>`;
  });
  if (!rows.length) return '';
  return `<section class="glass-panel sidebar-widget featured-progress">
      <h2>Progresso dos destaques</h2>
      ${rows.join('\n      ')}
    </section>`;
}

export function highlights(projects) {
  return featured(projects).map((p,i) => {
    const gallery = Array.isArray(p.gallery) ? p.gallery.map(item => item?.src || item) : [];
    const gif = gallery.find(src => /\.gif(?:[?#]|$)/i.test(src));
    const cover = media(p.cover) || media(p.thumbnail) || media(gallery[0]) || '/media/bitraiden-studios.png';
    const preview = media(gif) || media(gallery[0]);
    const progress = percentage(p);
    const status = progress === null ? p.status || 'Ver projeto' : progress + '% concluído';
    return `<a class="feature-link" data-no-pjax href="/projetos/${encodeURIComponent(p.id)}.html" ${i ? 'hidden' : ''}>
      <img alt="" draggable="false" decoding="async" ${i ? 'data-src' : 'src'}="${cover}" data-preview="${preview}">
      <span><b>${escape(p.title)}</b><small>${escape(status)}　→</small>${meter(progress, p.title)}</span>
    </a>`;
  }).join('\n');
}
