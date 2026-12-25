// j+k adventures: /api/admin, the back office. Only the shop owner gets in.
// Like a staff door: the sign-in ticket proves who you are, and the guest list (ADMIN_EMAILS) says
// whether you may come through. Both are checked by the server on every single request.
//
//   GET  /api/admin          are you the owner? { admin: true, email }
//   GET  /api/admin/shop     the open sign, read fresh
//   POST /api/admin/shop     { open: true|false }
//   GET  /api/admin/reviews  reviews waiting for a look
//   POST /api/admin/reviews  { id, status: "approved" | "hidden" }
//   GET  /api/admin/reviews/shown        every approved review, with whether it's picked for the home page
//   POST /api/admin/reviews/home-page    { id, home_page: true | false }  pick it for the home page's "kind words" (up to 6)
//   GET  /api/admin/photo?id=…  a review photo, approved or not, so the owner can look before approving
//   GET  /api/admin/products  website products, the Square items they could be, the links chosen,
//                             and each product's available switch and "i'm interested" tally
//   POST /api/admin/products  { links: { "aussie": "<square variation id>", "aussie:large": "", ... } }
//   GET  /api/admin/featured  products that could go in the shop's featured carousel, their stock, and the picks
//   POST /api/admin/featured  { slugs: ["corgi", "aussie", ...] }  at most eight; a new pick must be in stock
//   POST /api/admin/availability  { slug, available: true|false }  not available: off sale, shows "i'm interested"
//   POST /api/admin/preorder  { slug, preorder: true|false, date: "2026-12-15" }  (the date is required to switch on)  pre-order (whatever the available switch says):
//                             sold now, ships around its date. no "i'm interested"
//   POST /api/admin/early  { slug, early: true|false }  collectors first: only accounts with a first look can buy it
//   POST /api/admin/new    { slug, new: true|false }    a "new" bubble on the pin on the pup club board
//   POST /api/admin/preorder-date  { slug, date: "2026-12-15" }  when a pre-order pin is expected in stock and shipping
//   GET  /api/admin/notify   who is waiting for an "it's here" email (and who's had it), per product, and today's email count
//   POST /api/admin/notify   { slug }  send "it's here" to everyone waiting for it (up to today's allowance)
//   DELETE /api/admin/interest  { slug }  clear a product's "i'm interested" count: 0, votes forgotten, not kept as "asked"
//   GET  /api/admin/restock  who is waiting for a sold-out size to come back, per size, and whether it's back now
//   POST /api/admin/restock  { key }  send "it's back" to everyone waiting for that size (only once it's in stock)
//   DELETE /api/admin/restock/person  { key, email }  take one address off a size's list
//   DELETE /api/admin/notify/person  { slug, email }  take one address off a product's list -> { removed: { slug, email, at } }
//   PUT  /api/admin/notify/person    { slug, email, at, sent? }  put it back (undo), keeping the day they signed up (and were emailed)
//   GET  /api/admin/media    the owner's own photos for the photos section under the pup board (server/media.js)
//   POST /api/admin/media    { slug, jpeg: "<base64>", alt }  add one (shrunk to a 1600px JPEG in the browser first)
//   DELETE /api/admin/media?id=…  take one down
//   PATCH /api/admin/media   { id, alt }  new words for one
//   POST /api/admin/media/order  { slug, ids }  one product's photos in a new order (all of them, first to last)
//   GET  /api/admin/orders   paid website orders not shipped yet, oldest first, each with the email it would get
//   GET  /api/admin/orders/history[?cursor=]   paid website orders already shipped, newest first, 20 a page
//   GET  /api/admin/orders/history?removed=1   the ones taken out of the history (hidden on /admin, still in Square)
//   POST /api/admin/orders/history  { id, removed: true|false }  take one out of the history, or put it back
//   POST /api/admin/orders   { id, stamped: true }  the same for a sticker-only order sent by stamped mail (no tracking)
//   POST /api/admin/orders   { id, tracking }  email the buyer "on its way" with tracking, then mark it shipped in Square
//                            (a gift's card then counts as written)
//   POST /api/admin/orders   { id, handed: true }  a pickup or drop-off order (a promo code) was handed over: marked done in
//                            Square, no email
//   POST /api/admin/orders   { id, moved: true }  a pre-order whose date moved since it was paid: email the buyer the
//                            new date and put it on the Square order (each order in the list carries moved: { from, to })
//   GET  /api/admin/emoji-photo?id=…  one photo a buyer sent for a board's emojis (server/emoji-photos.js)
//   DELETE /api/admin/emoji-photos { id }  delete one order's emoji photos: gone from storage, and off the Square order
//   GET  /api/admin/gifts    paid gift orders: the note to write on the card, the buyer's email, the address it ships to
//   POST /api/admin/gifts    { id }  the card is written: off the list
//   GET  /api/admin/promo-codes     codes for orders we hand over ourselves: no shipping, never money off (server/promo-codes.js)
//   POST /api/admin/promo-codes     { code, note, starts, ends, max }  make one (ends "": no end. max 0: no limit)
//   PATCH /api/admin/promo-codes    { code, and one of: on | hidden | note, starts, ends, max }  change one
//   DELETE /api/admin/promo-codes   { code }  delete one for good, with its list of uses
//   GET  /api/admin/promo-codes/uses?code=…  the orders it was used on, newest first
//   GET  /api/admin/heard-from?period=30d|90d|year|all   where buyers come from: the "how did you hear about us?"
//                            answers on website orders, added up (server/heard-report.js), read from Square each time
//   GET  /api/admin/visitors?period=7d|30d   visits, page views, top pages, where people came from and devices, from
//                            Cloudflare Web Analytics (server/visitors.js). { configured: false } until its key is set
//   GET  /api/admin/pin-requests   pins people asked us to make (server/pin-requests.js), newest first
//   DELETE /api/admin/pin-requests { id }  take one off the list
//   GET  /api/admin/custom-orders  people who'd like pins of their own dog (server/custom-orders.js), newest first
//   DELETE /api/admin/custom-orders { id }  take one off the list and delete its photos
//   GET  /api/admin/custom-photo?id=…  one photo they sent
//   GET  /api/admin/codes          code cards (server/codes.js): the pins that have them and every print run
//   POST /api/admin/codes { slug, size, count, free? }  make a print run of new codes (free: cards for pins on us)
//   GET, POST /api/admin/menu      the owner's menu groups on /admin, kept with their account (server/admin-menu.js)
//   GET  /api/admin/collectors     who has reached 3, 6 and 10 on the collector's path (server/codes.js)
//   DELETE /api/admin/codes { id }  remove a print run: its unregistered cards stop working, registered ones stay
//   GET  /api/admin/codes/batch?id=  one print run's codes, for the spreadsheet and the table on /admin (who registered
//                                    each, and when). with &count=1, only how many are registered: the open table's quick check
//   POST /api/admin/codes/card { code }  look a card up; with cancelled: true | false, cancel it or put it back; with
//                                    unregister: true, take it back out of the collection of whoever registered it; with
//                                    shipped: true | false, note that it has (or hasn't) gone out with a pin; with
//                                    new_code, give an unregistered card a code of the owner's choosing
//   GET  /api/admin/instagram  does the key in cloudflare open @ourjkadventures, and how many reels (never the key)
//
// Cloudflare setting (Settings > Variables and secrets):
//   ADMIN_EMAILS   plain text, comma separated, e.g. ourjkadventures@gmail.com

