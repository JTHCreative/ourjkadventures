// Tests for code cards: what a code looks like, the owner's print runs, registering a card (once, to one account),
// the wrong-guess limit, and the collection. Google is faked. Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { cleanCode, cleanPlace, rewardChanges, numberRanges, codePins, randomTail, LETTERS, TRIES_PER_HOUR, BATCH_MAX } from '../server/codes.js';
import { fakeWorld, sign, env as baseEnv } from './helpers.mjs';
import { inside, tidyTurn, landing } from '../site/assets/collection.js';
import { pathPins, dayWords, PATH_END, MARKS } from '../site/assets/path-map.js';

const OWNER = 'owner@example.com';
const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url), 'utf8'));

function setup() {
  _resetCaches();
  const w = fakeWorld();
  globalThis.fetch = w.fetchFn;
  const env = { ...baseEnv, ADMIN_EMAILS: OWNER, ASSETS: { fetch: async () => Response.json(products) } };
  const call = async (method, path, { token, body } = {}) => {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return worker.fetch(new Request('https://x.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  };
  const asOwner = async (method, path, body) => call(method, path, { token: await sign({ email: OWNER, sub: 'owner1' }), body });
  // a print run, and its codes
  const print = async (slug, count, size) => {
    const made = await (await asOwner('POST', '/api/admin/codes', { slug, count, size })).json();
    const run = await (await asOwner('GET', '/api/admin/codes/batch?id=' + made.made)).json();
    return { id: made.made, codes: run.codes.map((c) => c.code), list: made };
  };
  const register = async (code, claims = {}) => {
    const res = await call('POST', '/api/codes/register', { token: await sign(claims), body: { code } });
    return { http: res.status, ...(await res.json()) };
  };
  const str = (path, field) => { const v = w.g.docs[path] && w.g.docs[path][field]; return v ? (v.stringValue ?? Number(v.integerValue)) : undefined; };
  return { ...w, env, call, asOwner, print, register, str };
}

test('a code is three letters for the pin and five characters that are easy to read', () => {
  assert.equal(cleanCode('AUS7K2M9'), 'AUS7K2M9');
  assert.equal(cleanCode(' aus-7k2m9 '), 'AUS7K2M9');
  assert.equal(cleanCode('AUS 7K2 M9'), 'AUS7K2M9');
  for (const bad of ['AUS7K2M', 'AUS7K2M99', 'AUS7K2M0', 'AUS7K2MA', 'AUS7K2ML', '1US7K2M9', '', null, 42, 'x'.repeat(50)]) assert.equal(cleanCode(bad), null, String(bad));
  assert.equal(new Set(LETTERS).size, LETTERS.length);
  assert.doesNotMatch(LETTERS, /[AEIOU01L]/);
  for (let i = 0; i < 50; i++) assert.ok(cleanCode('AUS' + randomTail()));
});

test('every pin in products.json has its own three letters', () => {
  const pins = codePins(products);
  const allPins = products.items.filter((p) => p.kind === 'pin');
  assert.equal(pins.length, allPins.length, 'a pin is missing its "code" in products.json');
  assert.equal(new Set(pins.map((p) => p.prefix)).size, pins.length);
  assert.equal(pins.find((p) => p.slug === 'aussie').prefix, 'AUS');
  assert.equal(pins.find((p) => p.slug === 'golden').name, 'goldie');
});

test('only the owner makes print runs', async () => {
  const s = setup();
  assert.equal((await s.call('GET', '/api/admin/codes')).status, 401);
  assert.equal((await s.call('POST', '/api/admin/codes', { token: await sign({ email: 'pup@example.com' }), body: { slug: 'aussie', count: 5 } })).status, 403);
  assert.equal(Object.keys(s.g.docs).filter((k) => k.startsWith('codes/')).length, 0);
});

test('a print run makes that many fresh codes for one pin and size', async () => {
  const s = setup();
  const run = await s.print('aussie', 12, 'large');
  assert.equal(run.codes.length, 12);
  assert.equal(new Set(run.codes).size, 12);
  for (const c of run.codes) { assert.match(c, /^AUS/); assert.equal(cleanCode(c), c); assert.equal(s.str('codes/' + c, 'size'), 'large'); }
  assert.deepEqual(run.list.batches.map((b) => [b.slug, b.size, b.count, b.claimed]), [['aussie', 'large', 12, 0]]);
  assert.ok(run.list.pins.some((p) => p.slug === 'corgi' && p.prefix === 'COR'));

  const bad = async (body) => (await s.asOwner('POST', '/api/admin/codes', body)).status;
  assert.equal(await bad({ slug: 'bay-area-pin-board', count: 5 }), 400);
  assert.equal(await bad({ slug: 'corgi', count: 5, size: 'large' }), 400);
  assert.equal(await bad({ slug: 'corgi', count: 0 }), 400);
  assert.equal(await bad({ slug: 'corgi', count: BATCH_MAX + 1 }), 400);
  assert.equal(await bad({ slug: 'corgi', count: '5' }), 400);
  assert.equal((await s.asOwner('GET', '/api/admin/codes/batch?id=nope')).status, 400);
});

test('registering needs a signed-in account with a confirmed email', async () => {
  const s = setup();
  const { codes } = await s.print('corgi', 1);
  assert.equal((await s.call('POST', '/api/codes/register', { body: { code: codes[0] } })).status, 401);
  const r = await s.register(codes[0], { email_verified: false });
  assert.equal(r.http, 403);
  assert.equal(r.error, 'confirm');
  assert.equal((await s.register('nonsense')).http, 400);
  assert.equal(s.str('codes/' + codes[0], 'claimedBy'), undefined);
});

test('a card works once, for the first account to register it', async () => {
  const s = setup();
  const { id, codes } = await s.print('aussie', 2);
  const first = await s.register(codes[0].toLowerCase().replace(/^(...)/, '$1-'), { sub: 'juniper' });
  assert.deepEqual([first.status, first.pin, first.charges], ['registered', { slug: 'aussie', size: 'standard', name: 'aussie', plating: 'silver' }, 1]);
  assert.equal(s.str('codes/' + codes[0], 'claimedBy'), 'juniper');
  assert.equal(s.str('users/juniper', 'charges'), 1);
  assert.equal(s.str('users/juniper', 'lifetimeCharges'), 1);
  assert.equal(s.str('code_batches/' + id, 'claimed'), 1);

  // the same person again: nothing more is counted
  assert.equal((await s.register(codes[0], { sub: 'juniper' })).status, 'yours');
  assert.equal(s.str('users/juniper', 'charges'), 1);
  // someone else: too late, and nothing for them
  assert.equal((await s.register(codes[0], { sub: 'maple' })).status, 'taken');
  assert.equal(s.g.docs['users/maple'], undefined);
  // the lock holds even if the card itself somehow still looked free
  delete s.g.docs['codes/' + codes[0]].claimedBy;
  assert.equal((await s.register(codes[0], { sub: 'maple' })).status, 'taken');
  assert.equal((await s.register(codes[0], { sub: 'juniper' })).status, 'yours');
  assert.equal(s.str('users/juniper', 'charges'), 1);

  assert.equal((await s.register(codes[1], { sub: 'juniper' })).charges, 2);
  const mine = await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'juniper' }) })).json();
  assert.equal(mine.charges, 2);
  assert.deepEqual(mine.pins.map((p) => p.slug), ['aussie', 'aussie']);
  assert.equal((await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'maple' }) })).json()).pins.length, 0);
});

