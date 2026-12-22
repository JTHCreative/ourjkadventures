// j+k adventures: "tell me when it's back", for a size that's sold out (the standard pomeranian, say).
// Like "email me when it's here" (server/notify.js), but for one size of a product already in the shop: a slip at the
// counter that says "the standard pomeranian, when you get more in". Nothing is sent at sign-up. Once it's restocked,
// the owner presses send on /admin ("back in stock emails") and everyone waiting gets one email, then is marked emailed.
// The address is used for that notice only.
//
//   POST /api/notify/back  { key, email }  -> { status: "added" | "already" | "limit" } or { error: "email" | "domain" | "key" | "in stock" }
//   (owner, through server/admin.js) restockSummary and sendItsBack; removeRestock / restoreRestock for one address
//
// Firestore, server only. "<mode>" is the Square mode, so practising never touches the real list:
//   restock_<mode>/{key}_{who}   { key, slug, size, email, who, createdAt, sentAt? }   key with ":" as "." (aussie.large)
//                                who = the email scrambled (HMAC), the same as on the "it's here" list, so the one stop
//                                link in any of our emails takes the address off both
//   restock_ips_<mode>/{h}       sign-ups from one connection on one day (scrambled with the day)

import { firestoreGet, firestoreSet, firestoreQuery, firestoreCommit } from './firebase.js';
import { squareMode } from './square.js';
import { scramble } from './interest.js';
import { getCatalog, freshCatalog, siteProducts, siteKeys } from './catalog.js';
import { readShopSwitch } from './shop.js';
import { emailConfigured, emailsLeftToday, sendBatch, escapeHtml } from './email.js';
import { emailPage, emailImages, para } from './email-look.js';
import { cleanEmail, domainTakesMail, productNoun, productPath, stopCode, SIGNUPS_PER_DAY } from './notify.js';

const BATCH = 100;
export function restockList(env) { return 'restock_' + squareMode(env); }
function ips(env) { return 'restock_ips_' + squareMode(env); }
const docKey = (key) => key.replace(/:/g, '.');

// "the large aussie pin", "the corgi sticker 3-pack"
function sizeNoun(item, size) { return (size === 'large' ? 'large ' : '') + productNoun(item); }

// the product and size for a key the website sells ("aussie:large"), or null
function findKey(catalog, key) {
  if (typeof key !== 'string') return null;
  const [slug, size = 'standard'] = key.split(':');
  const item = (catalog.items || []).find((p) => p.slug === slug);
  return item ? { item, size, slug } : null;
}
// sold out right now: in the shop (available, not on pre-order), and this size isn't on the shelf
function soldOut(catalog, item, key) {
  if (item.available === false || item.preorder) return false;
  const en = catalog.byKey[key];
  return !en || !(en.stock > 0);
}

export async function backSignUp(env, request, body, fetchFn) {
  const email = cleanEmail(body.email);
  if (!email) return [{ error: 'email' }, 400];
  // a size the website sells (products.json), whether or not it's linked to Square right now
  if (!siteKeys(await siteProducts(env, request.url)).some((k) => k.key === body.key)) return [{ error: 'key' }, 400];
  const catalog = await getCatalog(env, request.url, fetchFn);
  const hit = findKey(catalog, body.key);
  if (!hit) return [{ error: 'key' }, 400];
  // only while it's sold out: a size on the shelf can simply be bought
  if (!soldOut(catalog, hit.item, body.key)) return [{ error: 'in stock' }, 409];

  const who = await scramble(env, 'email|' + email);
  const path = restockList(env) + '/' + encodeURIComponent(docKey(body.key) + '_' + who);
  const had = await firestoreGet(env, path, fetchFn);
  if (had && !had.sentAt) return [{ status: 'already' }];

  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipPath = ips(env) + '/' + (await scramble(env, 'restock-ip|' + day + '|' + ip));
  const fromHere = await firestoreGet(env, ipPath, fetchFn);
  if (fromHere && fromHere.count >= SIGNUPS_PER_DAY) return [{ status: 'limit' }];
  if ((await domainTakesMail(email.split('@')[1], fetchFn)) === false) return [{ error: 'domain' }];

  await firestoreSet(env, path, { key: body.key, slug: hit.slug, size: hit.size, email, who, createdAt: new Date() }, fetchFn);
  await firestoreCommit(env, [{ add: ipPath, field: 'count', data: { day } }], fetchFn);
  return [{ status: 'added' }];
}

// the stop link in any of our emails: off this list too (server/notify.js calls this)
export async function stopRestock(env, who, fetchFn) {
  const mine = await firestoreQuery(env, restockList(env), { who }, 100, fetchFn);
  if (mine.length) await firestoreCommit(env, mine.map((d) => ({ remove: restockList(env) + '/' + encodeURIComponent(d.id), any: true })), fetchFn);
}

