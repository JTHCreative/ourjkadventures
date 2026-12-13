// Tests for the admin page's menu groups (site/assets/admin-menu.js): the 20 icons, and that whatever was saved in
// the browser is made safe before it's used. Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ICONS, cleanGroups, cleanName, MAX_GROUPS, MAX_NAME } from '../site/assets/admin-menu.js';
import { admin } from '../server/admin.js';
import { tidyGroups } from '../server/admin-menu.js';
import { _resetCaches } from '../server/firebase.js';
import { fakeWorld, sign, env as baseEnv } from './helpers.mjs';

const PAGES = ['admin-shop-title', 'admin-orders-title', 'admin-codes-title'];

test('twenty icons, each only drawing: no scripts, links or outside files', () => {
  assert.equal(Object.keys(ICONS).length, 20);
  for (const [name, inner] of Object.entries(ICONS)) {
    assert.match(name, /^[a-z-]+$/);
    assert.ok(inner.length > 10, name);
    assert.doesNotMatch(inner, /<script|href|url\(|on[a-z]+=|<foreignObject|<image/i, name);
    for (const tag of inner.match(/<([a-z]+)/g)) assert.ok(['<path', '<circle', '<rect', '<line', '<polyline', '<polygon', '<ellipse'].includes(tag), name + ' ' + tag);
  }
});

test('a group name is one tidy line', () => {
  assert.equal(cleanName('  Orders   & shipping '), 'Orders & shipping');
  assert.equal(cleanName('<b>hi</b>'), 'bhi/b');
  assert.equal(cleanName('   '), 'new group');
  assert.equal(cleanName(42), 'new group');
  assert.equal(cleanName('x'.repeat(80)).length, MAX_NAME);
});

test('saved groups are checked before use', () => {
  const good = { id: 'gabc123', name: 'orders', icon: 'truck', pages: ['admin-orders-title'] };
  assert.deepEqual(cleanGroups([good], PAGES), [good]);
  assert.deepEqual(cleanGroups('nonsense', PAGES), []);
  assert.deepEqual(cleanGroups([null, 7, { id: 'nope' }, { id: 'g<script>' }], PAGES), []);
  // an icon we don't have becomes the folder; a page that's gone is forgotten; a page is in one group only
  const out = cleanGroups([
    { id: 'ga', name: 'one', icon: 'rocket', pages: ['admin-orders-title', 'admin-gone-title', 'admin-orders-title', 9] },
    { id: 'gb', name: '', icon: 'star', pages: ['admin-orders-title', 'admin-codes-title'] },
    { id: 'ga', name: 'same id again', icon: 'star', pages: [] }
  ], PAGES);
  assert.deepEqual(out, [
    { id: 'ga', name: 'one', icon: 'folder', pages: ['admin-orders-title'] },
    { id: 'gb', name: 'new group', icon: 'star', pages: ['admin-codes-title'] }
  ]);
  assert.equal(cleanGroups(Array.from({ length: 30 }, (_, i) => ({ id: 'g' + i, name: 'n', icon: 'star', pages: [] })), PAGES).length, MAX_GROUPS);
});

test('the admin page loads the groups, and says where the icons are from', () => {
  const read = (f) => fs.readFileSync(new URL('../site/assets/' + f, import.meta.url), 'utf8');
  assert.match(read('admin.js'), /import \{ mountGroups[^}]*\} from '\.\/admin-menu\.js';/);
  assert.match(read('admin-menu.js'), /Lucide[^]*ISC License/);
});

test('groups are kept with the owner\'s own account, and only a tidy list is saved', async () => {
  _resetCaches();
  const w = fakeWorld();
  const env = { ...baseEnv, ADMIN_EMAILS: 'owner@example.com, kitty@example.com' };
  const call = async (method, body, claims = { email: 'owner@example.com', sub: 'owner1' }) => {
    const r = await admin(new Request('https://x.test/api/admin/menu', { method, headers: { Authorization: 'Bearer ' + (await sign(claims)), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), env, w.fetchFn);
    return { http: r.status, ...(await r.json()) };
  };
  assert.deepEqual(await call('GET'), { http: 200, saved: false, groups: [] });
  const mine = [{ id: 'gabc', name: '  Orders &  shipping ', icon: 'truck', pages: ['admin-orders-title', 'admin-orders-title'] }];
  const saved = await call('POST', { groups: mine });
  assert.deepEqual(saved.groups, [{ id: 'gabc', name: 'Orders & shipping', icon: 'truck', pages: ['admin-orders-title'] }]);
  assert.deepEqual((await call('GET')).groups, saved.groups);
  // an emptied list is remembered as empty, not as "nothing saved"
  assert.deepEqual(await call('POST', { groups: [] }), { http: 200, saved: true, groups: [] });
  await call('POST', { groups: mine });
  // the other owner has their own
  assert.equal((await call('GET', null, { email: 'kitty@example.com', sub: 'kitty1' })).saved, false);
  assert.equal((await call('GET', null, { email: 'pup@example.com', sub: 'pup1' })).http, 403);

  for (const bad of [null, 'x', [{ id: 'nope', name: 'a', icon: 'star', pages: [] }], [{ id: 'ga', name: '<>', icon: 'star', pages: [] }],
    [{ id: 'ga', name: 'a', icon: 'Star!', pages: [] }], [{ id: 'ga', name: 'a', icon: 'star', pages: ['javascript:alert(1)'] }],
    [{ id: 'ga', name: 'a', icon: 'star', pages: [] }, { id: 'ga', name: 'b', icon: 'star', pages: [] }],
    Array.from({ length: 9 }, (_, i) => ({ id: 'g' + i, name: 'n', icon: 'star', pages: [] }))]) {
    assert.equal(tidyGroups(bad), null, JSON.stringify(bad));
    assert.equal((await call('POST', { groups: bad })).http, 400);
  }
  assert.deepEqual((await call('GET')).groups, saved.groups);
});