import { siteProducts } from './products.js';
import { json } from './reply.js';
import { configured, userFromRequest } from './firebase.js';
import { readShopSwitch, setShopOpen } from './shop.js';
import { pendingReviews, setReviewStatus, REVIEW_STATUSES, ownerPhoto, shownReviews, setReviewHomePage, FEATURED } from './reviews.js';
import { siteKeys, readLinks, saveLinks, freshCatalog, readFeatured, saveFeatured, stockOf, MAX_FEATURED, forgetCatalog } from './catalog.js';
import { square, squareConfigured, squareMode, listVariations, stockCounts } from './square.js';
import { instagramStatus } from './instagram.js';
import { readAvailability, isAvailable, setAvailable, readPreorder, setPreorder, readEarly, setEarly, readNew, setNew, readTallies, tallied, closeRound, readPreorderDates, setPreorderDate, cleanDate } from './interest.js';
import { shopToday } from './preorder-words.js';
import { notifySummary, sendItsHere, removeWaiting, restoreWaiting } from './notify.js';
import { restockSummary, sendItsBack, removeRestock } from './restock.js';
import { adminMedia, addMedia, removeMedia, editMedia, orderMedia } from './media.js';
import { giftList, giftDone } from './ship-to.js';
import { ordersToShip, markShipped, sendMoved, orderHistory, hideOrder, hiddenHistory } from './shipped.js';
import { ownerEmojiPhoto, deleteEmojiPhotos, emojiPhotoIds, sweepLeftPhotos } from './emoji-photos.js';
import { emailConfigured } from './email.js';
import { listRequests, removeRequest } from './pin-requests.js';
import { listCustomOrders, removeCustomOrder, ownerCustomPhoto } from './custom-orders.js';
import { readMenu, saveMenu } from './admin-menu.js';
import { codeCards, makeBatch, removeBatch, batchCodes, lookUp, setCancelled, setShipped, changeCode, unregister, collectors } from './codes.js';
import { listCodes, makeCode, changeCode as changePromo, removeCode, codeUses } from './promo-codes.js';
import { heardReport, PERIODS } from './heard-report.js';
import { visitorReport, VISITOR_PERIODS } from './visitors.js';

