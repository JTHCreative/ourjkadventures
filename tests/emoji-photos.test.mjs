// Tests for photos for a board's emojis: uploading them on the board's page, clipping them to the order at checkout,
// clearing ones no order took, and the owner seeing and deleting them on /admin.
// Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { _resetShopCache } from '../server/shop.js';
import { _resetCatalogCache } from '../server/catalog.js';
import { emojiPhotoMetadata, emojiPhotoIds, UPLOADS_PER_DAY } from '../server/emoji-photos.js';
import { fakeWorld, sign, env as baseEnv } from './helpers.mjs';

const products = JSON.parse(fs.readFileSync(new URL('../site/products.json', import.meta.url)));
const str = (s) => ({ stringValue: s });
const BOARD = 'bay-area-pin-board';
const OWNER = 'owner@example.com';

function fakeBucket() {
  const store = new Map();
  return {
    store,
    async put(k, v) { store.set(k, new Uint8Array(v)); },
    async get(k) { return store.has(k) ? { body: store.get(k) } : null; },
    async delete(keys) { for (const k of [].concat(keys)) store.delete(k); }
  };
}
// the smallest JPEG-shaped file, with a camera block holding a "location" that must not be kept
const seg = (marker, body) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
function jpeg() {
  return Buffer.from([
    0xff, 0xd8,
    ...seg(0xe0, [...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...seg(0xe1, [...Buffer.from('Exif\0\0GPS 37.77N 122.41W')]),
    ...seg(0xc0, [8, 0, 200, 0, 160, 1, 1, 0x11, 0]),
    ...seg(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0x56,
    0xff, 0xd9
  ]).toString('base64');
}

function setup({ open = true } = {}) {
  _resetCaches();
  _resetShopCache();
  _resetCatalogCache();
  const w = fakeWorld();
  w.g.docs['settings/shop'] = { open: { booleanValue: open } };
  w.g.docs['settings/square_sandbox'] = { aussie: str('V_AUS'), [BOARD]: str('V_BOARD') };
  // the owner's page reads and changes one Square order; the shared fake Square doesn't know orders by id
  const squareOrders = {};
  const puts = [];
  const fetchFn = async (url, opts = {}) => {
    const m = /\/v2\/orders\/([A-Za-z0-9_]+)$/.exec(url);
    if (m && m[1] !== 'calculate' && m[1] !== 'search' && m[1] !== 'batch-retrieve') {
      if ((opts.method || 'GET') === 'GET') return squareOrders[m[1]] ? Response.json({ order: squareOrders[m[1]] }) : Response.json({}, { status: 404 });
      if (opts.method === 'PUT') { puts.push({ id: m[1], body: JSON.parse(opts.body) }); return Response.json({ order: squareOrders[m[1]] }); }
    }
    return w.fetchFn(url, opts);
  };
  globalThis.fetch = fetchFn;
  const bucket = fakeBucket();
  const env = { ...baseEnv, ADMIN_EMAILS: OWNER, REVIEW_PHOTOS: bucket, ASSETS: { fetch: async () => Response.json(products) } };
  return { ...w, env, bucket, squareOrders, puts };
}
const upload = (env, body, headers = {}) => worker.fetch(new Request('https://x.test/api/emoji-photos', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...headers }, body: JSON.stringify(body)
}), env);
const HOME = { name: 'pup person', email: 'buyer@example.com', line1: '1 main st', line2: '', city: 'oakland', state: 'CA', zip: '94607' };
const post = (env, path, body) => worker.fetch(new Request('https://x.test' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), env);
const emojiBoard = (photos, extra = {}) => ({ key: BOARD, qty: 1, addons: { frame: 'brown', custom: 'emojis' }, names: 'the hui family', photos, ...extra });
const admin = async (env, method, path, body, email = OWNER) => worker.fetch(new Request('https://x.test' + path, {
  method, headers: { Authorization: 'Bearer ' + await sign({ email }), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined
}), env);

test('a photo goes up, cleaned of its camera notes, kept private and waiting for an order', async () => {
  const { env, bucket, g } = setup();
  const r = await upload(env, { jpeg: jpeg() });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.match(j.id, /^[a-f0-9]{32}$/);
  assert.deepEqual([j.w, j.h], [160, 200]);
  const saved = bucket.store.get('emoji/' + j.id + '.jpg');
  assert.ok(saved, 'kept under emoji/');
  assert.ok(!Buffer.from(saved).includes('GPS'), 'where it was taken is left out');
  const doc = g.docs['emoji_photos_sandbox/' + j.id];
  assert.equal(doc.attached.booleanValue, false);
});

test('uploads are refused while the shop is closed, from another site, for a non-photo, and past the daily limit', async () => {
  let { env } = setup({ open: false });
  assert.equal((await upload(env, { jpeg: jpeg() })).status, 403);
  ({ env } = setup());
  assert.equal((await upload(env, { jpeg: jpeg() }, { Origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await upload(env, { jpeg: Buffer.from('not a photo').toString('base64') })).status, 400);
  for (let i = 0; i < UPLOADS_PER_DAY; i++) assert.equal((await upload(env, { jpeg: jpeg() })).status, 200);
  const r = await upload(env, { jpeg: jpeg() });
  assert.equal(r.status, 429);
  assert.equal((await r.json()).error, 'limit');
  // another connection still can
  assert.equal((await upload(env, { jpeg: jpeg() }, { 'CF-Connecting-IP': '198.51.100.4' })).status, 200);
});

test('checkout clips the photos to the order, and the same photos cannot go on a second one', async () => {
  const { env, g, sq } = setup();
  const a = (await (await upload(env, { jpeg: jpeg() })).json()).id;
  const b = (await (await upload(env, { jpeg: jpeg() })).json()).id;
  const q = await post(env, '/api/checkout/quote', { items: [emojiBoard([a, b])] });
  assert.equal(q.status, 200);
  const r = await post(env, '/api/checkout', { items: [emojiBoard([a, b])], ship_to: HOME, heard_from: 'google' });
  assert.equal(r.status, 200);
  const made = sq.links.at(-1);
  assert.equal(made.order.metadata.emoji_photos, a + ',' + b);
  assert.match(made.order.line_items[0].note, /names: "the hui family" \/ 2 photos for the emojis, sent with the order/);
  assert.match(made.payment_note, /names and emojis: 2 photos with the order, on \/admin/);
  assert.doesNotMatch(made.payment_note, /email the buyer/);
  for (const id of [a, b]) {
    assert.equal(g.docs['emoji_photos_sandbox/' + id].attached.booleanValue, true);
    assert.equal(g.docs['emoji_photos_sandbox/' + id].order.stringValue, 'ORDER_1');
  }
  const again = await post(env, '/api/checkout/quote', { items: [emojiBoard([a])] });
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), { error: 'addons', key: BOARD, reason: 'photos' });
});

test('photos are optional, only go with names and emojis, and must be ours', async () => {
  const { env, sq } = setup();
  // none: the buyer hears from us by email, as before
  assert.equal((await post(env, '/api/checkout', { items: [emojiBoard([])], ship_to: HOME, heard_from: 'google' })).status, 200);
  assert.match(sq.links.at(-1).payment_note, /email the buyer for a photo of up to 3/);
  assert.equal(sq.links.at(-1).order.metadata.emoji_photos, undefined);
  const id = (await (await upload(env, { jpeg: jpeg() })).json()).id;
  // not with a names-only board
  let r = await post(env, '/api/checkout/quote', { items: [{ key: BOARD, qty: 1, addons: { custom: 'names' }, names: 'jo', photos: [id] }] });
  assert.equal(r.status, 400);
  // a number we never handed out, the same one twice, or more than three
  for (const photos of [['a'.repeat(32)], [id, id], [id, 'b'.repeat(32), 'c'.repeat(32), 'd'.repeat(32)], 'nope']) {
    r = await post(env, '/api/checkout/quote', { items: [emojiBoard(photos)] });
    assert.ok([400, 409].includes(r.status), JSON.stringify(photos));
  }
  // the same photo on two boards in one order
  r = await post(env, '/api/checkout/quote', { items: [emojiBoard([id]), emojiBoard([id], { addons: { custom: 'emojis' } })] });
  assert.equal(r.status, 400);
});

test('photos no order took are cleared after two days; an order\'s stay', async () => {
  const { env, g, bucket } = setup();
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  for (const [id, attached] of [['1'.repeat(32), false], ['2'.repeat(32), true]]) {
    g.docs['emoji_photos_sandbox/' + id] = { createdAt: { timestampValue: old }, attached: { booleanValue: attached }, order: str(attached ? 'ORD9' : '') };
    bucket.store.set('emoji/' + id + '.jpg', new Uint8Array([1]));
  }
  // a fresh upload tidies up
  assert.equal((await upload(env, { jpeg: jpeg() })).status, 200);
  assert.equal(g.docs['emoji_photos_sandbox/' + '1'.repeat(32)], undefined);
  assert.equal(bucket.store.has('emoji/' + '1'.repeat(32) + '.jpg'), false);
  assert.ok(g.docs['emoji_photos_sandbox/' + '2'.repeat(32)]);
  assert.ok(bucket.store.has('emoji/' + '2'.repeat(32) + '.jpg'));
});

test('the owner sees an order\'s photos and can delete them, which clears them off the Square order', async () => {
  const { env, g, bucket, squareOrders, puts } = setup();
  const id = (await (await upload(env, { jpeg: jpeg() })).json()).id;
  assert.equal((await admin(env, 'GET', '/api/admin/emoji-photo?id=' + id)).status, 200);
  assert.equal((await admin(env, 'GET', '/api/admin/emoji-photo?id=' + id, null, 'someone@example.com')).status, 403);
  squareOrders.ORDER123456 = { id: 'ORDER123456', version: 4, metadata: { emoji_photos: id, heard_from: 'google' } };
  const r = await admin(env, 'DELETE', '/api/admin/emoji-photos', { id: 'ORDER123456' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).deleted, 1);
  assert.equal(bucket.store.has('emoji/' + id + '.jpg'), false);
  assert.equal(g.docs['emoji_photos_sandbox/' + id], undefined);
  assert.deepEqual(puts[0].body.fields_to_clear, ['metadata.emoji_photos', 'metadata.emoji_photos_2']);
  assert.equal(puts[0].body.order.version, 4);
  assert.equal((await admin(env, 'DELETE', '/api/admin/emoji-photos', { id: 'ORDER123456' }, 'someone@example.com')).status, 403);
});

test('many photos are written seven to a line on the Square order, and read back', () => {
  const ids = Array.from({ length: 9 }, (_, i) => String(i).repeat(32));
  const meta = emojiPhotoMetadata(ids);
  assert.equal(meta.emoji_photos.split(',').length, 7);
  assert.equal(meta.emoji_photos_2.split(',').length, 2);
  assert.ok(meta.emoji_photos.length <= 255);
  assert.deepEqual(emojiPhotoIds(meta), ids);
  assert.deepEqual(emojiPhotoIds({ emoji_photos: 'nope,' + ids[0] }), [ids[0]]);
});
