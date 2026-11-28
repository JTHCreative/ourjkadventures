// Tests for the admin page's menu groups (site/assets/admin-menu.js): the 20 icons, and that whatever was saved in
// the browser is made safe before it's used. Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ICONS, cleanGroups, cleanName, MAX_GROUPS, MAX_NAME } from '../site/assets/admin-menu.js';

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
  assert.match(read('admin.js'), /import \{ mountGroups \} from '\.\/admin-menu\.js';/);
  assert.match(read('admin-menu.js'), /Lucide[^]*ISC License/);
});
