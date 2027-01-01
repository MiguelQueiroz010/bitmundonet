import test from 'node:test';
import assert from 'node:assert/strict';
import { guideProject, attachGuide, guideHTML } from '../scripts/game_guide.js';

test('explicit guide links override legacy cover folders and can be disabled', () => {
  const game = {id:'1', cover:'/projects/psx/alundra2/media/icon.png'};
  assert.equal(guideProject(game), 'alundra2');
  assert.equal(guideProject({...game, projectId:'new-id'}), 'new-id');
  assert.equal(guideProject({...game, projectId:''}), '');
  assert.equal(guideProject({...game, active:false}), '');
});

test('only published content becomes a section, without example audio URLs', () => {
  const html = guideHTML({title:'A & B', lore:'História', ost:[{title:'Tema', url:'https://example.com/audio/x.mp3'}], cheats:[{name:'Extra', code:'123'}]});
  assert.match(html, /A &amp; B/);
  assert.match(html, /data-part="historia"/);
  assert.match(html, /data-part="dicas"/);
  assert.match(html, /Tema/);
  assert.doesNotMatch(html, /example\.com|data-part="galeria"|undefined/);
});

test('guide tabs preserve the project content and only appear for linked games', () => {
  const page = '<head></head><p id="project-summary">Resumo</p><main id="body">Downloads</main>';
  assert.equal(attachGuide(page), page);
  const result = attachGuide(page, {title:'Jogo',summary:'Texto'});
  assert.match(result, /href="#guia"/);
  assert.match(result, /id="project-details">Downloads/);
  assert.match(result, /id="game-guide" hidden/);
});
