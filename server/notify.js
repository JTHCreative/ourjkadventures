// j+k adventures: "email me when it's here", for products that are not in the shop yet.
// Like leaving your name at the counter: you write it down, and when the pin arrives the owner presses one button on
// /admin and everyone waiting gets one email. The slip is kept, stamped "emailed", so the owner keeps a list of
// everyone who asked (and no one gets the same email twice).
//
//   POST /api/notify          { slug, email }  -> { status: "added" | "already" | "limit" } or { error: "email" | "domain" }
//   POST /api/notify/stop     { code }         the stop link (also one-click from mail apps) -> { stopped: true }
//   (owner, through server/admin.js) notifySummary (who's waiting, addresses included) and sendItsHere
//
// There's no "is this you?" email. Instead the address is checked on the spot: it has to look like an email, and
// the part after the @ has to be a real domain that takes mail (asked of the internet's address book, DNS). That
// catches typos like "gmial.com" and made-up domains. It can't tell whose address it is, so someone could put a
// friend's address down: the friend gets one "it's here" email, with a stop link. The browser also offers
// "did you mean ...@gmail.com?" for common slips before anything is sent.
//
// Firestore, server only. "<mode>" is the Square mode, so practising never touches the real list:
//   notify_<mode>/{slug}_{who}    { slug, email, who, createdAt, sentAt? }
//                                 who = the email scrambled (HMAC), so one address is on a pin's list once.
//                                 sentAt: when "it's here" went to them. without it they're still waiting. signing up
//                                 again after that puts them back to waiting (the pin went away and they want it again)
//   notify_ips_<mode>/{h}         sign-ups from one connection on one day (scrambled with the day, like the votes)
// Rules that keep this from being used to bother people:
//   - at most SIGNUPS_PER_DAY sign-ups a day from one connection
//   - nothing is ever sent at sign-up. "it's here" goes out only when the owner presses send, once per address per pin

import { configured, firestoreGet, firestoreSet, firestoreQuery, firestoreCommit } from './firebase.js';
import { squareMode } from './square.js';
import { readInShop, isAvailable, isPreorder, scramble, closeRound } from './interest.js';
import { forgetCatalog } from './catalog.js';
import { readShopSwitch } from './shop.js';
import { emailConfigured, emailsLeftToday, sentToday, dailyLimit, sendBatch, escapeHtml } from './email.js';
import { emailPage, emailImages, para } from './email-look.js';
import { fromOurSite } from './same-site.js';
import { backSignUp, stopRestock } from './restock.js';

export const SIGNUPS_PER_DAY = 5;
const BATCH = 100;
const DNS = 'https://cloudflare-dns.com/dns-query';

function list(env) { return 'notify_' + squareMode(env); }
function ips(env) { return 'notify_ips_' + squareMode(env); }

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export function cleanEmail(s) {
  if (typeof s !== 'string') return null;
  const e = s.trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[a-z]{2,}$/.test(e)) return null;
  return e;
}

// Does this domain take email? Asks Cloudflare's public DNS (1.1.1.1), which is free and needs no key.
// true: it has mail servers (or, the old way, just an address). false: no such domain, or it says "no mail here".
// null: we couldn't ask just now. Then the sign-up goes through: a hiccup on our side shouldn't turn anyone away.
async function lookup(name, type, fetchFn) {
  const res = await fetchFn(DNS + '?name=' + encodeURIComponent(name) + '&type=' + type, { headers: { Accept: 'application/dns-json' } });
  if (!res.ok) throw new Error('dns ' + res.status);
  return res.json();
}
export async function domainTakesMail(domain, fetchFn = fetch) {
  try {
    const mx = await lookup(domain, 'MX', fetchFn);
    if (mx.Status === 3) return false; // NXDOMAIN: there's no such domain
    if (mx.Status !== 0) return null;
    const servers = (mx.Answer || []).filter((a) => a.type === 15).map((a) => String(a.data).trim());
    if (servers.length) return !servers.every((d) => /^\d+\s+\.$/.test(d)); // "0 ." means "this domain takes no mail"
    // no mail servers listed: mail can still go to the domain's own address, if it has one
    const a = await lookup(domain, 'A', fetchFn);
    return a.Status === 0 && (a.Answer || []).some((x) => x.type === 1);
  } catch (e) {
    console.log('dns lookup failed', e.message);
    return null;
  }
}

