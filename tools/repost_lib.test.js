import assert from 'assert';
import { shouldTry, filterRecent, redact, isPermanentGraphError, MAX_ATTEMPTS, BACKOFF_MINUTES } from './repost_lib.js';

const now = Date.parse('2026-11-29T20:00:00Z');
const mins = m => new Date(now - m * 60000).toISOString();

// desligado e sem force -> nunca
assert.equal(shouldTry({}, 'fb', { enabled: false, now }), false);
// ligado, primeira vez -> tenta
assert.equal(shouldTry({}, 'fb', { enabled: true, now }), true);
// já postado -> não, nem com force
assert.equal(shouldTry({ fbPosted: true }, 'fb', { forced: true, now }), false);
// desistiu (erro permanente) -> não, a menos que force
assert.equal(shouldTry({ fbGaveUp: true }, 'fb', { enabled: true, now }), false);
assert.equal(shouldTry({ fbGaveUp: true }, 'fb', { forced: true, now }), true);
// backoff: 1 tentativa há 30 min -> espera; há 130 min -> tenta
assert.equal(shouldTry({ fbAttempts: 1, fbLastAttemptAt: mins(30) }, 'fb', { enabled: true, now }), false);
assert.equal(shouldTry({ fbAttempts: 1, fbLastAttemptAt: mins(BACKOFF_MINUTES + 10) }, 'fb', { enabled: true, now }), true);
// backoff cresce com as tentativas
assert.equal(shouldTry({ fbAttempts: 2, fbLastAttemptAt: mins(BACKOFF_MINUTES + 10) }, 'fb', { enabled: true, now }), false);
assert.equal(shouldTry({ fbAttempts: 2, fbLastAttemptAt: mins(2 * BACKOFF_MINUTES + 10) }, 'fb', { enabled: true, now }), true);
// limite de tentativas
assert.equal(shouldTry({ fbAttempts: MAX_ATTEMPTS, fbLastAttemptAt: mins(9999) }, 'fb', { enabled: true, now }), false);

// idade
const vids = [
  { videoId: 'new', published: mins(60) },
  { videoId: 'old', published: mins(60 * 24 * 10) },
  { videoId: 'nodate', published: '' }
];
assert.deepEqual(filterRecent(vids, 3, now).map(v => v.videoId), ['new']);
assert.equal(filterRecent(vids, 0, now).length, 3);

// token nunca vaza
const r = redact('GET ...?access_token=EAABsecret123&x=1 token EAABsecret123', ['EAABsecret123']);
assert.ok(!r.includes('EAABsecret123'), r);

// classificação
assert.equal(isPermanentGraphError({ error: { code: 200 } }), true);
assert.equal(isPermanentGraphError({ error: { code: 190 } }), true);
assert.equal(isPermanentGraphError({ error: { code: 2 } }), false);
assert.equal(isPermanentGraphError({}), false);

import { renderCaption } from './repost_lib.js';
assert.equal(renderCaption('{title} | {url} | {hashtags}', { title: 'A$&B', url: 'u', hashtags: '#x' }), 'A$&B | u | #x');
assert.ok(renderCaption('', { title: 'T' }).startsWith('T'));
assert.equal(renderCaption('abcdef', {}, 3), 'abc');

assert.equal(shouldTry({ fbPosted: true }, 'fb', { forced: true }), false);
assert.equal(shouldTry({ fbPosted: true }, 'fb', { forced: true, repost: true }), true);
assert.equal(shouldTry({ fbPosted: true }, 'fb', { enabled: true, repost: true }), false);

console.log('repost_lib: todos os testes passaram');
