import test from 'node:test';
import assert from 'node:assert/strict';
import { highlights, readerMarkup, progressPanel } from '../scripts/home_content.js';

test('home opens the full latest publication and keeps others inert', () => {
  const html = readerMarkup([
    {id:'latest',title:'A & B',_published:'2026-11-11',_contentHtml:'<p>' + 'texto '.repeat(100) + 'fim</p>'},
    {id:'old',title:'Anterior',_contentHtml:'<iframe src="video"></iframe>'}
  ]);
  const current = html.replace(/<template>[\s\S]*?<\/template>/g, '');
  assert.match(current, /A &amp; B/);
  assert.match(current, /11\/11\/2026/);
  assert.match(current, /fim<\/p>/);
  assert.match(current, /data-article-id="latest"/);
  assert.match(current, /id="reader-comments"/);
  assert.equal(current.match(/<article /g).length, 1);
  assert.doesNotMatch(current, /iframe|href="\/posts\//);
  assert.match(html, /<template><article[^>]*data-article-id="old"/);
  assert.match(html, /1 de 2/);
});

test('single post and empty states have no enabled navigation', () => {
  assert.doesNotMatch(readerMarkup([]), /<button/);
  assert.equal(readerMarkup([{id:'one',title:'Primeiro'}]).match(/data-step="-?1" disabled/g).length, 4);
});

test('highlights prioritize the newest project, preview GIFs and load only one cover initially', () => {
  const data = Array.from({length: 7}, (_, id) => ({
    id, title: 'Projeto ' + id, updatedAt: {toMillis: () => id},
    cover: '/media/cover.png', gallery: [{src:'/media/still.png'}, {src:'/media/play.gif'}]
  }));
  const html = highlights(data);
  assert.equal(html.match(/<a /g).length, 5);
  assert.equal(html.match(/ hidden/g).length, 4);
  assert.equal(html.match(/ src=/g).length, 1);
  assert.match(html.split('</a>')[0], /Projeto 6/);
  assert.match(html, /data-preview="\/media\/play.gif"/);
  assert.equal(highlights([]), '');
});

test('progress panel follows slide order and keeps zero distinct from missing values', () => {
  const data = ['0%', '94,5%', null, '60%'].map((global, id) => ({
    id, title: 'Jogo ' + id, progress: { global }, updatedAt: { toMillis: () => 4 - id }
  })).reverse();
  const panel = progressPanel(data);
  assert.equal(panel.match(/<a /g).length, 3);
  assert.match(panel, /value="0"/);
  assert.match(panel, /value="94.5"/);
  assert.match(highlights(data), /94.5% concluído/);
  assert.match(panel, /Sem dados/);
  assert.doesNotMatch(panel, /Jogo 3/);
  assert.match(progressPanel([{status:'Completo',id:'a'}]), /value="100"/);
});