test('wrong guesses run out for the hour, right ones do not count against you', async () => {
  const s = setup();
  const { codes } = await s.print('pug', 2);
  assert.equal((await s.register(codes[0])).status, 'registered');
  for (let i = 0; i < TRIES_PER_HOUR; i++) assert.equal((await s.register('PUG22222')).status, 'unknown');
  assert.equal((await s.register('PUG22222')).status, 'limit');
  assert.equal((await s.register(codes[1])).status, 'limit');
  // another account isn't held up by it
  assert.equal((await s.register(codes[1], { sub: 'maple' })).status, 'registered');
});

test('the owner can look a card up, cancel a lost one and put it back', async () => {
  const s = setup();
  const { codes } = await s.print('shiba', 2);
  const card = async (body) => { const r = await s.asOwner('POST', '/api/admin/codes/card', body); return { http: r.status, ...(await r.json()) }; };
  assert.equal((await card({ code: codes[0] })).card.status, 'open');
  assert.equal((await card({ code: 'SHI22222' })).http, 404);
  assert.equal((await card({ code: codes[0], cancelled: true })).card.status, 'cancelled');
  assert.equal((await s.register(codes[0])).status, 'unknown');
  assert.equal((await card({ code: codes[0], cancelled: false })).card.status, 'open');

  s.g.docs['users/uid123'] = { email: { stringValue: 'pup@example.com' } };
  assert.equal((await s.register(codes[0])).status, 'registered');
  const found = (await card({ code: codes[0] })).card;
  assert.deepEqual([found.status, found.email, found.pin.slug], ['registered', 'pup@example.com', 'shiba']);
  // a registered card is in someone's collection: it can't be cancelled
  assert.equal((await card({ code: codes[0], cancelled: true })).http, 409);
});

