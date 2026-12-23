// Pup club stickers: 3-packs of one pup, and a mix & match pack where the buyer picks three pups.
// Stickers ship with the pins and count toward free ground shipping like pins (the owner's choice, 2026-12-16); the
// mix & match pack's three pups ride on the Square order line as a note, so the owner knows what to pack.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetShopCache } from '../server/shop.js';
import { _resetCatalogCache, shippingCharge } from '../server/catalog.js';
import { fakeWorld, env as baseEnv } from './helpers.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url)));
const str = (s) => ({ stringValue: s });
// the fake Square has a $12 item (V_AUS): the sticker packs point at it here, only to have a price to test with
function setup(links = { 'corgi-stickers': 'V_AUS', 'mix-stickers': 'V_AUS', aussie: 'V_AUS' }) {
  _resetCaches();
  _resetShopCache();
  _resetCatalogCache();
  const w = fakeWorld();
  w.g.docs['settings/shop'] = { open: { booleanValue: true } };
  w.g.docs['settings/square_sandbox'] = Object.fromEntries(Object.entries(links).map(([k, v]) => [k, str(v)]));
  globalThis.fetch = w.fetchFn;
  return { ...w, env: { ...baseEnv, ASSETS: { fetch: async () => Response.json(products) } } };
}
const HOME = { name: 'pup person', email: 'buyer@example.com', line1: '1 main st', line2: '', city: 'oakland', state: 'CA', zip: '94607' };
const checkout = (env, items, extra = {}) => worker.fetch(new Request('https://x.test/api/checkout', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ items, ship_to: HOME, heard_from: 'google', ...extra })
}), env);
const catalog = async (env) => (await worker.fetch(new Request('https://x.test/api/catalog'), env)).json();
const PICKS = { p1: 'aussie', p2: 'corgi', p3: 'golden' };

test('every pup club pin has a sticker pack, plus one mix & match pack, none with a code card', () => {
  const pups = products.items.filter((p) => p.kind === 'pin' && p.series === 'pup-club').map((p) => p.slug);
  const packs = products.items.filter((p) => p.kind === 'sticker');
  assert.deepEqual(packs.filter((p) => p.pup).map((p) => p.pup).sort(), pups.slice().sort());
  assert.deepEqual(packs.filter((p) => p.picks).map((p) => [p.slug, p.picks]), [['mix-stickers', 3]]);
  for (const p of packs) {
    assert.equal(p.series, 'pup-club-stickers', p.slug);
    assert.equal(p.code, undefined, p.slug + ': code cards go only with pins');
    assert.equal(p.name, p.name.toLowerCase(), p.slug + ': lowercase');
    // each pup's pack has its own line, cut down from its pin's story: one short sentence
    if (p.pup) assert.match(p.about || '', /^[^A-Z.!?]{20,65}\.$/, p.slug + ': one line');
  }
});

test('the mix & match pack offers three "pick a pup" choices of every pup club pin that is out, at no extra cost', async () => {
  const { env } = setup();
  const c = await catalog(env);
  const mix = c.items.find((p) => p.slug === 'mix-stickers');
  const groups = mix.sizes[0].addons;
  assert.deepEqual(groups.map((g) => [g.id, g.name]), [['p1', 'first pup'], ['p2', 'second pup'], ['p3', 'third pup']]);
  assert.equal(groups[0].choices.length, 16, 'seventeen pups, less the terrier until its stickers are switched on');
  assert.ok(groups[0].choices.find((x) => x.id === 'golden' && x.name === 'goldie'));
  assert.ok(groups.every((g) => g.choices.every((x) => x.price_cents === 0 && x.pick && !x.modifier_id)));
  assert.equal(c.items.find((p) => p.slug === 'corgi-stickers').sizes[0].addons, undefined);
  // the page needs to know which pup a pack is, and that the mix & match pack is filled by the buyer
  assert.equal(c.items.find((p) => p.slug === 'corgi-stickers').pup, 'corgi');
  assert.equal(mix.picks, 3);
});

