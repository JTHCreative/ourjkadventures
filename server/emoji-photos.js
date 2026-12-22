// j+k adventures: photos for a board's emojis. Someone who picks "names and emojis" on a pin board may add up to three
// photos of their crew, people or pets, and we draw each one as a little emoji on their board. Optional: without
// photos we email them for some after the order, as before.
//
//   POST /api/emoji-photos   { jpeg: "<base64>" }  one photo, shrunk to a JPEG in the browser first (like review photos)
//                            -> { id, w, h } | { error: "photo" | "limit" | "closed" | ... }
//
// Like handing a photo over the counter before paying: it's put in an envelope with a long random number on it, and
// only the person holding the number can clip it to their order. The bag keeps the numbers with the board, and
// checkout (server/checkout.js) checks them here and clips them to the paid order: the Square order's metadata lists
// them (emoji_photos), and each photo's note here says which order it's for.
//
//   R2 (REVIEW_PHOTOS bucket)       emoji/<id>.jpg, private: only the owner sees them, on /admin
//   Firestore emoji_photos_<mode>/<id>        { createdAt, w, h, attached, order }
//   Firestore emoji_photo_ips_<mode>/<h>      uploads from one connection on one day (scrambled with the day)
//
// A paid order's photos are kept until the owner deletes them on /admin (their choice, 2026-12-07). Photos no order
// ever took (a board left in a bag) are cleared two days after they came in, a few at a time on later uploads and
// whenever the owner opens their orders.

import { configured, firestoreGet, firestoreSet, firestoreUpdate, firestoreQuery, firestoreCommit } from './firebase.js';
import { squareMode } from './square.js';
import { scramble } from './interest.js';
import { isShopOpen } from './shop.js';
import { photosOn, readPhoto, newPhotoId, storePhotos, deletePhotos, photoResponse, isPhotoId } from './photos.js';
import { fromOurSite } from './same-site.js';

export const EMOJI_PHOTOS_MAX = 3;
// three for a board, with room to swap a few for better ones and order a second board
export const UPLOADS_PER_DAY = 15;
export const LEFT_MS = 2 * 24 * 60 * 60 * 1000;
export const FOLDER = 'emoji';
const MAX_BODY = 1024 * 1024;

const docs = (env) => 'emoji_photos_' + squareMode(env);
const ips = (env) => 'emoji_photo_ips_' + squareMode(env);

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export function emojiPhotosOn(env) { return configured(env) && photosOn(env); }

export async function emojiPhotoRoute(request, env, fetchFn = fetch) {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!emojiPhotosOn(env)) return json({ error: 'not configured' }, 503);
  if (!fromOurSite(request)) return json({ error: 'origin' }, 403);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return json({ error: 'photo' }, 413);
  let body = {};
  try { body = (await request.json()) || {}; } catch (e) { return json({ error: 'bad request' }, 400); }
  try {
    // a board can only be bought while the shop is open, so there's nothing to add a photo to before then
    if (!(await isShopOpen(env, fetchFn))) return json({ error: 'closed' }, 403);
    const pic = readPhoto(body.jpeg);
    if (!pic) return json({ error: 'photo' }, 400);
    const day = new Date().toISOString().slice(0, 10);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipPath = ips(env) + '/' + (await scramble(env, 'emoji-photo-ip|' + day + '|' + ip));
    const fromHere = await firestoreGet(env, ipPath, fetchFn);
    if (fromHere && fromHere.count >= UPLOADS_PER_DAY) return json({ error: 'limit' }, 429);
    const id = newPhotoId();
    await storePhotos(env, [{ id, bytes: pic.bytes }], FOLDER);
    await firestoreSet(env, docs(env) + '/' + id, { createdAt: new Date(), w: pic.w, h: pic.h, attached: false, order: '' }, fetchFn);
    await firestoreCommit(env, [{ add: ipPath, field: 'count', data: { day } }], fetchFn);
    // tidy up a few that were left behind, without holding up this one
    try { await sweepLeftPhotos(env, 10, fetchFn); } catch (e) { console.log('emoji photo sweep', e.message); }
    return json({ id, w: pic.w, h: pic.h });
  } catch (e) {
    console.log('emoji photo error', e.message);
    return json({ error: 'unavailable' }, 503);
  }
}

// the photo numbers on one bag line: up to three, each once, each a photo we have that no order has taken yet.
// returns { ids } or { error }. none at all is fine
export async function checkEmojiPhotos(env, raw, fetchFn = fetch) {
  if (raw === undefined || raw === null) return { ids: [] };
  if (!Array.isArray(raw) || raw.length > EMOJI_PHOTOS_MAX) return { error: 'photos' };
  if (!raw.length) return { ids: [] };
  if (!raw.every(isPhotoId) || new Set(raw).size !== raw.length) return { error: 'photos' };
  if (!emojiPhotosOn(env)) return { error: 'photos' };
  const found = await Promise.all(raw.map((id) => firestoreGet(env, docs(env) + '/' + id, fetchFn)));
  if (found.some((doc) => !doc || doc.attached === true)) return { error: 'photos' };
  return { ids: raw.slice() };
}

// the order is made (and paid, on our own checkout page): its photos are clipped to it, so they're kept
export async function attachEmojiPhotos(env, ids, orderId, fetchFn = fetch) {
  const attachedAt = new Date();
  await Promise.all(ids.map((id) => firestoreUpdate(env, docs(env) + '/' + id, { attached: true, order: orderId, attachedAt }, fetchFn)));
}

// photos no order took, two days on: gone from R2 and from the list
export async function sweepLeftPhotos(env, limit = 20, fetchFn = fetch) {
  if (!emojiPhotosOn(env)) return 0;
  const waiting = await firestoreQuery(env, docs(env), { attached: false }, 100, fetchFn);
  const old = waiting.filter((d) => d.createdAt && Date.now() - new Date(d.createdAt).getTime() > LEFT_MS).slice(0, limit);
  if (!old.length) return 0;
  await deletePhotos(env, old.map((d) => d.id), FOLDER);
  await firestoreCommit(env, old.map((d) => ({ remove: docs(env) + '/' + d.id, any: true })), fetchFn);
  return old.length;
}

// the owner is done with an order's photos: gone from R2 and from the list
export async function deleteEmojiPhotos(env, ids, fetchFn = fetch) {
  const good = (ids || []).filter(isPhotoId);
  if (!good.length) return;
  await deletePhotos(env, good, FOLDER);
  await firestoreCommit(env, good.map((id) => ({ remove: docs(env) + '/' + id, any: true })), fetchFn);
}

// how many photos one order may carry in all (a few boards' worth): Square keeps at most 255 letters per metadata
// value, so they're written seven to a line, emoji_photos and emoji_photos_2
export const ORDER_PHOTOS_MAX = 12;
const PER_LINE = 7;
export function emojiPhotoMetadata(ids) {
  const out = {};
  for (let i = 0; i < ids.length && i < ORDER_PHOTOS_MAX; i += PER_LINE) out[i ? 'emoji_photos_2' : 'emoji_photos'] = ids.slice(i, i + PER_LINE).join(',');
  return out;
}
// the Square order's metadata -> its photo ids
export function emojiPhotoIds(meta) {
  const m = meta || {};
  return [m.emoji_photos, m.emoji_photos_2].filter((s) => typeof s === 'string' && s)
    .flatMap((s) => s.split(',')).filter(isPhotoId).slice(0, ORDER_PHOTOS_MAX);
}

// one photo for the owner (server/admin.js checks it's the owner first)
export function ownerEmojiPhoto(env, id) { return photoResponse(env, id, 'private, no-store', FOLDER); }