test('deleting an account takes its pins with it, and the cards stay used', async () => {
  const s = setup();
  const { codes } = await s.print('husky', 1);
  await s.register(codes[0]);
  assert.ok(s.g.docs['users/uid123/collection/' + codes[0]]);
  assert.equal((await s.call('DELETE', '/api/account', { token: await sign({}) })).status, 200);
  assert.equal(s.g.docs['users/uid123/collection/' + codes[0]], undefined);
  assert.equal((await s.register(codes[0], { sub: 'maple' })).status, 'taken');
});

test('the register page keeps to itself: not indexed, no pixel, and the same letters as the server', () => {
  const read = (f) => fs.readFileSync(new URL('../site/' + f, import.meta.url), 'utf8');
  const page = read('register.html');
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /data-account-page="register"/);
  assert.match(read('assets/pixel.js'), /QUIET = [^\n]*\|register[|)]/);
  assert.ok(read('assets/account.js').includes("const CODE_LETTERS = '" + LETTERS + "';"));
  assert.ok(!read('sitemap.xml').includes('/register'));
});

test('the pin board: only your own pins can be placed, and only in sensible spots', async () => {
  const s = setup();
  const { codes } = await s.print('corgi', 3);
  await s.register(codes[0], { sub: 'juniper' });
  await s.register(codes[1], { sub: 'juniper' });
  await s.register(codes[2], { sub: 'maple' });
  const mine = async (sub) => (await (await s.call('GET', '/api/collection', { token: await sign({ sub }) })).json()).pins;
  const save = async (sub, pins) => (await s.call('POST', '/api/collection/board', { token: await sign({ sub }), body: { pins } })).status;

  // a new pin waits in the tray
  assert.deepEqual((await mine('juniper')).map((p) => [p.on, p.x, p.y, p.r]), [[false, 0.5, 0.5, 0], [false, 0.5, 0.5, 0]]);
  assert.equal(await save('juniper', [{ id: codes[0], x: 0.251234, y: 0.75, r: -30.04, z: 2 }]), 200);
  const placed = (await mine('juniper')).find((p) => p.id === codes[0]);
  assert.deepEqual([placed.on, placed.x, placed.y, placed.r, placed.z, placed.slug], [true, 0.2512, 0.75, -30, 2, 'corgi']);
  // back to the tray: it stays in the collection
  assert.equal(await save('juniper', [{ id: codes[0], off: true }]), 200);
  assert.equal((await mine('juniper')).find((p) => p.id === codes[0]).on, false);
  assert.equal((await mine('juniper')).length, 2);

  // someone else's pin, or one nobody has: nothing is saved, not even the good half of the list
  assert.equal(await save('juniper', [{ id: codes[1], x: 0.1, y: 0.1, r: 0, z: 1 }, { id: codes[2], x: 0.5, y: 0.5, r: 0, z: 1 }]), 404);
  assert.equal((await mine('juniper')).find((p) => p.id === codes[1]).on, false);
  assert.equal(s.g.docs['users/juniper/collection/' + codes[2]], undefined);
  assert.equal((await mine('maple'))[0].on, false);

  for (const bad of [[], 'x', [{ id: codes[1], x: 1.2, y: 0.5, r: 0, z: 1 }], [{ id: codes[1], x: 0.5, y: 0.5, r: 400, z: 1 }], [{ id: codes[1], x: '0.5', y: 0.5, r: 0, z: 1 }],
    [{ id: 'nope', x: 0.5, y: 0.5, r: 0, z: 1 }], [{ id: codes[1], off: true }, { id: codes[1], off: true }]]) {
    assert.equal(await save('juniper', bad), 400, JSON.stringify(bad));
  }
  assert.equal((await s.call('POST', '/api/collection/board', { body: { pins: [] } })).status, 401);
  assert.equal(cleanPlace({ id: codes[1].toLowerCase(), off: true }), null);
  // charges are never touched by the board
  assert.equal(s.str('users/juniper', 'charges'), 2);
});

test('my collection keeps to itself too, and the board keeps pins where they can be reached', () => {
  const read = (f) => fs.readFileSync(new URL('../site/' + f, import.meta.url), 'utf8');
  const page = read('collection.html');
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /data-account-page="collection"/);
  assert.match(read('assets/pixel.js'), /QUIET = [^\n]*\|collection[|)]/);
  assert.ok(!read('sitemap.xml').includes('/collection'));
  // no money-off words on the path: rewards add something, they never take off a price
  assert.doesNotMatch(page, /% off|discount|sale|coupon|promo/i);

  assert.equal(inside(-3), 0.05);
  assert.equal(inside(7), 0.95);
  assert.equal(inside(0.123456), 0.1235);
  assert.equal(tidyTurn(2), 0);
  assert.equal(tidyTurn(190), -170);
  assert.equal(tidyTurn(-375), -15);
  assert.equal(tidyTurn(90.04), 90);
  for (let n = 0; n < 40; n++) {
    const spot = landing(n);
    assert.equal(cleanPlace({ id: 'AUS22222', x: inside(spot.x), y: inside(spot.y), r: tidyTurn(n * 37), z: n }).data.on, true);
  }
});

