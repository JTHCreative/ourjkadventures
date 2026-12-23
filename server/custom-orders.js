// j+k adventures: custom orders. "want your own pup on a pin?" Someone tells us about their dog, sends a few photos and
// says how many pins they'd like (50 or more), and we write back to talk about the design. Like the order form a
// framer fills in with you at the counter: it gathers everything needed to start, but nothing is bought or promised.
//
//   POST /api/custom-order   { name, email, company?, dog, photos: ["<base64 jpeg>", ...], style, notes, size, plating,
//                              quantity, cards, card_notes?, need_by?, zip?, rights: true, website? }
//        -> { status: "added" | "limit" } or { error: "<the field that needs another look>" | "domain" | ... }
//   (owner, through server/admin.js) listCustomOrders, removeCustomOrder, ownerCustomPhoto
//
// The owner gets it as an email at ADMIN_EMAILS with every answer and the photos attached, and "reply" goes straight to
// the person who asked. It's kept too (on /admin, "custom orders"), so a request is never lost if an email is. Photos
// are shrunk in the browser and cleaned here like review photos (server/photos.js).
//
// Firestore, server only. "<mode>" is the Square mode, so practising never touches the real list:
//   custom_orders_<mode>/{random id}     the answers, photos ("id,id") and createdAt
//   custom_order_ips_<mode>/{h}          requests from one connection on one day (scrambled with the day)
// R2 (REVIEW_PHOTOS bucket): custom/<id>.jpg, private: only the owner sees them

import { configured, firestoreGet, firestoreSet, firestoreList, firestoreCommit } from './firebase.js';
import { squareMode } from './square.js';
import { scramble, cleanDate } from './interest.js';
import { cleanEmail, domainTakesMail } from './notify.js';
import { cleanWords } from './pin-requests.js';
import { photosOn, readPhoto, newPhotoId, storePhotos, deletePhotos, photoResponse, isPhotoId } from './photos.js';
import { fromOurSite } from './same-site.js';
import { alertCustomOrder } from './owner-alerts.js';

export const MIN_PINS = 50;
export const MAX_PINS = 10000;
export const CARD_DOLLARS = 1;       // a custom backing card, per pin (also in the words on site/custom-order.html)
export const TURNAROUND = '5 to 7 weeks'; // from the day they approve the design, not the day they ask
const SOONEST_DAYS = 7 * 7;          // a date sooner than this is flagged to the owner, never refused
export const MAX_CUSTOM_PHOTOS = 6;
export const CUSTOM_PER_DAY = 3;
export const FOLDER = 'custom';
const MAX_BODY = 7 * 1024 * 1024;    // six shrunk photos as text, and the words
const LIST_MAX = 200;

// the drop-downs, in the page's order (tests keep the page in step)
export const STYLES = { face: 'their face, like our pup club pins', body: 'their whole body', unsure: 'not sure yet' };
export const PIN_SIZES = { '1.25': '1.25 inches, like our pup club pins', '1.5': '1.5 inches', '2': '2 inches', unsure: 'not sure yet' };
export const PLATINGS = { gold: 'gold', silver: 'silver', unsure: 'not sure yet' };

const list = (env) => 'custom_orders_' + squareMode(env);
const ips = (env) => 'custom_order_ips_' + squareMode(env);
const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

// everything but the photos: { value } or { error: "<field>" }
export function cleanCustomOrder(body, today = new Date().toISOString().slice(0, 10)) {
  const b = body || {};
  const v = {};
  // [field, longest, may be empty, keeps its line breaks]
  for (const [k, max, optional, lines] of [['name', 60], ['company', 80, true], ['dog', 80], ['notes', 1500, false, true], ['card_notes', 500, true, true]]) {
    const t = cleanWords(b[k] === undefined ? '' : b[k], max, !!lines);
    if (t === null || (!t && !optional)) return { error: k };
    v[k] = t;
  }
  v.email = cleanEmail(b.email);
  if (!v.email) return { error: 'email' };
  if (!has(STYLES, b.style)) return { error: 'style' };
  if (!has(PIN_SIZES, b.size)) return { error: 'size' };
  if (!has(PLATINGS, b.plating)) return { error: 'plating' };
  Object.assign(v, { style: b.style, size: b.size, plating: b.plating });
  if (!Number.isInteger(b.quantity) || b.quantity < MIN_PINS || b.quantity > MAX_PINS) return { error: 'quantity' };
  v.quantity = b.quantity;
  v.cards = b.cards === true;
  if (!v.cards) v.card_notes = '';
  v.need_by = '';
  if (b.need_by) {
    v.need_by = cleanDate(b.need_by);
    if (!v.need_by || v.need_by < today) return { error: 'need_by' };
  }
  v.zip = typeof b.zip === 'string' ? b.zip.trim() : '';
  if (v.zip && !/^\d{5}(-\d{4})?$/.test(v.zip)) return { error: 'zip' };
  if (b.rights !== true) return { error: 'rights' };
  return { value: v };
}