async function products(env, origin) {
  const res = await env.ASSETS.fetch(new Request(new URL('/products.json', origin)));
  if (!res.ok) throw new Error('products.json ' + res.status);
  return (await res.json()).items || [];
}
// "the corgi pin", "the bay area pin board"
export function productNoun(p) {
  const name = p.slug === 'golden' ? 'goldie' : p.name;
  // a board or a sticker pack's name already says what it is ("aussie sticker 3-pack")
  return p.kind === 'pin' ? name + ' pin' : name;
}
// where a product lives on the site
export function productPath(p) {
  if (p.kind === 'board') return p.slug === 'bay-area-pin-board' ? '/bay-area-pin-board' : '/pin-boards';
  if (p.series === 'pup-club') return '/pup-club/' + encodeURIComponent(p.slug);
  if (p.kind === 'sticker') return '/pup-club-stickers';
  return { hometown: '/hometown-series', zodiac: '/chinese-zodiac' }[p.series] || '/shop';
}

/* ---------- the words, and how the email looks ---------- */
// the pictures and the letterhead are shared by every email the site sends (server/email-look.js)
export { emailImages };
// is there an email picture for this product? (a new pin may not have one yet: then the email simply goes without)
async function hasPicture(env, origin, slug) {
  try { return (await env.ASSETS.fetch(new Request(origin + '/assets/img/email/' + encodeURIComponent(slug) + '.png'))).ok; } catch (e) { return false; }
}

// The exclamation marks are the owner's call for this one email (docs/brand-voice.md): it's good news.
export function itsHereEmail(p, link, stop, pictures) {
  const noun = productNoun(p);
  const name = p.slug === 'golden' ? 'goldie' : p.name;
  const subject = 'the ' + noun + ' is here!';
  const lead = 'the ' + noun + " you've been waiting for just landed in the shop. we're so happy to finally share it with you.";
  const why = "you're getting this one email because you asked to hear when the " + noun + ' arrived. ';
  const text = "it's here!\n\n" + lead + '\n\n' +
    'go see it: ' + link + '\n\n' +
    'thank you for cheering this one on. it means a lot to us.\n\n' +
    'see you in the shop,\nj+k adventures\nourjkadventures.com\n\n' +
    why + "didn't ask, or want no more of these? stop them here: " + stop;
  const e = escapeHtml;
  const html = emailPage({
    origin: link.split('/').slice(0, 3).join('/'),
    title: "it's here!",
    preheader: 'the ' + noun + " you've been waiting for just landed in the shop.",
    picture: pictures && pictures.product ? { src: pictures.product, alt: 'the ' + noun, href: link } : null,
    body: [para(e(lead))],
    button: { href: link, label: 'go see the ' + name },
    signoff: para('thank you for cheering this one on. it means a lot to us.') + para('see you in the shop,<br>j+k adventures', 'margin-top:16px'),
    footer: e(why) + "didn't ask, or want no more of these? " + '<a href="' + e(stop) + '" style="color:#10407b">stop them here</a>.'
  });
  return { subject, text, html };
}

// the stop link proves we made it (an HMAC of the scrambled address), so it needs nothing stored and can't be guessed
export async function stopCode(env, who) { return who + '.' + (await scramble(env, 'stop|' + who)); }
function stopLink(origin, code) { return origin + '/email.html?stop=' + code; }

/* ---------- the public side ---------- */
export async function notifyRoute(request, env, fetchFn = fetch) {
  const url = new URL(request.url);
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  if (!configured(env)) return json({ error: 'not configured' }, 503);
  if (!fromOurSite(request)) return json({ error: 'origin' }, 403);

  let body = {};
  const type = request.headers.get('Content-Type') || '';
  if (type.includes('application/json')) { try { body = (await request.json()) || {}; } catch (e) {} }
  const route = url.pathname.replace(/^\/api\/notify\/?/, '');

  try {
    // mail apps' one-click button posts a form with the code in the link itself
    if (route === 'stop') return json(...(await stop(env, body.code || url.searchParams.get('code'), fetchFn)));
    if (route !== '' && route !== 'back') return json({ error: 'not found' }, 404);
    if (!emailConfigured(env)) return json({ error: 'email not set up' }, 503);
    // "tell me when it's back", for a sold-out size (server/restock.js)
    if (route === 'back') return json(...(await backSignUp(env, request, body, fetchFn)));
    return json(...(await signUp(env, request, body, fetchFn)));
  } catch (e) {
    console.log('notify error', e.message);
    return json({ error: 'unavailable' }, 503);
  }
}