test('rewards are worked out from the count, each one once', () => {
  assert.equal(rewardChanges({ charges: 2 }), null);
  assert.deepEqual(rewardChanges({ charges: 3 }), { earlyAccess: true });
  assert.deepEqual(rewardChanges({ charges: 6, earlyAccess: true }), { gift6Awarded: true, pendingGift6: true });
  assert.deepEqual(rewardChanges({ charges: 10, earlyAccess: true, gift6Awarded: true, pendingGift6: false }), { freePinAvailable: true });
  // a sent extra stays sent, and isn't owed again
  assert.equal(rewardChanges({ charges: 7, earlyAccess: true, gift6Awarded: true, pendingGift6: false, freePinAvailable: false }), null);
  // the pin on us was used: it isn't offered again, and the count stays at ten
  assert.equal(rewardChanges({ charges: 10, earlyAccess: true, gift6Awarded: true, freePinAvailable: false, freePinUsed: true }), null);
  assert.deepEqual(rewardChanges({ charges: 10, earlyAccess: true, gift6Awarded: true, freePinAvailable: true, freePinUsed: true }), { freePinAvailable: false });
});

test('registering pins walks the path, and the owner can see who is where', async () => {
  const s = setup();
  const { codes } = await s.print('beagle', 10);
  s.g.docs['users/juniper'] = { email: { stringValue: 'juniper@example.com' }, firstName: { stringValue: 'Juniper' } };
  const got = [];
  for (const c of codes) got.push((await s.register(c, { sub: 'juniper' })).reached || '');
  assert.deepEqual(got, ['', '', 'early', '', '', 'gift', '', '', '', 'pin']);
  const flag = (f) => s.g.docs['users/juniper'][f] && s.g.docs['users/juniper'][f].booleanValue;
  assert.deepEqual([flag('earlyAccess'), flag('gift6Awarded'), flag('pendingGift6'), flag('freePinAvailable')], [true, true, true, true]);
  const mine = await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'juniper' }) })).json();
  assert.deepEqual(mine.rewards, { early: true, gift: 'coming', pin: 'ready' });

  // the path stops at ten: an eleventh pin joins the collection, and the count stays where it is
  const more = await s.print('beagle', 1);
  const eleventh = await s.register(more.codes[0], { sub: 'juniper' });
  assert.deepEqual([eleventh.status, eleventh.charges, eleventh.counted, eleventh.full], ['registered', 10, false, true]);
  assert.equal(s.str('users/juniper', 'lifetimeCharges'), 11);
  assert.equal((await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'juniper' }) })).json()).pins.length, 11);

  const list = await (await s.asOwner('GET', '/api/admin/collectors')).json();
  for (const k of ['early', 'gift', 'pin']) assert.deepEqual(list[k], [{ email: 'juniper@example.com', name: 'Juniper', pins: 11 }]);
  assert.equal((await s.call('GET', '/api/admin/collectors', { token: await sign({ sub: 'juniper' }) })).status, 403);
});

test('a card for a pin on us joins the collection without adding a step', async () => {
  const s = setup();
  const made = await (await s.asOwner('POST', '/api/admin/codes', { slug: 'corgi', count: 1, free: true })).json();
  assert.equal(made.batches[0].free, true);
  const run = await (await s.asOwner('GET', '/api/admin/codes/batch?id=' + made.made)).json();
  const r = await s.register(run.codes[0].code, { sub: 'juniper' });
  assert.deepEqual([r.status, r.charges, r.counted], ['registered', 0, false]);
  assert.ok(s.g.docs['users/juniper/collection/' + run.codes[0].code]);
  assert.equal(s.str('users/juniper', 'charges'), undefined);
  // the collection says so, and the path map leaves it off
  const mine = await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'juniper' }) })).json();
  assert.equal(mine.pins[0].free, true);
  assert.deepEqual(pathPins(mine.pins, mine.charges), []);
  assert.equal((await s.asOwner('POST', '/api/admin/codes', { slug: 'corgi', count: 1, free: 'yes' })).status, 400);
});