// the answers as the owner reads them, in the email and on /admin: [[label, words], ...]
export function customOrderLines(o, asked = new Date()) {
  const soon = o.need_by && (new Date(o.need_by + 'T00:00:00Z') - new Date(asked)) / 86400000 < SOONEST_DAYS;
  return [
    ['name', o.name],
    ['email', o.email],
    ['company', o.company || 'none given'],
    ['dog', o.dog],
    ['the design', STYLES[o.style] || o.style],
    ['about them, and what to get right', o.notes],
    ['how many pins', String(o.quantity)],
    ['pin size', PIN_SIZES[o.size] || o.size],
    ['metal', PLATINGS[o.plating] || o.plating],
    ['custom backing cards', o.cards ? 'yes, ' + o.quantity + ' cards at $' + CARD_DOLLARS + ' each ($' + o.quantity * CARD_DOLLARS + ')' : 'no'],
    ...(o.cards ? [['on the cards', o.card_notes || 'nothing said yet']] : []),
    ['needed by', o.need_by ? o.need_by + (soon ? ' (sooner than our ' + TURNAROUND + ')' : '') : 'no date given'],
    ['shipping to zip', o.zip || 'none given'],
    ['photos', 'they said the photos are theirs, or they have permission to use them']
  ];
}

/* ---------- the public side ---------- */
export async function customOrderRoute(request, env, fetchFn = fetch) {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!configured(env) || !photosOn(env)) return json({ error: 'not configured' }, 503);
  if (!fromOurSite(request)) return json({ error: 'origin' }, 403);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return json({ error: 'photos' }, 413);
  let body = {};
  try { body = (await request.json()) || {}; } catch (e) { return json({ error: 'bad request' }, 400); }
  try {
    return json(...(await addCustomOrder(env, request, body, fetchFn)));
  } catch (e) {
    console.log('custom order error', e.message);
    return json({ error: 'unavailable' }, 503);
  }
}

async function addCustomOrder(env, request, body, fetchFn) {
  const clean = cleanCustomOrder(body);
  if (clean.error) return [{ error: clean.error }, 400];
  if (!Array.isArray(body.photos) || !body.photos.length || body.photos.length > MAX_CUSTOM_PHOTOS) return [{ error: 'photos' }, 400];
  const pics = body.photos.map(readPhoto);
  if (pics.some((p) => !p)) return [{ error: 'photo' }, 400];
  // the hidden box was filled in: a robot. it hears the same "thank you" a person would, and nothing is kept
  if (typeof body.website === 'string' && body.website.trim()) return [{ status: 'added' }];

  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipPath = ips(env) + '/' + (await scramble(env, 'custom-order-ip|' + day + '|' + ip));
  const fromHere = await firestoreGet(env, ipPath, fetchFn);
  if (fromHere && fromHere.count >= CUSTOM_PER_DAY) return [{ status: 'limit' }];

  const o = clean.value;
  if ((await domainTakesMail(o.email.split('@')[1], fetchFn)) === false) return [{ error: 'domain' }];

  const id = crypto.randomUUID().replace(/-/g, '');
  const createdAt = new Date();
  const photos = pics.map((p) => ({ id: newPhotoId(), bytes: p.bytes }));
  const ids = photos.map((p) => p.id);
  try {
    await storePhotos(env, photos, FOLDER);
    await firestoreSet(env, list(env) + '/' + id, { ...o, photos: ids.join(','), createdAt }, fetchFn);
  } catch (e) {
    // the request didn't make it onto the list, so its photos shouldn't be left behind
    await deletePhotos(env, ids, FOLDER);
    throw e;
  }
  // saved from here on: whatever goes wrong below, it's on /admin and the person is thanked
  try { await firestoreCommit(env, [{ add: ipPath, field: 'count', data: { day } }], fetchFn); } catch (e) { console.log('custom order count', e.message); }
  await alertCustomOrder(env, new URL(request.url).origin, { id, ...o, lines: customOrderLines(o, createdAt), photos }, fetchFn);
  return [{ status: 'added' }];
}

/* ---------- the owner's side (server/admin.js has already checked who is asking) ---------- */
const photoIds = (s) => String(s || '').split(',').filter(isPhotoId);

// newest first: { orders: [{ id, name, email, dog, quantity, lines, photos: [id], at }] }
export async function listCustomOrders(env, fetchFn = fetch) {
  const rows = await firestoreList(env, list(env), LIST_MAX, fetchFn);
  const orders = rows.map((d) => ({
    id: d.id, name: d.name || '', email: d.email || '', dog: d.dog || '', quantity: d.quantity || 0,
    lines: customOrderLines(d, d.createdAt || new Date()), photos: photoIds(d.photos),
    at: d.createdAt ? new Date(d.createdAt).toISOString() : ''
  }));
  orders.sort((a, b) => b.at.localeCompare(a.at));
  return { orders };
}

// off the list, and its photos out of storage. { removed: true } or { error, status }
export async function removeCustomOrder(env, id, fetchFn = fetch) {
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return { error: 'id', status: 400 };
  const path = list(env) + '/' + id;
  const doc = await firestoreGet(env, path, fetchFn);
  if (!doc) return { error: 'no such request', status: 404 };
  await deletePhotos(env, photoIds(doc.photos), FOLDER);
  await firestoreCommit(env, [{ remove: path, any: true }], fetchFn);
  return { removed: true };
}

export function ownerCustomPhoto(env, id) { return photoResponse(env, id, 'private, no-store', FOLDER); }