async function signUp(env, request, body, fetchFn) {
  const email = cleanEmail(body.email);
  if (!email) return [{ error: 'email' }, 400];
  const p = typeof body.slug === 'string' && (await products(env, request.url)).find((x) => x.slug === body.slug);
  if (!p) return [{ error: 'slug' }, 400];
  // only for products that aren't here yet (not available, or on pre-order)
  if (isAvailable((await readInShop(env, fetchFn)).available, p.slug)) return [{ error: 'available' }, 409];

  const who = await scramble(env, 'email|' + email);
  const path = list(env) + '/' + encodeURIComponent(p.slug + '_' + who);
  const had = await firestoreGet(env, path, fetchFn);
  if (had && !had.sentAt) return [{ status: 'already' }];

  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipPath = ips(env) + '/' + (await scramble(env, 'notify-ip|' + day + '|' + ip));
  const fromHere = await firestoreGet(env, ipPath, fetchFn);
  if (fromHere && fromHere.count >= SIGNUPS_PER_DAY) return [{ status: 'limit' }];

  // an ordinary answer, not an error: a mistyped email isn't a broken request
  if ((await domainTakesMail(email.split('@')[1], fetchFn)) === false) return [{ error: 'domain' }];

  await firestoreSet(env, path, { slug: p.slug, email, who, createdAt: new Date() }, fetchFn);
  await firestoreCommit(env, [{ add: ipPath, field: 'count', data: { day } }], fetchFn);
  return [{ status: 'added' }];
}

// the stop link takes them off every list for good, emailed or not: they asked us to forget them
async function stop(env, code, fetchFn) {
  const m = /^([0-9a-f]{32})\.([0-9a-f]{32})$/.exec(typeof code === 'string' ? code : '');
  if (!m || (await stopCode(env, m[1])) !== code) return [{ stopped: false }, 400];
  const mine = await firestoreQuery(env, list(env), { who: m[1] }, 100, fetchFn);
  if (mine.length) await firestoreCommit(env, mine.map((d) => ({ remove: list(env) + '/' + encodeURIComponent(d.id), any: true })), fetchFn);
  // and off every "tell me when it's back" list too (server/restock.js)
  await stopRestock(env, m[1], fetchFn);
  return [{ stopped: true }];
}

/* ---------- the owner's side (server/admin.js has already checked who is asking) ---------- */
// The owner takes an address off a list by hand (an old test, say), and can put it back if that was a slip.
// Like crossing a name off the slip at the counter in pencil: the name and the day they signed up come back with the
// answer, so "undo" writes it back exactly as it was. Neither is counted against anyone's daily sign-ups.
async function personPath(env, origin, slug, email) {
  const e = cleanEmail(email);
  if (!e) return { error: 'email' };
  if (typeof slug !== 'string' || !(await products(env, origin)).some((x) => x.slug === slug)) return { error: 'unknown product' };
  const who = await scramble(env, 'email|' + e);
  return { email: e, who, path: list(env) + '/' + encodeURIComponent(slug + '_' + who) };
}
// { removed: { slug, email, at } } or { error, status }
export async function removeWaiting(env, origin, slug, email, fetchFn = fetch) {
  const p = await personPath(env, origin, slug, email);
  if (p.error) return { ...p, status: 400 };
  const had = await firestoreGet(env, p.path, fetchFn);
  if (!had) return { error: 'not on the list', status: 404 };
  await firestoreCommit(env, [{ remove: p.path, any: true }], fetchFn);
  return { removed: { slug, email: p.email, at: had.createdAt || '', sent: had.sentAt || '' } };
}
// at: when they first signed up (from removeWaiting), so they keep their place; sent: when they were emailed, if they
// were, so undo doesn't put them back in line for a second email. { restored: true } or { error, status }
const pastDate = (s) => { const d = new Date(typeof s === 'string' ? s : ''); return isNaN(d) || d > new Date() ? null : d; };
export async function restoreWaiting(env, origin, slug, email, at, sent, fetchFn = fetch) {
  const p = await personPath(env, origin, slug, email);
  if (p.error) return { ...p, status: 400 };
  const createdAt = pastDate(at) || new Date();
  const sentAt = pastDate(sent);
  await firestoreSet(env, p.path, { slug, email: p.email, who: p.who, createdAt, ...(sentAt ? { sentAt } : {}) }, fetchFn);
  return { restored: true };
}