test('the path map puts the counted pins on its stops, oldest first, up to ten', () => {
  const pin = (slug, at, extra) => ({ slug, name: slug, at, ...extra });
  const pins = [pin('pug', '2026-10-30T10:00:00Z'), pin('aussie', '2026-08-14T10:00:00Z'), pin('corgi', '2026-09-02T10:00:00Z', { free: true }), pin('shiba', '2026-10-05T10:00:00Z')];
  assert.deepEqual(pathPins(pins, 3).map((p) => p.slug), ['aussie', 'shiba', 'pug']);
  // the count is what the server says: a pin past it isn't on the map
  assert.deepEqual(pathPins(pins, 2).map((p) => p.slug), ['aussie', 'shiba']);
  assert.deepEqual(pathPins(pins, 0), []);
  const many = Array.from({ length: 12 }, (_, i) => pin('beagle', '2026-01-' + String(i + 10) + 'T10:00:00Z'));
  assert.equal(pathPins(many, 12).length, PATH_END);
  assert.deepEqual(MARKS, [3, 6, 10]);
  assert.equal(dayWords(''), '');
  assert.match(dayWords('2026-09-20T18:00:00Z'), /^september (20|21), 2026$/);
  // no reward is named on the page while the owner decides what the milestones bring
  const page = fs.readFileSync(new URL('../site/collection.html', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /first look|something extra|pin on us/);
  assert.equal((page.match(/something special/g) || []).length, 3);
});

test('large pins are numbered out of 50: each card carries its number, and no two working cards share one', async () => {
  const s = setup();
  assert.equal(numberRanges([1, 2, 3, 7, 9, 10]), '1-3, 7, 9-10');
  const batch = async (id) => (await (await s.asOwner('GET', '/api/admin/codes/batch?id=' + id)).json());
  const first = await (await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 3 })).json();
  assert.equal(first.batches[0].numbers, '1-3');
  assert.equal(first.numbersLeft['aussie:large'], 47);
  assert.equal(first.numbersLeft['pomeranian:large'], 50);
  const run = await batch(first.made);
  assert.equal(run.batch.of, 50);
  assert.deepEqual(run.codes.map((c) => c.number), [1, 2, 3]);

  // registering shows the number, and it stays with the pin in the collection
  const r = await s.register(run.codes[1].code, { sub: 'juniper' });
  assert.deepEqual(r.pin, { slug: 'aussie', size: 'large', name: 'aussie', plating: 'silver', number: 2, of: 50 });
  const mine = await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'juniper' }) })).json();
  assert.deepEqual([mine.pins[0].number, mine.pins[0].of], [2, 50]);

  // a lost card is cancelled: its number goes to the next card made, and the old card can't come back over it
  const card = async (body) => { const x = await s.asOwner('POST', '/api/admin/codes/card', body); return { http: x.status, ...(await x.json()) }; };
  assert.equal((await card({ code: run.codes[0].code })).card.pin.number, 1);
  assert.equal((await card({ code: run.codes[0].code, cancelled: true })).card.status, 'cancelled');
  const second = await (await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 2 })).json();
  assert.equal(second.batches[0].numbers, '1, 4');
  assert.equal((await card({ code: run.codes[0].code, cancelled: false })).http, 409);
  assert.equal((await card({ code: run.codes[0].code })).card.status, 'cancelled');
  // a cancelled card whose number is still free can be put back
  const two = (await batch(second.made)).codes;
  await card({ code: two[1].code, cancelled: true });
  assert.equal((await card({ code: two[1].code, cancelled: false })).card.status, 'open');

  // only 50 numbers: asking for more than are left is refused, and nothing is made
  const tooMany = await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 47 });
  assert.equal(tooMany.status, 409);
  assert.deepEqual(await tooMany.json(), { error: 'numbers', left: 46, of: 50 });
  assert.equal((await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 46 })).status, 200);
  assert.equal((await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 1 })).status, 409);

  // standard pins aren't numbered
  const std = await s.print('aussie', 2);
  assert.equal(std.list.batches[0].numbers, undefined);
  assert.equal((await s.register(std.codes[0], { sub: 'juniper' })).pin.number, undefined);
});