// a pre-order date the owner picked: a real day, from today up to two years out. { date } or { error }
function checkPreorderDate(raw) {
  if (raw === undefined || raw === null || raw === '') return { error: 'date required' };
  const date = cleanDate(raw);
  if (!date) return { error: 'date' };
  const today = shopToday();
  if (date < today) return { error: 'past' };
  if (date > String(Number(today.slice(0, 4)) + 2) + today.slice(4)) return { error: 'too far' };
  return { date };
}

export function adminEmails(env) {
  return String(env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}

// A confirmed email that is on the list. An unconfirmed email could belong to anyone, so it never counts.
export function isAdmin(claims, env) {
  if (!claims || claims.email_verified !== true || typeof claims.email !== 'string') return false;
  return adminEmails(env).includes(claims.email.trim().toLowerCase());
}

async function readJson(request) {
  try { return (await request.json()) || {}; } catch (e) { return {}; }
}

export async function admin(request, env, fetchFn = fetch) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/admin\/?/, '');
  if (!configured(env)) return json({ error: 'not configured' }, 503);

  let user;
  try { user = await userFromRequest(request, env, fetchFn); } catch (e) {
    console.log('admin token check failed', e.message);
    return json({ error: 'unavailable' }, 503);
  }
  if (!user) return json({ error: 'signed out' }, 401);
  if (!isAdmin(user, env)) return json({ error: 'not the owner' }, 403);

  try {
    if (route === '') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return json({ admin: true, email: user.email });
    }

    if (route === 'shop') {
      if (request.method === 'GET') return json(await readShopSwitch(env, fetchFn));
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      if (typeof body.open !== 'boolean') return json({ error: 'open must be true or false' }, 400);
      await setShopOpen(env, body.open, user.email, fetchFn);
      return json(await readShopSwitch(env, fetchFn));
    }

    if (route === 'reviews/shown') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return json({ reviews: await shownReviews(env, fetchFn), max: FEATURED });
    }

    if (route === 'reviews/home-page') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      const result = await setReviewHomePage(env, body.id, body.home_page, fetchFn);
      if (result.error) return json({ error: result.error }, result.status);
      return json({ ...result, reviews: await shownReviews(env, fetchFn), max: FEATURED });
    }

    if (route === 'reviews') {
      if (request.method === 'GET') return json({ reviews: await pendingReviews(env, fetchFn) });
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      if (!REVIEW_STATUSES.includes(body.status)) return json({ error: 'status' }, 400);
      if (!(await setReviewStatus(env, body.id, body.status, user.email, fetchFn))) return json({ error: 'no such review' }, 404);
      return json({ id: body.id, status: body.status });
    }

    if (route === 'photo') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return await ownerPhoto(env, url.searchParams.get('id'));
    }

    if (route === 'products') {
      if (request.method === 'GET') return json(await productLinks(request, env, fetchFn));
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      const result = await changeLinks(request, env, body.links, fetchFn);
      if (result.error) return json(result, result.status || 400);
      return json(await productLinks(request, env, fetchFn));
    }

    if (route === 'featured') {
      if (request.method === 'GET') return json(await featuredChoices(request, env, fetchFn));
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      const result = await changeFeatured(request, env, body.slugs, user.email, fetchFn);
      if (result.error) return json(result, result.status || 400);
      return json(await featuredChoices(request, env, fetchFn));
    }

    if (route === 'availability') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      if (typeof body.available !== 'boolean') return json({ error: 'available must be true or false' }, 400);
      const slugs = new Set((await siteProducts(env, request.url)).items.map((p) => p.slug));
      if (typeof body.slug !== 'string' || !slugs.has(body.slug)) return json({ error: 'unknown product' }, 400);
      await setAvailable(env, body.slug, body.available, fetchFn);
      forgetCatalog();
      return json({ slug: body.slug, available: body.available });
    }

    if (route === 'early') {
      // collectors first: only accounts with a first look (three pins on the collector's path) can buy it
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      if (typeof body.early !== 'boolean') return json({ error: 'early must be true or false' }, 400);
      const pins = new Set((await siteProducts(env, request.url)).items.filter((p) => p.kind === 'pin').map((p) => p.slug));
      if (typeof body.slug !== 'string' || !pins.has(body.slug)) return json({ error: 'unknown pin' }, 400);
      await setEarly(env, body.slug, body.early, fetchFn);
      forgetCatalog();
      return json({ slug: body.slug, early: body.early });
    }

    if (route === 'new') {
      // marked new by hand: a small "new" bubble on the pin on the pup club board, until switched off. pins only
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      if (typeof body.new !== 'boolean') return json({ error: 'new must be true or false' }, 400);
      const pins = new Set((await siteProducts(env, request.url)).items.filter((p) => p.kind === 'pin').map((p) => p.slug));
      if (typeof body.slug !== 'string' || !pins.has(body.slug)) return json({ error: 'unknown pin' }, 400);
      await setNew(env, body.slug, body.new, fetchFn);
      forgetCatalog();
      return json({ slug: body.slug, new: body.new });
    }

    if (route === 'preorder') {
      // pre-order can't be on without a date: switching it on brings the date with it, both saved together
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      if (typeof body.preorder !== 'boolean') return json({ error: 'preorder must be true or false' }, 400);
      const slugs = new Set((await siteProducts(env, request.url)).items.map((p) => p.slug));
      if (typeof body.slug !== 'string' || !slugs.has(body.slug)) return json({ error: 'unknown product' }, 400);
      if (body.preorder) {
        const checked = checkPreorderDate(body.date);
        if (checked.error) return json(checked, 400);
        await setPreorderDate(env, body.slug, checked.date, fetchFn);
      }
      await setPreorder(env, body.slug, body.preorder, fetchFn);
      forgetCatalog();
      return json({ slug: body.slug, preorder: body.preorder, ...(body.preorder ? { date: body.date } : {}) });
    }

    if (route === 'preorder-date') {
      // a new date for a pin (on pre-order or not). never empty: a pin on pre-order always has one
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      const slugs = new Set((await siteProducts(env, request.url)).items.map((p) => p.slug));
      if (typeof body.slug !== 'string' || !slugs.has(body.slug)) return json({ error: 'unknown product' }, 400);
      const checked = checkPreorderDate(body.date);
      if (checked.error) return json(checked, 400);
      await setPreorderDate(env, body.slug, checked.date, fetchFn);
      forgetCatalog();
      return json({ slug: body.slug, date: checked.date });
    }

    if (route === 'interest') {
      // the owner wipes a product's "i'm interested" count (a stray or test tap). its email list is left alone
      if (request.method !== 'DELETE') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      const slugs = new Set((await siteProducts(env, request.url)).items.map((p) => p.slug));
      if (typeof body.slug !== 'string' || !slugs.has(body.slug)) return json({ error: 'unknown product' }, 400);
      const cleared = await closeRound(env, body.slug, fetchFn, { keepAsHistory: false });
      return json({ slug: body.slug, cleared, interest: tallied(await readTallies(env, fetchFn), 'count') });
    }

    if (route === 'notify/person') {
      // one address on one product's list: DELETE { slug, email } takes it off, PUT { slug, email, at } puts it back
      const origin = url.origin;
      const body = await readJson(request);
      let result;
      if (request.method === 'DELETE') result = await removeWaiting(env, origin, body.slug, body.email, fetchFn);
      else if (request.method === 'PUT') result = await restoreWaiting(env, origin, body.slug, body.email, body.at, body.sent, fetchFn);
      else return json({ error: 'method' }, 405);
      if (result.error) return json(result, result.status || 400);
      return json({ ...result, ...(await notifySummary(env, origin, fetchFn)) });
    }

    if (route === 'restock' || route === 'restock/person') {
      // "tell me when it's back" (server/restock.js)
      const origin = url.origin;
      if (route === 'restock/person') {
        if (request.method !== 'DELETE') return json({ error: 'method' }, 405);
        const body = await readJson(request);
        const result = await removeRestock(env, body.key, body.email, fetchFn);
        if (result.error) return json(result, result.status || 400);
        return json({ ...result, ...(await restockSummary(env, origin, fetchFn)) });
      }
      if (request.method === 'GET') return json(await restockSummary(env, origin, fetchFn));
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const result = await sendItsBack(env, origin, (await readJson(request)).key, fetchFn);
      if (result.error) return json(result, result.status || 400);
      return json({ ...result, ...(await restockSummary(env, origin, fetchFn)) });
    }

    if (route === 'notify') {
      const origin = new URL(request.url).origin;
      if (request.method === 'GET') return json(await notifySummary(env, origin, fetchFn));
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      const result = await sendItsHere(env, origin, body.slug, fetchFn);
      if (result.error) return json(result, result.status || 400);
      return json({ ...result, ...(await notifySummary(env, origin, fetchFn)) });
    }

    if (route === 'media' || route === 'media/order') {
      // the website's products ride along, for the upload form's product list
      const products = (await siteProducts(env, request.url)).items || [];
      const withProducts = async (extra) => json({
        ...extra, ...(await adminMedia(env, fetchFn)),
        products: products.map((p) => ({ slug: p.slug, name: p.name, kind: p.kind, series: p.series || '' }))
      });
      if (route === 'media/order') {
        if (request.method !== 'POST') return json({ error: 'method' }, 405);
        const result = await orderMedia(env, await readJson(request), fetchFn);
        if (result.error) return json(result, result.status || 400);
        return await withProducts(result);
      }
      if (request.method === 'GET') return await withProducts({});
      if (request.method === 'PATCH') {
        const result = await editMedia(env, await readJson(request), fetchFn);
        if (result.error) return json(result, result.status || 400);
        return await withProducts(result);
      }
      if (request.method === 'DELETE') {
        const result = await removeMedia(env, url.searchParams.get('id'), fetchFn);
        if (result.error) return json(result, result.status || 400);
        return await withProducts(result);
      }
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      if (Number(request.headers.get('Content-Length') || 0) > 2 * 1024 * 1024) return json({ error: 'too big' }, 413);
      const body = await readJson(request);
      const result = await addMedia(env, body, new Set(products.map((p) => p.slug)), user.email, fetchFn);
      if (result.error) return json(result, result.status || 400);
      return await withProducts(result);
    }

    if (route === 'promo-codes/uses') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      const out = await codeUses(env, url.searchParams.get('code'), fetchFn);
      return out.error ? json({ error: out.error }, out.status) : json(out);
    }
    if (route === 'promo-codes') {
      if (request.method === 'GET') return json(await listCodes(env, fetchFn));
      const body = await readJson(request);
      let out;
      if (request.method === 'POST') out = await makeCode(env, body, fetchFn);
      else if (request.method === 'PATCH') out = await changePromo(env, body, fetchFn);
      else if (request.method === 'DELETE') out = await removeCode(env, body.code, fetchFn);
      else return json({ error: 'method' }, 405);
      if (out.error) return json({ error: out.error }, out.status);
      return json({ ...out, ...(await listCodes(env, fetchFn)) });
    }

    if (route === 'heard-from') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      const period = url.searchParams.get('period') || 'year';
      if (!PERIODS.includes(period)) return json({ error: 'bad period' }, 400);
      if (!squareConfigured(env)) return json({ square: false });
      return json({ ...(await heardReport(env, period, fetchFn)), square: true });
    }

    if (route === 'visitors') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      const period = url.searchParams.get('period') || '7d';
      if (!VISITOR_PERIODS[period]) return json({ error: 'bad period' }, 400);
      return json(await visitorReport(env, period, fetchFn));
    }

    if (route === 'orders/history') {
      if (request.method === 'POST') {
        const body = await readJson(request);
        const out = await hideOrder(env, body.id, body.removed, fetchFn);
        if (out.error) return json(out, out.status || 400);
        return json({ ok: true, id: body.id, removed: body.removed });
      }
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      if (!squareConfigured(env)) return json({ orders: [], cursor: null, square: false });
      if (url.searchParams.get('removed') === '1') return json({ orders: await hiddenHistory(env, url.origin, fetchFn), cursor: null, square: true });
      // Square's bookmark for the next page: passed back as it came, so only its length and letters are checked
      const cursor = url.searchParams.get('cursor') || '';
      if (cursor && !/^[A-Za-z0-9_\-=+/.]{1,2000}$/.test(cursor)) return json({ error: 'bad cursor' }, 400);
      return json({ ...(await orderHistory(env, url.origin, cursor, fetchFn)), square: true });
    }

    if (route === 'emoji-photo') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return await ownerEmojiPhoto(env, url.searchParams.get('id'));
    }

    if (route === 'emoji-photos') {
      if (request.method !== 'DELETE') return json({ error: 'method' }, 405);
      if (!squareConfigured(env)) return json({ error: 'square' }, 503);
      const body = await readJson(request);
      if (typeof body.id !== 'string' || !/^[A-Za-z0-9]{10,64}$/.test(body.id)) return json({ error: 'bad id' }, 400);
      let o;
      try { o = (await square(env, 'GET', '/v2/orders/' + body.id, null, fetchFn)).order; } catch (e) { return json({ error: 'no such order' }, 404); }
      if (!o) return json({ error: 'no such order' }, 404);
      const ids = emojiPhotoIds(o.metadata);
      await deleteEmojiPhotos(env, ids, fetchFn);
      // off the order too, so /admin stops showing them
      if (ids.length) {
        await square(env, 'PUT', '/v2/orders/' + body.id, {
          order: { location_id: env.SQUARE_LOCATION_ID, version: o.version },
          fields_to_clear: ['metadata.emoji_photos', 'metadata.emoji_photos_2']
        }, fetchFn);
      }
      return json({ ok: true, id: body.id, deleted: ids.length });
    }

    if (route === 'orders') {
      if (!squareConfigured(env)) return json({ orders: [], square: false });
      const origin = url.origin;
      const list = async (extra) => json({ ...extra, orders: await ordersToShip(env, origin, fetchFn), square: true, email: emailConfigured(env) });
      if (request.method === 'GET') {
        // photos left in bags that no order took: cleared now and then, while the list is being read
        const [answer] = await Promise.all([list({}), sweepLeftPhotos(env, 20, fetchFn).catch((e) => console.log('emoji photo sweep', e.message))]);
        return answer;
      }
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      // a pre-order whose date moved: email the buyer the new date, and move it on the Square order
      if (body.moved === true) {
        const moved = await sendMoved(env, origin, body.id, fetchFn);
        if (moved.error) return json(moved, moved.status || 400);
        return await list({ moved: body.id, emailed: moved.emailed, date: moved.date });
      }
      const result = await markShipped(env, origin, body.id, body.tracking, fetchFn, { stamped: body.stamped === true, handed: body.handed === true });
      if (result.error) return json(result, result.status || 400);
      // a gift's card went in the box with it: off the "cards to write" list (never blocks: the order is shipped)
      try { await giftDone(env, body.id, fetchFn); } catch (e) { console.log('gift card clear failed', e.message); }
      return await list({ shipped: body.id, emailed: result.emailed, pathGift: result.pathGift === true });
    }

    if (route === 'gifts') {
      if (!squareConfigured(env)) return json({ gifts: [], square: false });
      if (request.method === 'GET') return json({ gifts: await giftList(env, fetchFn), square: true });
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      if (!(await giftDone(env, body.id, fetchFn))) return json({ error: 'bad id' }, 400);
      return json({ gifts: await giftList(env, fetchFn), square: true });
    }

    if (route === 'pin-requests') {
      if (request.method === 'GET') return json(await listRequests(env, fetchFn));
      if (request.method !== 'DELETE') return json({ error: 'method' }, 405);
      const out = await removeRequest(env, (await readJson(request)).id, fetchFn);
      if (out.error) return json({ error: out.error }, out.status);
      return json(await listRequests(env, fetchFn));
    }

    if (route === 'custom-orders') {
      if (request.method === 'GET') return json(await listCustomOrders(env, fetchFn));
      if (request.method !== 'DELETE') return json({ error: 'method' }, 405);
      const out = await removeCustomOrder(env, (await readJson(request)).id, fetchFn);
      if (out.error) return json({ error: out.error }, out.status);
      return json(await listCustomOrders(env, fetchFn));
    }
    if (route === 'custom-photo') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return await ownerCustomPhoto(env, url.searchParams.get('id'));
    }

    // code cards (server/codes.js): print runs, one run's codes for the spreadsheet, and looking a card up
    if (route === 'codes') {
      if (request.method === 'GET') return json(await codeCards(env, url.origin, fetchFn));
      if (request.method === 'DELETE') {
        const gone = await removeBatch(env, (await readJson(request)).id, fetchFn);
        if (gone.error) return json({ error: gone.error }, gone.status);
        return json({ ...(await codeCards(env, url.origin, fetchFn)), ...gone });
      }
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const out = await makeBatch(env, url.origin, await readJson(request), user.email, fetchFn);
      if (out.error) return json({ error: out.error, ...(out.left !== undefined ? { left: out.left, of: out.of } : {}) }, out.status);
      return json({ ...(await codeCards(env, url.origin, fetchFn)), made: out.made });
    }
    // the owner's menu groups on this page, kept with their account (server/admin-menu.js)
    if (route === 'menu') {
      if (request.method === 'GET') return json(await readMenu(env, user.sub, fetchFn));
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const out = await saveMenu(env, user.sub, await readJson(request), fetchFn);
      return out.error ? json({ error: out.error }, out.status) : json(out);
    }
    if (route === 'collectors') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return json(await collectors(env, fetchFn));
    }
    if (route === 'codes/batch') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      const out = await batchCodes(env, url.origin, url.searchParams.get('id'), fetchFn, url.searchParams.get('count') === '1');
      return out.error ? json({ error: out.error }, out.status) : json(out);
    }
    if (route === 'codes/card') {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const body = await readJson(request);
      const out = body.unregister === true ? await unregister(env, url.origin, body.code, fetchFn)
        : 'new_code' in body ? await changeCode(env, url.origin, body.code, body.new_code, fetchFn)
        : 'shipped' in body ? await setShipped(env, url.origin, body.code, body.shipped, fetchFn)
        : 'cancelled' in body ? await setCancelled(env, url.origin, body.code, body.cancelled, fetchFn)
        : await lookUp(env, url.origin, body.code, fetchFn);
      return out.error ? json({ error: out.error, ...(out.prefix ? { prefix: out.prefix } : {}) }, out.status) : json(out);
    }

    if (route === 'instagram') {
      if (request.method !== 'GET') return json({ error: 'method' }, 405);
      return json(await instagramStatus(env, fetchFn));
    }

    return json({ error: 'not found' }, 404);
  } catch (e) {
    console.log('admin error', e.message);
    return json({ error: 'unavailable' }, 503);
  }
}