test('the terrier starts out as coming soon without anyone touching /admin, and the available switch brings it in', async () => {
  const links = { terrier: 'V_AUS', 'terrier-stickers': 'V_AUS', 'mix-stickers': 'V_AUS' };
  const mine = (c, slug) => c.items.find((p) => p.slug === slug);
  const picks = { p1: 'terrier', p2: 'corgi', p3: 'golden' };
  // linked and in stock in Square, but never switched on: not for sale, and not a pick in the mix & match pack
  let { env, g } = setup(links);
  let c = await catalog(env);
  for (const slug of ['terrier', 'terrier-stickers']) {
    assert.equal(mine(c, slug).available, false, slug);
    assert.deepEqual(mine(c, slug).sizes, [], slug);
    assert.notEqual((await checkout(env, [{ key: slug, qty: 1 }])).status, 200, slug);
  }
  assert.ok(!mine(c, 'mix-stickers').sizes[0].addons[0].choices.some((x) => x.id === 'terrier'));
  assert.notEqual((await checkout(env, [{ key: 'mix-stickers', qty: 1, addons: picks }])).status, 200);
  assert.equal(mine(c, 'yorkie').available, true, 'other products start out available, as before');
  // the owner flips both switches
  ({ env, g } = setup(links));
  g.docs['settings/available_sandbox'] = { terrier: { booleanValue: true }, 'terrier-stickers': { booleanValue: true } };
  c = await catalog(env);
  assert.equal(mine(c, 'terrier').available, true);
  assert.equal(mine(c, 'mix-stickers').sizes[0].addons[0].choices.length, 17);
  assert.equal((await checkout(env, [{ key: 'terrier', qty: 1 }])).status, 200);
  assert.equal((await checkout(env, [{ key: 'mix-stickers', qty: 1, addons: picks }])).status, 200);
});

test('checkout needs all three pups for a mix & match pack, and writes them on the order line', async () => {
  const { env, sq } = setup();
  const short = await checkout(env, [{ key: 'mix-stickers', qty: 1, addons: { p1: 'aussie', p2: 'corgi' } }]);
  assert.equal(short.status, 400);
  assert.equal((await short.json()).reason, 'picks');
  assert.equal((await checkout(env, [{ key: 'mix-stickers', qty: 1, addons: { ...PICKS, p3: 'not-a-pup' } }])).status, 409);
  assert.equal((await checkout(env, [{ key: 'mix-stickers', qty: 2, addons: PICKS }])).status, 200);
  const line = sq.links.at(-1).order.line_items[0];
  assert.equal(line.note, 'picks: aussie, corgi, goldie');
  assert.equal(line.modifiers, undefined, 'no Square modifiers behind the picks');
  assert.equal(line.quantity, '2');
});

test('stickers count toward free ground shipping like pins, and a bag of only stickers has its own ground price', async () => {
  assert.deepEqual(shippingCharge({ cents: 600, free_over_cents: 3500 }, [{ kind: 'sticker', price_cents: 500, qty: 1 }]), { cents: 600, free: false });
  assert.deepEqual(shippingCharge({ cents: 600, free_over_cents: 3500 }, [{ kind: 'sticker', price_cents: 500, qty: 3 }, { kind: 'pin', price_cents: 1200, qty: 2 }]), { cents: 0, free: true });
  const ground = { cents: 499, sticker_cents: 100, free_over_cents: 3300 };
  const sticker = { kind: 'sticker', price_cents: 499, qty: 1 };
  const pin = { kind: 'pin', price_cents: 1199, qty: 1 };
  const board = { kind: 'board', price_cents: 7000, qty: 1 };
  // only stickers: $1. a pin, bought or on us, makes it the pins' price. a board ships on its own, so it changes nothing
  assert.deepEqual(shippingCharge(ground, [sticker]), { cents: 100, free: false });
  assert.deepEqual(shippingCharge(ground, [sticker, pin]), { cents: 499, free: false });
  assert.deepEqual(shippingCharge(ground, [sticker], true), { cents: 499, free: false });
  assert.deepEqual(shippingCharge(ground, [pin]), { cents: 499, free: false });
  assert.deepEqual(shippingCharge(ground, [sticker, board]), { cents: 100, free: false });
  assert.deepEqual(shippingCharge(ground, [{ ...sticker, qty: 8 }]), { cents: 0, free: true });
  // the line itself: $33.00 is free, a cent under isn't
  assert.equal(shippingCharge(ground, [{ ...pin, price_cents: 3300 }]).cents, 0);
  assert.equal(shippingCharge(ground, [{ ...pin, price_cents: 3299 }]).cents, 499);
  // priority has no sticker price, so it stays the same for everyone
  assert.deepEqual(shippingCharge({ cents: 1300 }, [sticker]), { cents: 1300, free: false });
  const { env, sq } = setup();
  assert.equal((await checkout(env, [{ key: 'corgi-stickers', qty: 1 }])).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges[0].amount_money.amount, 100);
  // and it's called what it is: stamped mail
  assert.equal(sq.links.at(-1).order.service_charges[0].name, 'stamped mail (2 to 5 days)');
  // $12 of pin and $12 of stickers: the pins' price
  assert.equal((await checkout(env, [{ key: 'aussie', qty: 1 }, { key: 'corgi-stickers', qty: 1 }])).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges[0].amount_money.amount, 499);
  assert.equal(sq.links.at(-1).order.service_charges[0].name, 'ground shipping (2 to 5 days)');
  // $12 of pin and $24 of stickers: $36, free ground
  assert.equal((await checkout(env, [{ key: 'aussie', qty: 1 }, { key: 'corgi-stickers', qty: 2 }])).status, 200);
  assert.equal(sq.links.at(-1).order.service_charges, undefined);
});