test('removing a batch: unregistered cards stop working, registered ones stay, and numbers are freed', async () => {
  const s = setup();
  const gone = async (id, token) => { const r = token ? await s.call('DELETE', '/api/admin/codes', { token, body: { id } }) : await s.asOwner('DELETE', '/api/admin/codes', { id }); return { http: r.status, ...(await r.json()) }; };
  // nobody has registered any: the whole batch goes
  const plain = await s.print('corgi', 3);
  assert.equal((await gone(plain.id, await sign({ email: 'pup@example.com' }))).http, 403);
  const out = await gone(plain.id);
  assert.deepEqual([out.http, out.removed, out.kept, out.batches.length], [200, 3, 0, 0]);
  assert.equal(Object.keys(s.g.docs).filter((k) => k.startsWith('codes/') || k.startsWith('code_batches/')).length, 0);
  assert.equal((await s.register(plain.codes[0])).status, 'unknown');
  assert.equal((await gone(plain.id)).http, 404);
  assert.equal((await gone('nope')).http, 400);

  // a numbered batch with one registered and one cancelled card
  const made = await (await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 4 })).json();
  const codes = (await (await s.asOwner('GET', '/api/admin/codes/batch?id=' + made.made)).json()).codes;
  await s.register(codes[0].code, { sub: 'juniper' });
  await s.asOwner('POST', '/api/admin/codes/card', { code: codes[1].code, cancelled: true });
  // the cancelled card's number went to a card in another batch, which must keep it
  const other = await (await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 1 })).json();
  assert.equal(other.batches[0].numbers, '2');
  const trimmed = await gone(made.made);
  assert.deepEqual([trimmed.removed, trimmed.kept], [3, 1]);
  const left = trimmed.batches.find((b) => b.id === made.made);
  assert.deepEqual([left.count, left.claimed, left.numbers], [1, 1, '1']);
  // the registered pin is untouched, and its number stays taken; 3 and 4 are free again, 2 belongs to the other card
  assert.ok(s.g.docs['users/juniper/collection/' + codes[0].code]);
  assert.equal(s.str('users/juniper', 'charges'), 1);
  assert.equal((await s.register(codes[0].code, { sub: 'juniper' })).status, 'yours');
  assert.equal(trimmed.numbersLeft['aussie:large'], 48);
  assert.ok(s.g.docs['code_numbers/aussie_large_1'] && s.g.docs['code_numbers/aussie_large_2']);
  assert.equal(s.g.docs['code_numbers/aussie_large_3'], undefined);
  const next = await (await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 2 })).json();
  assert.equal(next.batches[0].numbers, '3-4');
});

test('the owner\'s table: every card in a batch, who registered it, and a quick tally to check for changes', async () => {
  const s = setup();
  const { id, codes } = await s.print('pug', 3);
  s.g.docs['users/juniper'] = { email: { stringValue: 'juniper@example.com' } };
  const table = async (extra = '') => (await (await s.asOwner('GET', '/api/admin/codes/batch?id=' + id + extra)).json());
  assert.deepEqual((await table('&count=1')).batch, { id, count: 3, claimed: 0, waiting: 0 });
  assert.equal((await table('&count=1')).codes, undefined);
  await s.register(codes[1], { sub: 'juniper' });
  assert.deepEqual((await table('&count=1')).batch, { id, count: 3, claimed: 1, waiting: 0 });
  const full = await table();
  assert.equal(full.batch.claimed, 1);
  const row = full.codes.find((c) => c.code === codes[1]);
  assert.deepEqual([row.status, row.email, /^\d{4}-/.test(row.at)], ['registered', 'juniper@example.com', true]);
  assert.deepEqual(full.codes.filter((c) => c.code !== codes[1]).map((c) => [c.status, c.email]), [['open', undefined], ['open', undefined]]);
  // only the owner sees any of it
  assert.equal((await s.call('GET', '/api/admin/codes/batch?id=' + id + '&count=1', { token: await sign({ sub: 'juniper' }) })).status, 403);
});

test('un-registering a card: the pin leaves the collection, the count is redone, and the card can be used again', async () => {
  const s = setup();
  const { id, codes } = await s.print('corgi', 4);
  s.g.docs['users/juniper'] = { email: { stringValue: 'juniper@example.com' } };
  for (const c of codes.slice(0, 3)) await s.register(c, { sub: 'juniper' });
  assert.equal(s.g.docs['users/juniper'].earlyAccess.booleanValue, true);
  const undo = async (code, token) => { const r = token ? await s.call('POST', '/api/admin/codes/card', { token, body: { code, unregister: true } }) : await s.asOwner('POST', '/api/admin/codes/card', { code, unregister: true }); return { http: r.status, ...(await r.json()) }; };
  // only the owner, and only a registered card
  assert.equal((await undo(codes[0], await sign({ sub: 'juniper' }))).http, 403);
  assert.equal((await undo(codes[3])).http, 409);
  assert.equal((await undo('COR22222')).http, 404);

  const out = await undo(codes[0]);
  assert.deepEqual([out.http, out.card.status, out.card.email], [200, 'open', '']);
  assert.equal(s.g.docs['users/juniper/collection/' + codes[0]], undefined);
  assert.equal(s.g.docs['code_claims/' + codes[0]], undefined);
  assert.equal(s.str('users/juniper', 'charges'), 2);
  assert.equal(s.str('users/juniper', 'lifetimeCharges'), 2);
  assert.equal(s.str('code_batches/' + id, 'claimed'), 2);
  // a first look already given stays given
  assert.equal(s.g.docs['users/juniper'].earlyAccess.booleanValue, true);
  const mine = await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'juniper' }) })).json();
  assert.deepEqual([mine.pins.length, mine.charges], [2, 2]);
  // twice is refused, and the card works again for someone else
  assert.equal((await undo(codes[0])).http, 409);
  const again = await s.register(codes[0], { sub: 'maple' });
  assert.deepEqual([again.status, again.charges], ['registered', 1]);
  assert.equal((await s.register(codes[0], { sub: 'juniper' })).status, 'taken');
});