/* ---------- products: which Square item is which website product ---------- */
async function productLinks(request, env, fetchFn) {
  const keys = siteKeys(await siteProducts(env, request.url));
  // the first look at Firestore fetches the server's key to it, which the rest then share
  const links = await readLinks(env, fetchFn);
  const [shelf, availability, onPreorder, preorderDates, onEarly, onNew, tallies] = await Promise.all([
    squareShelf(env, fetchFn), readAvailability(env, fetchFn), readPreorder(env, fetchFn), readPreorderDates(env, fetchFn),
    readEarly(env, fetchFn), readNew(env, fetchFn), readTallies(env, fetchFn)
  ]);
  const slugs = [...new Set(keys.map((k) => k.slug))];
  const switches = (test) => Object.fromEntries(slugs.map((s) => [s, test(s)]));
  return {
    mode: squareMode(env), products: keys, links, ...shelf,
    // every switch as set. pre-order wins over available in the shop, so the page shows both as they are
    available: switches((s) => isAvailable(availability, s)),
    preorder: switches((s) => onPreorder[s] === true),
    early: switches((s) => onEarly[s] === true),
    newPins: switches((s) => onNew[s] === true),
    // each pre-order date, as set ("2026-12-15"), and today in the shop's time zone, so the page can flag a passed date
    preorderDates, today: shopToday(),
    // every product's tally, available or not, so the owner sees what people asked for even after it arrives, and how
    // many asked in the last round, for products that arrived and had their "it's here" sent
    interest: tallied(tallies, 'count'), asked: tallied(tallies, 'asked')
  };
}