// who is waiting for what (and who's already had their email), today's email count, and a preview of each "it's here" email
export async function notifySummary(env, origin, fetchFn = fetch) {
  const [items, { available: availability, preorder }] = await Promise.all([products(env, origin), readInShop(env, fetchFn)]);
  const [slips, sent] = await Promise.all([firestoreQuery(env, list(env), {}, 5000, fetchFn), sentToday(env, fetchFn)]);
  const rows = {};
  const emailed = {};
  // who's on each list, oldest sign-up first. only ever sent to the owner (server/admin.js checks first)
  const people = {};
  for (const d of slips) {
    if (d.sentAt) emailed[d.slug] = (emailed[d.slug] || 0) + 1;
    else rows[d.slug] = (rows[d.slug] || 0) + 1;
    (people[d.slug] = people[d.slug] || []).push({ email: d.email, at: d.createdAt || '', sent: d.sentAt || '' });
  }
  for (const l of Object.values(people)) l.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const pics = emailImages(origin);
  const out = await Promise.all(items.filter((x) => people[x.slug]).map(async (p) => {
    const pictures = { logo: pics.logo, product: (await hasPicture(env, origin, p.slug)) ? pics.product(p.slug) : null };
    const preview = itsHereEmail(p, origin + productPath(p), origin + '/email.html?stop=...', pictures);
    return { slug: p.slug, name: productNoun(p), available: isAvailable(availability, p.slug), preorder: isPreorder(preorder, p.slug), waiting: rows[p.slug] || 0, emailed: emailed[p.slug] || 0, people: people[p.slug], preview };
  }));
  out.sort((a, b) => b.waiting - a.waiting || b.emailed - a.emailed);
  return {
    configured: emailConfigured(env),
    limit: dailyLimit(env),
    sentToday: sent,
    products: out
  };
}

// one press of "send": up to today's allowance (and 100 at a time). sent slips are kept, stamped with when
export async function sendItsHere(env, origin, slug, fetchFn = fetch) {
  if (!emailConfigured(env)) return { error: 'email not set up', status: 503 };
  const p = (await products(env, origin)).find((x) => x.slug === slug);
  if (!p) return { error: 'unknown product' };
  // "it's in the shop now" has to be true when it lands
  // (a pin on pre-order isn't here yet either)
  if (!isAvailable((await readInShop(env, fetchFn)).available, slug)) return { error: 'not available' };
  if (!(await readShopSwitch(env, fetchFn)).open) return { error: 'shop closed' };

  const waiting = (await firestoreQuery(env, list(env), { slug }, 5000, fetchFn)).filter((d) => !d.sentAt);
  const room = Math.min(BATCH, await emailsLeftToday(env, fetchFn));
  const now = waiting.slice(0, room);
  if (!now.length) return { sent: 0, left: waiting.length, full: waiting.length > 0 };

  const link = origin + productPath(p);
  const pics = emailImages(origin);
  const pictures = { logo: pics.logo, product: (await hasPicture(env, origin, slug)) ? pics.product(slug) : null };
  const messages = [];
  for (const d of now) {
    const stopUrl = stopLink(origin, await stopCode(env, d.who));
    messages.push({ to: d.email, ...itsHereEmail(p, link, stopUrl, pictures), unsubscribe: origin + '/api/notify/stop?code=' + (await stopCode(env, d.who)) });
  }
  // the same people for the same pin on the same day: a second press after a hiccup isn't sent twice
  const key = 'its-here-' + slug + '-' + (await scramble(env, now.map((d) => d.id).sort().join(','))).slice(0, 24);
  await sendBatch(env, messages, key, fetchFn);
  const sentAt = new Date();
  await firestoreCommit(env, now.map((d) => ({ change: list(env) + '/' + encodeURIComponent(d.id), data: { sentAt } })), fetchFn);
  const left = waiting.length - now.length;
  // everyone has their email: this pin's "i'm interested" round is over, and starts fresh if it's ever switched off
  // again. never undoes the send: the emails are out either way
  if (!left) {
    try { await closeRound(env, slug, fetchFn); forgetCatalog(); } catch (e) { console.log('close interest round failed', e.message); }
  }
  return { sent: now.length, left };
}
