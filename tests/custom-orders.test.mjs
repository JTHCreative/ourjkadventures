// Tests for custom orders ("want your own pup on a pin?"): what the form may send, the 50 pin minimum, the email with the
// photos attached, the daily limit, and the list on /admin. Resend and DNS are faked. Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../site/_worker.js';
import { _resetCaches } from '../server/firebase.js';
import { cleanCustomOrder, customOrderLines, CUSTOM_PER_DAY, MAX_CUSTOM_PHOTOS, SOONEST_DAYS, MIN_PINS, MAX_PINS, PIN_SIZES, PLATINGS } from '../server/custom-orders.js';
import { fakeWorld, sign, env as baseEnv } from './helpers.mjs';

const OWNER = 'owner@example.com';
const seg = (marker, body) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const JPEG = Buffer.from([0xff, 0xd8, ...seg(0xe1, [...Buffer.from('Exif\0\0GPS 37.77N 122.41W')]), ...seg(0xc0, [8, 0, 200, 0, 160, 1, 1, 0x11, 0]),
  ...seg(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0xd9]).toString('base64');
const BISCUIT = {
  name: 'Juniper H.', email: 'Pup@Example.com', company: 'the corgi club', dog: 'biscuit', photos: [JPEG, JPEG],
  notes: 'one floppy ear.\n<b>yellow</b> bandana!', size: '1.25', plating: 'gold', quantity: 75, cards: true, card_notes: 'her name', need_by: '', zip: '94607', rights: true, website: ''
};

function setup({ resend = true, resendFails = false } = {}) {
  _resetCaches();
  const w = fakeWorld();
  const sent = [];
  const store = new Map();
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://cloudflare-dns.com/dns-query')) {
      return Response.json(new URL(u).searchParams.get('name') === 'example.com' ? { Status: 0, Answer: [{ type: 15, data: '10 mail.example.com.' }] } : { Status: 3 });
    }
    if (u.startsWith('https://api.resend.com/')) {
      if (resendFails) return new Response('no', { status: 500 });
      sent.push({ url: u, ...JSON.parse(opts.body) });
      return Response.json({ id: 'e1' });
    }
    return w.fetchFn(url, opts);
  };
  const env = {
    ...baseEnv, ADMIN_EMAILS: OWNER, ASSETS: { fetch: async () => new Response('', { status: 404 }) }, ...(resend ? { RESEND_API_KEY: 're_test' } : {}),
    REVIEW_PHOTOS: {
      async put(k, v) { store.set(k, new Uint8Array(v)); },
      async get(k) { return store.has(k) ? { body: store.get(k) } : null; },
      async delete(keys) { for (const k of [].concat(keys)) store.delete(k); }
    }
  };
  const call = async (method, path, { token, body, ip = '1.2.3.4', origin } = {}) => worker.fetch(new Request('https://x.test' + path, {
    method, headers: { 'CF-Connecting-IP': ip, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(origin ? { Origin: origin } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env);
  return { ...w, env, call, sent, store };
}
const ask = async (s, body, opts) => (await s.call('POST', '/api/custom-order', { body, ...opts })).json();
const owner = () => sign({ email: OWNER });
const ownerList = async (s) => (await (await s.call('GET', '/api/admin/custom-orders', { token: await owner() })).json()).orders;

test('each answer is checked, and the smallest order is 50 pins', () => {
  assert.equal(cleanCustomOrder(BISCUIT).value.email, 'pup@example.com');
  const bad = (change) => cleanCustomOrder({ ...BISCUIT, ...change }, '2026-12-23').error;
  assert.equal(bad({ quantity: MIN_PINS }), undefined);
  for (const quantity of [49, 0, -50, 50.5, '75', MAX_PINS + 1, null]) assert.equal(bad({ quantity }), 'quantity', String(quantity));
  for (const k of ['name', 'email', 'dog', 'notes']) assert.equal(bad({ [k]: ' ' }), k);
  for (const k of ['size', 'plating']) assert.equal(bad({ [k]: 'toString' }), k);
  assert.equal(bad({ company: undefined, card_notes: undefined, zip: undefined, need_by: undefined }), undefined, 'the optional ones');
  for (const need_by of ['2026-12-22', '2026-12-23', '2027-02-15']) assert.equal(bad({ need_by }), 'need_by', need_by);
  assert.equal(bad({ need_by: '2027-02-17' }), undefined, '8 weeks from today');
  assert.equal(bad({ need_by: 'soon' }), 'need_by');
  assert.equal(bad({ zip: '9460' }), 'zip');
  assert.equal(bad({ rights: false }), 'rights');
  assert.equal(cleanCustomOrder({ ...BISCUIT, cards: false }).value.card_notes, '');
});

test('the owner reads what the cards come to, and the day they need them by', () => {
  const say = (o) => Object.fromEntries(customOrderLines(cleanCustomOrder({ ...BISCUIT, ...o }, '2026-12-23').value));
  assert.equal(say({})['custom backing cards'], 'yes, 75 cards at $1 each ($75)');
  assert.equal(say({ cards: false })['custom backing cards'], 'no');
  assert.equal(say({ need_by: '2027-04-01' })['needed by'], '2027-04-01');
});

test('a request comes to the owner as one email with every answer and the photos, and a reply goes to the person', async () => {
  const s = setup();
  assert.deepEqual(await ask(s, BISCUIT), { status: 'added' });
  assert.equal(s.sent.length, 1, 'nothing goes to the person who asked');
  const [m] = s.sent;
  assert.equal(m.url, 'https://api.resend.com/emails', 'not a batch: those can\'t carry attachments');
  assert.deepEqual(m.to, [OWNER]);
  assert.equal(m.reply_to, 'pup@example.com');
  assert.equal(m.subject, 'a custom order: 75 pins of biscuit');
  assert.deepEqual(m.attachments.map((a) => a.filename), ['photo-1.jpg', 'photo-2.jpg']);
  assert.ok(!Buffer.from(m.attachments[0].content, 'base64').includes('GPS'), 'where it was taken is left out');
  for (const words of ['Juniper H.', 'pup@example.com', 'the corgi club', 'biscuit', 'one floppy ear', '1.25 inches', 'gold', '75 cards', 'her name', '94607']) {
    assert.ok(m.text.includes(words), 'text: ' + words);
    assert.ok(m.html.includes(words), 'html: ' + words);
  }
  assert.ok(m.html.includes('&lt;b&gt;yellow') && !m.html.includes('<b>yellow'), 'escaped');
});

test('it is kept for /admin with its photos, even when the email doesn\'t go, and removing it deletes the photos', async () => {
  const s = setup({ resendFails: true });
  assert.deepEqual(await ask(s, BISCUIT), { status: 'added' });
  assert.equal((await s.call('GET', '/api/admin/custom-orders')).status, 401);
  const stranger = await sign({ email: 'someone@example.com' });
  assert.equal((await s.call('GET', '/api/admin/custom-orders', { token: stranger })).status, 403);
  const [o] = await ownerList(s);
  assert.equal(o.dog, 'biscuit');
  assert.equal(o.photos.length, 2);
  const photo = '/api/admin/custom-photo?id=' + o.photos[0];
  assert.equal((await s.call('GET', photo, { token: stranger })).status, 403);
  assert.equal((await s.call('GET', photo, { token: await owner() })).status, 200);
  assert.equal(s.store.size, 2);
  const res = await s.call('DELETE', '/api/admin/custom-orders', { token: await owner(), body: { id: o.id } });
  assert.deepEqual((await res.json()).orders, []);
  assert.equal(s.store.size, 0);
});

test('what gets turned away: no photos, too many, not a photo, a made-up email, another site, a robot, too many in a day', async () => {
  const s = setup();
  assert.equal((await ask(s, { ...BISCUIT, photos: [] })).error, 'photos');
  assert.equal((await ask(s, { ...BISCUIT, photos: Array(MAX_CUSTOM_PHOTOS + 1).fill(JPEG) })).error, 'photos');
  assert.equal((await ask(s, { ...BISCUIT, photos: [Buffer.from('hello').toString('base64')] })).error, 'photo');
  assert.equal((await ask(s, { ...BISCUIT, email: 'a@made-up.test' })).error, 'domain');
  assert.equal((await ask(s, { ...BISCUIT, quantity: 49 })).error, 'quantity');
  assert.equal((await s.call('POST', '/api/custom-order', { body: BISCUIT, origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await s.call('GET', '/api/custom-order')).status, 405);
  assert.deepEqual(await ask(s, { ...BISCUIT, website: 'http://spam.test' }), { status: 'added' });
  assert.equal(s.store.size, 0);
  assert.equal(s.sent.length, 0);
  for (let i = 0; i < CUSTOM_PER_DAY; i++) assert.equal((await ask(s, BISCUIT)).status, 'added');
  assert.deepEqual(await ask(s, BISCUIT), { status: 'limit' });
  assert.equal((await ask(s, BISCUIT, { ip: '5.6.7.8' })).status, 'added');
});

test('the page offers what the server expects, and both boards lead to it', () => {
  const read = (p) => fs.readFileSync(new URL('../site/' + p, import.meta.url), 'utf8');
  const page = read('custom-order.html');
  for (const [name, choices] of [['size', PIN_SIZES], ['plating', PLATINGS]]) {
    const select = page.match(new RegExp('<select [^>]*name="' + name + '"[^>]*>([\\s\\S]*?)</select>'))[1];
    // as pairs: an object would put the number-like "2" first
    assert.deepEqual([...select.matchAll(/<option value="([^"]+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]).sort(), Object.entries(choices).sort(), name);
  }
  assert.ok(page.includes('min="' + MIN_PINS + '" max="' + MAX_PINS + '"'));
  assert.ok(read('assets/app.js').includes('var CUSTOM_MAX_PHOTOS = ' + MAX_CUSTOM_PHOTOS + ';'));
  assert.ok(read('assets/app.js').includes('var CUSTOM_SOONEST_DAYS = ' + SOONEST_DAYS + ';'));
  for (const f of ['pup-club.html', 'shop.html']) assert.match(read(f), /data-pin-request>[\s\S]*href="\/custom-order"/, f);
});