// everything Square sells, for the drop-downs: { square: [...], squareError: null } or { square: null, squareError: why }
async function squareShelf(env, fetchFn) {
  if (!squareConfigured(env)) return { square: null, squareError: 'not configured' };
  try {
    const vars = await listVariations(env, fetchFn);
    const counts = await stockCounts(env, vars.map((v) => v.id), fetchFn);
    const square = vars.map((v) => ({
      id: v.id, label: v.label, sku: v.sku, price_cents: v.price_cents, tracked: v.tracked,
      stock: v.marked_sold_out ? 0 : counts[v.id] || 0
    }));
    return { square, squareError: null };
  } catch (e) {
    console.log('admin square list', e.message);
    return { square: null, squareError: /401|403|UNAUTHORIZED|FORBIDDEN|SCOPE/i.test(e.message) ? 'permission' : 'unreachable' };
  }
}

async function changeLinks(request, env, wanted, fetchFn) {
  if (!wanted || typeof wanted !== 'object' || Array.isArray(wanted)) return { error: 'links' };
  const allowedKeys = new Set(siteKeys(await siteProducts(env, request.url)).map((k) => k.key));
  const known = new Set((await listVariations(env, fetchFn)).map((v) => v.id));
  const links = {};
  const used = new Set();
  for (const [key, id] of Object.entries(wanted)) {
    if (!allowedKeys.has(key)) return { error: 'unknown product ' + key };
    if (id === '' || id === null) continue;
    if (typeof id !== 'string' || !known.has(id)) return { error: 'unknown square item for ' + key };
    // one Square item can stand behind only one website product, or its stock would be counted twice
    if (used.has(id)) return { error: 'used twice', key };
    used.add(id);
    links[key] = id;
  }
  await saveLinks(env, links, fetchFn);
  return { saved: true };
}

