// The shop's category tabs (pup club pins, pup club stickers, pin boards) are written into each shop page by hand, so
// these checks keep them alike: same three links in the same order, the right one marked as the page you're on, and
// /shop showing the same pup club page underneath as /pup-club.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../site/' + p, import.meta.url), 'utf8');
const TABS = ['/pup-club', '/pup-club-stickers', '/pin-boards'];
const PAGES = {
  'shop.html': '/pup-club',
  'pup-club.html': '/pup-club',
  'pup-club-stickers.html': '/pup-club-stickers',
  'pin-boards.html': '/pin-boards',
  'bay-area-pin-board.html': '/pin-boards'
};
const tabsOf = (html) => {
  const nav = html.match(/<nav class="shop-tabs-band"[\s\S]*?<\/nav>/);
  assert.ok(nav, 'no category tabs');
  return [...nav[0].matchAll(/<a class="shop-tab" href="([^"]+)"( aria-current="page")?>[\s\S]*?<span>([^<]+)<\/span><\/a>/g)]
    .map((m) => ({ href: m[1], current: !!m[2], name: m[3] }));
};

test('every shop page has the same three category tabs, with its own marked', () => {
  const names = tabsOf(read('pup-club.html')).map((t) => t.name);
  assert.deepEqual(names, ['pup club pins', 'pup club stickers', 'pin boards']);
  for (const [file, current] of Object.entries(PAGES)) {
    const tabs = tabsOf(read(file));
    assert.deepEqual(tabs.map((t) => t.href), TABS, file + ': links');
    assert.deepEqual(tabs.map((t) => t.name), names, file + ': names');
    assert.deepEqual(tabs.filter((t) => t.current).map((t) => t.href), [current], file + ': the page you are on');
  }
});

test('/shop shows the same pup club page as /pup-club underneath the tabs', () => {
  const part = (html) => html.slice(html.indexOf('<nav class="shop-tabs-band"'), html.indexOf('</section>', html.indexOf('data-media')));
  assert.equal(part(read('shop.html')), part(read('pup-club.html')));
});