test('un-registering at ten: the count comes down, and a pin on us that was waiting stops waiting', async () => {
  const s = setup();
  const { codes } = await s.print('beagle', 11);
  for (const c of codes) await s.register(c, { sub: 'juniper' });
  assert.deepEqual([s.str('users/juniper', 'charges'), s.str('users/juniper', 'lifetimeCharges')], [10, 11]);
  const undo = async (code) => (await s.asOwner('POST', '/api/admin/codes/card', { code, unregister: true })).status;
  // eleven pins, one comes off: still ten on the path
  assert.equal(await undo(codes[10]), 200);
  assert.deepEqual([s.str('users/juniper', 'charges'), s.str('users/juniper', 'lifetimeCharges')], [10, 10]);
  assert.equal(s.g.docs['users/juniper'].freePinAvailable.booleanValue, true);
  assert.equal(await undo(codes[9]), 200);
  assert.equal(s.str('users/juniper', 'charges'), 9);
  assert.equal(s.g.docs['users/juniper'].freePinAvailable.booleanValue, false);
  // an account that was deleted since: the card is simply freed
  await s.register(codes[9], { sub: 'ghost' });
  delete s.g.docs['users/ghost'];
  assert.equal(await undo(codes[9]), 200);
  assert.equal((await s.register(codes[9], { sub: 'maple' })).status, 'registered');
});

test('shipped: the owner\'s note that a card is out with a buyer and waiting to be registered', async () => {
  const s = setup();
  const { id, codes } = await s.print('corgi', 4);
  const card = async (body, token) => { const r = token ? await s.call('POST', '/api/admin/codes/card', { token, body }) : await s.asOwner('POST', '/api/admin/codes/card', body); return { http: r.status, ...(await r.json()) }; };
  const tally = async () => (await (await s.asOwner('GET', '/api/admin/codes/batch?id=' + id + '&count=1')).json()).batch;
  assert.equal((await card({ code: codes[0] })).card.shipped, false);
  assert.equal((await card({ code: codes[0], shipped: true }, await sign({ sub: 'juniper' }))).http, 403);
  assert.equal((await card({ code: codes[0], shipped: 'yes' })).http, 400);

  const out = await card({ code: codes[0], shipped: true });
  assert.deepEqual([out.card.status, out.card.shipped], ['open', true]);
  await card({ code: codes[0], shipped: true });   // ticking twice counts once
  await card({ code: codes[1], shipped: true });
  assert.deepEqual(await tally(), { id, count: 4, claimed: 0, waiting: 2 });
  assert.equal((await card({ code: codes[1], shipped: false })).card.shipped, false);
  assert.equal((await tally()).waiting, 1);

  // the buyer registers it: it's no longer waiting. un-registered, it's out and waiting again
  assert.equal((await s.register(codes[0], { sub: 'juniper' })).status, 'registered');
  assert.deepEqual(await tally(), { id, count: 4, claimed: 1, waiting: 0 });
  assert.equal((await card({ code: codes[0], shipped: false })).http, 409);
  await s.asOwner('POST', '/api/admin/codes/card', { code: codes[0], unregister: true });
  assert.deepEqual(await tally(), { id, count: 4, claimed: 0, waiting: 1 });
  assert.equal((await card({ code: codes[0] })).card.shipped, true);

  // cancelling a shipped card takes it off the waiting tally, and a cancelled card can't be ticked
  await card({ code: codes[0], cancelled: true });
  assert.equal((await tally()).waiting, 0);
  assert.equal((await card({ code: codes[0], shipped: true })).http, 409);
  // the table says which are shipped, and removing the batch says how many shipped cards went with it
  await card({ code: codes[2], shipped: true });
  const table = await (await s.asOwner('GET', '/api/admin/codes/batch?id=' + id)).json();
  assert.deepEqual(table.codes.filter((c) => c.shipped).map((c) => c.code), [codes[2]]);
  assert.equal(table.batch.waiting, 1);
  const gone = await (await s.asOwner('DELETE', '/api/admin/codes', { id })).json();
  assert.deepEqual([gone.removed, gone.kept, gone.shipped], [4, 0, 1]);
});