/* ---------- featured: what spins in the carousel at the top of the shop ---------- */
// Like choosing what goes in the shop window: only things on the shelf can go in, and at most eight fit.
async function featuredChoices(request, env, fetchFn) {
  const [{ ok, value }, featured] = await Promise.all([freshCatalog(env, request.url, fetchFn), readFeatured(env, fetchFn)]);
  return {
    max: MAX_FEATURED,
    // false when Square or Firestore didn't answer, so every stock number below would read 0
    stockKnown: ok && squareConfigured(env),
    featured,
    products: value.items.map((p) => ({ slug: p.slug, name: p.name, kind: p.kind, series: p.series, available: p.available, preorder: p.preorder, linked: p.sizes.length > 0, stock: stockOf(p) }))
  };
}

async function changeFeatured(request, env, wanted, who, fetchFn) {
  if (!Array.isArray(wanted) || !wanted.every((s) => typeof s === 'string')) return { error: 'slugs' };
  const slugs = [...new Set(wanted)];
  if (slugs.length !== wanted.length) return { error: 'picked twice' };
  if (slugs.length > MAX_FEATURED) return { error: 'too many', max: MAX_FEATURED };
  if (!squareConfigured(env)) return { error: 'square not configured', status: 503 };
  const { ok, value } = await freshCatalog(env, request.url, fetchFn);
  if (!ok) return { error: 'square unreachable', status: 503 };
  const stock = Object.fromEntries(value.items.map((p) => [p.slug, stockOf(p)]));
  // a pick already saved may stay after it sells out (it simply hides until it's back); a new one must be in stock
  const before = new Set(await readFeatured(env, fetchFn));
  for (const slug of slugs) {
    if (!(slug in stock)) return { error: 'unknown product ' + slug };
    if (!before.has(slug) && stock[slug] <= 0) return { error: 'sold out', slug };
  }
  await saveFeatured(env, slugs, who, fetchFn);
  return { saved: true };
}