export function itsBackEmail(noun, name, link, stop, picture) {
  const subject = 'the ' + noun + ' is back!';
  const lead = 'the ' + noun + " you asked about is back in the shop. we wanted you to hear first-hand, as promised.";
  const why = 'you\'re getting this one email because you asked us to tell you when the ' + noun + ' was back. ';
  const text = "it's back!\n\n" + lead + '\n\ngo see it: ' + link + '\n\nsee you in the shop,\nj+k adventures\nourjkadventures.com\n\n' +
    why + "didn't ask, or want no more of these? stop them here: " + stop;
  const e = escapeHtml;
  const html = emailPage({
    origin: link.split('/').slice(0, 3).join('/'),
    title: "it's back!",
    preheader: 'the ' + noun + ' is back in the shop.',
    picture: picture ? { src: picture, alt: 'the ' + noun, href: link } : null,
    body: [para(e(lead))],
    button: { href: link, label: 'go see the ' + name },
    signoff: para('see you in the shop,<br>j+k adventures', 'margin-top:16px'),
    footer: e(why) + "didn't ask, or want no more of these? " + '<a href="' + e(stop) + '" style="color:#10407b">stop them here</a>.'
  });
  return { subject, text, html };
}

/* ---------- the owner's side (server/admin.js has already checked who is asking) ---------- */
// who is waiting for which size, whether it's back on the shelf now, and a preview of its email
export async function restockSummary(env, origin, fetchFn = fetch) {
  const [{ value: catalog }, slips] = await Promise.all([freshCatalog(env, origin, fetchFn), firestoreQuery(env, restockList(env), {}, 5000, fetchFn)]);
  const groups = {};
  for (const d of slips) {
    const g = groups[d.key] = groups[d.key] || { key: d.key, waiting: 0, emailed: 0, people: [] };
    if (d.sentAt) g.emailed += 1; else g.waiting += 1;
    g.people.push({ email: d.email, at: d.createdAt || '', sent: d.sentAt || '' });
  }
  const pics = emailImages(origin);
  const out = Object.values(groups).map((g) => {
    const hit = findKey(catalog, g.key);
    const en = catalog.byKey[g.key];
    const noun = hit ? sizeNoun(hit.item, hit.size) : g.key;
    g.people.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return {
      ...g, name: noun, stock: en ? en.stock : 0,
      preview: hit ? itsBackEmail(noun, hit.item.slug === 'golden' ? 'goldie' : hit.item.name, origin + productPath(hit.item), origin + '/email.html?stop=...', pics.product(hit.slug)) : null
    };
  }).sort((a, b) => b.waiting - a.waiting || a.name.localeCompare(b.name));
  return { configured: emailConfigured(env), open: catalog.open === true, sizes: out };
}

// one press of "send": only once the size is back on the shelf and the shop is open, up to today's email allowance
export async function sendItsBack(env, origin, key, fetchFn = fetch) {
  if (!emailConfigured(env)) return { error: 'email not set up', status: 503 };
  const catalog = (await freshCatalog(env, origin, fetchFn)).value;
  const hit = findKey(catalog, key);
  if (!hit) return { error: 'unknown size' };
  if (!(await readShopSwitch(env, fetchFn)).open) return { error: 'shop closed' };
  const en = catalog.byKey[key];
  if (!en || !(en.stock > 0) || hit.item.available === false) return { error: 'not back yet' };

  const waiting = (await firestoreQuery(env, restockList(env), { key }, 5000, fetchFn)).filter((d) => !d.sentAt);
  const room = Math.min(BATCH, await emailsLeftToday(env, fetchFn));
  const now = waiting.slice(0, room);
  if (!now.length) return { sent: 0, left: waiting.length, full: waiting.length > 0 };
  const noun = sizeNoun(hit.item, hit.size);
  const link = origin + productPath(hit.item);
  const picture = emailImages(origin).product(hit.slug);
  const messages = [];
  for (const d of now) {
    const code = await stopCode(env, d.who);
    messages.push({ to: d.email, ...itsBackEmail(noun, hit.item.slug === 'golden' ? 'goldie' : hit.item.name, link, origin + '/email.html?stop=' + code, picture), unsubscribe: origin + '/api/notify/stop?code=' + code });
  }
  const batchKey = 'its-back-' + docKey(key) + '-' + (await scramble(env, now.map((d) => d.id).sort().join(','))).slice(0, 24);
  await sendBatch(env, messages, batchKey, fetchFn);
  const sentAt = new Date();
  await firestoreCommit(env, now.map((d) => ({ change: restockList(env) + '/' + encodeURIComponent(d.id), data: { sentAt } })), fetchFn);
  return { sent: now.length, left: waiting.length - now.length };
}

// the owner takes one address off a size's list (an old test, say), and can undo it
export async function removeRestock(env, key, email, fetchFn = fetch) {
  const e = cleanEmail(email);
  if (!e || typeof key !== 'string') return { error: 'email', status: 400 };
  const path = restockList(env) + '/' + encodeURIComponent(docKey(key) + '_' + (await scramble(env, 'email|' + e)));
  const had = await firestoreGet(env, path, fetchFn);
  if (!had) return { error: 'not on the list', status: 404 };
  await firestoreCommit(env, [{ remove: path, any: true }], fetchFn);
  return { removed: { key, email: e, at: had.createdAt || '', sent: had.sentAt || '' } };
}