test('the owner can give a card a code of their choosing', async () => {
  const s = setup();
  const made = await (await s.asOwner('POST', '/api/admin/codes', { slug: 'aussie', size: 'large', count: 9 })).json();
  const run = async () => (await (await s.asOwner('GET', '/api/admin/codes/batch?id=' + made.made)).json()).codes;
  const nine = (await run()).find((c) => c.number === 9);
  const card = async (body, token) => { const r = token ? await s.call('POST', '/api/admin/codes/card', { token, body }) : await s.asOwner('POST', '/api/admin/codes/card', body); return { http: r.status, ...(await r.json()) }; };
  await card({ code: nine.code, shipped: true });

  assert.equal((await card({ code: nine.code, new_code: 'AUS9RRRB' }, await sign({ sub: 'juniper' }))).http, 403);
  // it has to look like a code, and start with the pin's own letters
  assert.equal((await card({ code: nine.code, new_code: 'AUS9RRR' })).http, 400);
  assert.equal((await card({ code: nine.code, new_code: 'AUS9RRRA' })).http, 400);
  const wrongPin = await card({ code: nine.code, new_code: 'COR9RRRB' });
  assert.deepEqual([wrongPin.http, wrongPin.error, wrongPin.prefix], [400, 'prefix', 'AUS']);
  // not a code that's already a card
  const other = (await run()).find((c) => c.number === 1);
  assert.deepEqual([(await card({ code: nine.code, new_code: other.code })).http, (await card({ code: nine.code, new_code: other.code })).error], [409, 'taken']);

  const out = await card({ code: nine.code, new_code: 'aus-9rrrb' });
  assert.deepEqual([out.http, out.card.code, out.card.status, out.card.shipped, out.card.pin.number, out.card.pin.of, out.card.pin.size], [200, 'AUS9RRRB', 'open', true, 9, 50, 'large']);
  // the old code is gone, the new one is in the same batch with the same number, and the number still has one card
  assert.equal(s.g.docs['codes/' + nine.code], undefined);
  assert.equal((await card({ code: nine.code })).http, 404);
  assert.deepEqual((await run()).filter((c) => c.number === 9).map((c) => c.code), ['AUS9RRRB']);
  assert.equal((await run()).length, 9);
  assert.equal(s.str('code_numbers/aussie_large_9', 'code'), 'AUS9RRRB');
  assert.equal((await s.register(nine.code, { sub: 'juniper' })).status, 'unknown');
  const r = await s.register('AUS9RRRB', { sub: 'juniper' });
  assert.deepEqual([r.status, r.pin.number], ['registered', 9]);
  // a registered card keeps its code
  assert.equal((await card({ code: 'AUS9RRRB', new_code: 'AUS9RRRC' })).http, 409);
  // the same code again is fine and changes nothing
  assert.equal((await card({ code: other.code, new_code: other.code })).http, 200);
});

test('each pin knows its plating, for its shine in my collection: silver unless products.json says gold', async () => {
  const pins = codePins(products);
  assert.equal(pins.find((p) => p.slug === 'pomeranian').plating, 'gold');
  assert.equal(pins.find((p) => p.slug === 'aussie').plating, 'silver');
  for (const p of pins) assert.ok(['gold', 'silver'].includes(p.plating), p.slug);
  assert.equal(codePins({ items: [{ slug: 'x', kind: 'pin', code: 'XXX', name: 'x', plating: 'copper' }] })[0].plating, 'silver');
  const s = setup();
  const { codes } = await s.print('pomeranian', 1);
  assert.equal((await s.register(codes[0], { sub: 'juniper' })).pin.plating, 'gold');
  const mine = await (await s.call('GET', '/api/collection', { token: await sign({ sub: 'juniper' }) })).json();
  assert.equal(mine.pins[0].plating, 'gold');
});

test('the plating in products.json matches each pin\'s 3D model', () => {
  // a model's metal parts are named gold_... or silver_... (the JSON part of a .glb comes first in the file)
  const dir = new URL('../site/assets/3d/', import.meta.url);
  const models = fs.readdirSync(dir).filter((f) => f.endsWith('.glb'));
  assert.ok(models.length >= 13);
  for (const f of models) {
    const b = fs.readFileSync(new URL(f, dir));
    const names = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8')).materials.map((m) => m.name || '');
    const metal = names.some((n) => n.startsWith('gold_')) ? 'gold' : names.some((n) => n.startsWith('silver_')) ? 'silver' : null;
    assert.ok(metal, f + ' has no gold or silver parts');
    const pin = products.items.find((p) => p.slug === f.replace('.glb', ''));
    assert.equal(pin && pin.plating, metal, f);
  }
});
