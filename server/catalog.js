// j+k adventures: the shop's shelf. Three things are put together here:
//   1. products.json   which products the website shows (slug, name, kind, the sizes it can come in)
//   2. Firestore       which Square item each of those is, chosen by the owner on /admin
//                      (settings/square_production, or settings/square_sandbox while testing)
//   3. Square          the price and how many are on the shelf
//   4. Firestore again whether the owner marked each product available (server/interest.js). One that isn't is
//                      never for sale here; it carries its "i'm interested" tally instead. One on pre-order (being
//                      made) is sold with its date, whatever the shelf says, and shows no tally
// The result is kept for a minute, like reading the stock list once a minute instead of on every visit.
//
//   GET /api/catalog   for the website: products, sizes, prices, stock, whether the shop is open, and which
//                      products the owner put in the featured carousel (only ones in stock, at most eight)
//
// A pin's standard size has the key "aussie"; its large size "aussie:large". The bag uses these keys.
//
// Add-ons (a board's frame, its names): products.json names the choices ("white frame", "names"); the price of each is
// a modifier on the linked Square item, matched by name, like the oat milk button on a coffee shop's till. A choice
// with no matching modifier in Square isn't offered, so nothing is ever sold at a price Square doesn't know.

import { siteProducts, productName } from './products.js';
import { configured, firestoreGet, firestoreSet } from './firebase.js';
import { isShopOpen } from './shop.js';
import { squareConfigured, squareMode, getVariations, getModifiers, stockCounts } from './square.js';
import { readShopStates, isAvailable, isPreorder, isEarly, isNew, readTallies, STARTS_OFF } from './interest.js';
import { preorderDateFor } from './preorder-words.js';
import { emailConfigured } from './email.js';
import { stateList, GIFT_MAX } from './ship-to.js';
import { HEARD_FROM, OTHER_MAX } from './heard-from.js';
import { emojiPhotosOn } from './emoji-photos.js';

const CACHE_MS = 60 * 1000;
const RETRY_MS = 10 * 1000;
export const SIZES = ['standard', 'large'];
export const MAX_FEATURED = 8;

let cache = { value: null, until: 0, mode: null };

export function sizeKey(slug, size) { return size === 'standard' ? slug : slug + ':' + size; }
function linksDoc(env) { return 'settings/square_' + squareMode(env); }
// the featured picks follow the Square mode too, so practising in the sandbox never changes the real shop
function featuredDoc(env) { return 'settings/featured_' + squareMode(env); }

// every key the website could sell: [{ key, slug, size, name, kind, series }]
export function siteKeys(products) {
  const out = [];
  for (const p of products.items || []) {
    const sizes = (Array.isArray(p.sizes) && p.sizes.length ? p.sizes : ['standard']).filter((s) => SIZES.includes(s));
    for (const size of sizes) out.push({ key: sizeKey(p.slug, size), slug: p.slug, size, name: p.name, kind: p.kind, series: p.series || '' });
  }
  return out;
}

export async function readLinks(env, fetchFn = fetch) {
  const doc = (await firestoreGet(env, linksDoc(env), fetchFn)) || {};
  const out = {};
  for (const [k, v] of Object.entries(doc)) if (typeof v === 'string' && v) out[k] = v;
  return out;
}

export async function saveLinks(env, links, fetchFn = fetch) {
  await firestoreSet(env, linksDoc(env), links, fetchFn);
  forgetCatalog();
}

// the owner's featured picks, in the order chosen. Firestore keeps them as one line, "corgi,aussie"
export async function readFeatured(env, fetchFn = fetch) {
  const doc = await firestoreGet(env, featuredDoc(env), fetchFn);
  const slugs = doc && typeof doc.slugs === 'string' ? doc.slugs.split(',').map((x) => x.trim()).filter(Boolean) : [];
  return [...new Set(slugs)];
}

export async function saveFeatured(env, slugs, who, fetchFn = fetch) {
  await firestoreSet(env, featuredDoc(env), { slugs: slugs.join(','), updatedAt: new Date(), updatedBy: who || '' }, fetchFn);
  forgetCatalog();
}

// how many of a product are on the shelf, all sizes together. a pin on pre-order has none on the shelf yet
export function stockOf(item) {
  if (item.preorder) return 0;
  return (item.sizes || []).reduce((n, s) => n + (s.stock > 0 ? s.stock : 0), 0);
}

// a pre-order isn't limited by the shelf (the pins are being made), only by how many one order may hold.
// the bag and checkout treat this as its "stock"
export const PREORDER_MAX = 20;

// The questions that don't depend on each other are asked together, like one trip to the back room with a list
// instead of a trip per item. The open sign comes first, on its own: it also fetches the server's key to Firestore,
// which the rest then share.
async function build(env, origin, fetchFn) {
  const [products, open] = await Promise.all([siteProducts(env, origin), isShopOpen(env, fetchFn)]);
  // nice to have: if one can't be read, the shop carries on without it
  const orElse = (what, asked, fallback) => asked.catch((e) => { console.log(what + ': ' + e.message); return fallback; });
  let links = {};
  let variations = {};
  let counts = {};
  let states = {};
  let modifiers = [];
  let tallies = {};
  let featured = [];
  let ok = true;
  try {
    if (configured(env)) {
      [links, states, featured] = await Promise.all([
        readLinks(env, fetchFn), readShopStates(env, fetchFn), orElse('featured', readFeatured(env, fetchFn), [])
      ]);
      // the "i'm interested" tallies only show on products that aren't in the shop yet: nothing waiting, nothing to read.
      // if they can't be read, the buttons still work and the counts read 0
      const waiting = (products.items || []).some((p) => !isAvailable(states.available, p.slug) && !isPreorder(states.preorder, p.slug));
      if (waiting) tallies = orElse('interest', readTallies(env, fetchFn), {});
    }
    const ids = [...new Set(Object.values(links))];
    if (ids.length && squareConfigured(env)) {
      variations = await getVariations(env, ids, fetchFn);
      // the add-ons' prices: the modifier lists on the Square items of products that offer add-ons. if they can't be
      // read, the products are still for sale, just without add-ons
      const addonSlugs = new Set((products.items || []).filter((p) => Array.isArray(p.addons) && p.addons.length).map((p) => p.slug));
      const listIds = [...new Set(siteKeys(products).filter((k) => addonSlugs.has(k.slug))
        .flatMap((k) => (variations[links[k.key]] && variations[links[k.key]].modifier_lists) || []))];
      [counts, modifiers] = await Promise.all([
        stockCounts(env, Object.keys(variations), fetchFn),
        listIds.length ? orElse('add-ons', getModifiers(env, listIds, fetchFn), []) : []
      ]);
    }
  } catch (e) {
    // Square or Firestore is resting: the shelf shows everything as sold out until it answers again
    console.log('catalog: ' + e.message);
    ok = false;
    links = {};
  }
  tallies = await tallies;
  const { available: availability = {}, preorder = {}, dates = {}, early = {}, fresh = {} } = states;

  const byKey = {};
  const items = (products.items || []).map((p) => {
    const sizes = [];
    const available = isAvailable(availability, p.slug);
    const onPreorder = isPreorder(preorder, p.slug);
    // a pre-order is only for sale with its date (today or later). without one: "being made now. coming soon."
    const preorderDate = onPreorder ? preorderDateFor(dates[p.slug]) : null;
    // collectors first: for sale, but only to accounts with a first look (checkout checks). only pins
    const collectorsFirst = p.kind === 'pin' && isEarly(early, p.slug) && (available || !!preorderDate);
    // marked new by the owner: a "new" badge on the pup club board. only pins, and only while it's in the shop
    const markedNew = p.kind === 'pin' && isNew(fresh, p.slug) && (available || !!preorderDate);
    // not available: no sizes, no price and nothing in byKey, so checkout can't sell it either.
    // on pre-order with a date: sold at its Square price without looking at the shelf or Square's "sold out" tick (the
    // pins are being made, so Square rightly calls them sold out), and ships around its pre-order date
    for (const k of available || preorderDate ? siteKeys({ items: [p] }) : []) {
      const v = variations[links[k.key]];
      if (!v || !v.sellable || v.price_cents === null) continue;
      const stock = onPreorder ? PREORDER_MAX : v.marked_sold_out ? 0 : (counts[v.id] || 0);
      const addons = p.picks ? pickGroups(products, p.picks, availability) : addonsFor(p, v, modifiers);
      byKey[k.key] = { variation_id: v.id, price_cents: v.price_cents, currency: v.currency, stock, marked_sold_out: onPreorder ? false : v.marked_sold_out, slug: p.slug, size: k.size, kind: p.kind, ...(onPreorder ? { preorder: true } : {}), ...(collectorsFirst ? { early: true } : {}), ...(addons.length ? { addons } : {}) };
      // how big the pin is across, in inches (products.json: its own "inches", or "pin_inches" for every pin)
      const inches = (p.inches && p.inches[k.size]) || (p.kind === 'pin' && products.pin_inches && products.pin_inches[k.size]) || 0;
      sizes.push({ size: k.size, key: k.key, price_cents: v.price_cents, stock, ...(onPreorder ? { preorder: true } : {}), ...(addons.length ? { addons: publicAddons(addons) } : {}), ...(inches ? { inches } : {}) });
    }
    return {
      slug: p.slug, name: p.name, kind: p.kind, series: p.series || '', description: p.description || '', sizes,
      // a pup's breed and its few sentences, shown on the board and on its own page (server/pup-pages.js)
      ...(p.breed ? { breed: p.breed } : {}), ...(p.about ? { about: p.about } : {}),
      // a sticker pack: which pup it is, or how many pups the buyer picks (mix & match)
      ...(p.pup ? { pup: p.pup } : {}), ...(p.picks ? { picks: p.picks } : {}),
      available, preorder: onPreorder, interest: available || onPreorder ? 0 : (tallies[p.slug] || {}).count || 0,
      // which round of "i'm interested" this is: a browser's remembered vote from an earlier round no longer counts
      interest_round: (tallies[p.slug] || {}).round || 0,
      // when it's expected in stock and shipping, "2026-12-15". only while on pre-order with a date
      ...(preorderDate ? { preorder_date: preorderDate } : {}),
      ...(collectorsFirst ? { early: true } : {}),
      ...(markedNew ? { new: true } : {})
    };
  });

  // featured: the owner's picks that are on the shelf right now. a pick that sells out steps out of the carousel
  // and comes back by itself when it's restocked. a missing or unreadable list just means no carousel
  const inStock = new Set(items.filter((p) => stockOf(p) > 0).map((p) => p.slug));
  featured = featured.filter((slug) => inStock.has(slug)).slice(0, MAX_FEATURED);

  return {
    ok,
    value: {
      open,
      currency: products.currency || 'USD',
      shipping: shippingOptions(products),
      items,
      featured,
      byKey
    }
  };
}

// a product's add-on groups for one linked Square variation: each choice from products.json that has a modifier of the
// same name on one of the item's modifier lists, with Square's price. a group with no such choice is left out
export function addonsFor(p, v, modifiers) {
  if (!Array.isArray(p.addons) || !v) return [];
  const mine = new Set(v.modifier_lists || []);
  const lists = modifiers.filter((m) => mine.has(m.list_id));
  const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const out = [];
  for (const g of p.addons) {
    if (!g || typeof g.id !== 'string' || !Array.isArray(g.choices)) continue;
    const choices = [];
    for (const c of g.choices) {
      const m = c && typeof c.id === 'string' && lists.find((x) => same(x.name, c.name));
      if (!m) continue;
      choices.push({ id: c.id, name: String(c.name), price_cents: m.price_cents, modifier_id: m.id, ...(c.names ? { names: true } : {}), ...(c.photo ? { photo: true } : {}) });
    }
    if (choices.length) out.push({ id: g.id, name: String(g.name || g.id), none: String(g.none || 'none'), choices });
  }
  return out;
}
// a pack the buyer fills: "picks": 3 in products.json is three choices of pup ("first pup", "second pup", "third pup"),
// each any pup club pin's breed (repeats are fine), at no extra cost. they work like add-ons, but there's no Square
// modifier behind them: they ride on the order line as a note ("picks: aussie, corgi, shiba"), so the owner knows
// what to pack. like a pick-and-mix counter where the bag costs the same whatever goes in it.
// a pup whose own sticker pack hasn't come out yet (STARTS_OFF in interest.js) can't be picked until the owner switches
// that pack on, so nobody pays for a sticker that doesn't exist
const PICK_WORDS = ['first', 'second', 'third', 'fourth', 'fifth'];
export function pickGroups(products, count, availability = {}) {
  const notOutYet = (slug) => STARTS_OFF.has(slug + '-stickers') && !isAvailable(availability, slug + '-stickers');
  const pups = (products.items || []).filter((x) => x.kind === 'pin' && x.series === 'pup-club' && !notOutYet(x.slug))
    .map((x) => ({ id: x.slug, name: productName(x), price_cents: 0, pick: true }));
  const n = Math.max(0, Math.min(PICK_WORDS.length, Math.floor(Number(count) || 0)));
  return Array.from({ length: n }, (_, i) => ({ id: 'p' + (i + 1), name: PICK_WORDS[i] + ' pup', none: 'pick a pup', pick: true, choices: pups }));
}
// what the browser sees of them: no Square ids
export function publicAddons(addons) {
  return addons.map((g) => ({ ...g, choices: g.choices.map(({ modifier_id, ...c }) => c) }));
}

// the shipping choices in the bag (ground, priority, express), from products.json. the first is the default.
// the price the customer pays is always this one: the browser only says which choice it wants
export function shippingOptions(products) {
  const list = Array.isArray(products && products.shipping) ? products.shipping : [];
  return list
    .filter((o) => o && typeof o.id === 'string' && Number.isInteger(o.cents) && o.cents >= 0)
    .map((o) => ({
      id: o.id, name: String(o.name || o.id), cents: o.cents, days: String(o.days || ''),
      // free when the pins in the order come to this much or more (ground: $33). boards don't count toward it
      ...(Number.isInteger(o.free_over_cents) && o.free_over_cents > 0 ? { free_over_cents: o.free_over_cents } : {}),
      // the price when stickers are all we're sending: no pin in the parcel (ground: $1)
      ...(Number.isInteger(o.sticker_cents) && o.sticker_cents >= 0 ? { sticker_cents: o.sticker_cents } : {}),
      // and what it's called then: just stickers go in a stamped envelope, with no tracking number
      ...(typeof o.sticker_name === 'string' && o.sticker_name ? { sticker_name: o.sticker_name } : {})
    }));
}

// what shipping costs for this order: the choice's price, or nothing when its free line is reached.
// lines: [{ kind, price_cents, qty }] from our own catalog (Square prices), never from the browser.
// shipping is for the pins: a board's shipping is in its price (the printer sends it straight to the buyer), so an
// order of only boards ships free (boardsOnly), and a board never counts toward, or against, the pins' free line
// stickers ship with the pins and count toward the free line like pins (the owner's choice, 2026-12-16). stickers with
// no pin pay the choice's sticker_cents when it has one (ground: $1, the owner's choice, 2026-12-21). pinOnUs: a
// collector's path pin is going in the parcel too, so it isn't only stickers
export function shippingCharge(option, lines, pinOnUs = false) {
  const pinLines = lines.filter((l) => l.kind !== 'board');
  if (!pinLines.length) return { cents: 0, free: true, boardsOnly: true };
  const pins = pinLines.reduce((n, l) => n + l.price_cents * l.qty, 0);
  const free = Boolean(option.free_over_cents) && pins >= option.free_over_cents;
  const onlyStickers = !pinOnUs && pinLines.every((l) => l.kind === 'sticker');
  const cents = onlyStickers && Number.isInteger(option.sticker_cents) ? option.sticker_cents : option.cents;
  return { cents: free ? 0 : cents, free };
}

// a fresh look, skipping the one-minute memory, for the owner's page. ok is false if Square or Firestore didn't answer
export async function freshCatalog(env, origin, fetchFn = fetch) {
  return build(env, origin, fetchFn);
}

export async function getCatalog(env, origin, fetchFn = fetch) {
  const mode = squareMode(env);
  if (cache.value && cache.until > Date.now() && cache.mode === mode) {
    // the open sign has its own one-minute memory, and the admin page resets it at once
    return { ...cache.value, open: await isShopOpen(env, fetchFn) };
  }
  const { ok, value } = await build(env, origin, fetchFn);
  cache = { value, until: Date.now() + (ok ? CACHE_MS : RETRY_MS), mode };
  return value;
}

// what the browser gets: no Square ids, and no stock numbers while the shop is closed
export function publicCatalog(c) {
  return {
    open: c.open,
    currency: c.currency,
    // only slugs, and only ones in stock. shown while the shop is closed too: the carousel is a window display,
    // and each pin's own page still says "coming soon"
    featured: c.featured || [],
    shipping: c.shipping || [],
    items: c.items.map((p) => ({
      ...p,
      sizes: p.sizes.map((s) => ({ size: s.size, key: s.key, price_cents: s.price_cents, stock: c.open ? s.stock : 0, ...(s.preorder ? { preorder: true } : {}), ...(s.addons ? { addons: s.addons } : {}), ...(s.inches ? { inches: s.inches } : {}) }))
    }))
  };
}

export async function catalogRoute(request, env, fetchFn = fetch) {
  if (request.method !== 'GET') return new Response('{"error":"method"}', { status: 405 });
  try {
    const c = await getCatalog(env, request.url, fetchFn);
    // email: whether "email me when it's here" can be offered (server/notify.js)
    // states: where we ship (u.s. states and d.c.), for the checkout page's address (server/ship-to.js)
    // card: what the checkout page needs for Square's embedded card form (all public, nothing secret), or null
    // while SQUARE_APPLICATION_ID isn't set, and the page sends people to Square's hosted page instead
    return new Response(JSON.stringify({ ...publicCatalog(c), email: emailConfigured(env), states: stateList(), gift_max: GIFT_MAX, heard_from: HEARD_FROM, heard_other_max: OTHER_MAX, card: cardForm(env), emoji_photos: emojiPhotosOn(env) }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  } catch (e) {
    console.log('catalog error', e.message);
    return new Response('{"error":"unavailable"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
  }
}

// Square's Web Payments SDK: the application id and location are public by design (they're in every page that
// uses it); the access token never leaves the server
export function cardForm(env) {
  if (!squareConfigured(env) || !env.SQUARE_APPLICATION_ID) return null;
  const sandbox = squareMode(env) === 'sandbox';
  return {
    app_id: env.SQUARE_APPLICATION_ID,
    location_id: env.SQUARE_LOCATION_ID,
    sdk: sandbox ? 'https://sandbox.web.squarecdn.com/v1/square.js' : 'https://web.squarecdn.com/v1/square.js'
  };
}

// the owner changed something (an available or pre-order switch): read everything fresh on the next visit
export function forgetCatalog() { cache = { value: null, until: 0, mode: null }; }

// a vote just landed: the shop's one-minute memory shows the new tally at once instead of a minute later
export function noteInterest(slug, count) {
  const item = cache.value && cache.value.items.find((p) => p.slug === slug);
  if (item && !item.available && !item.preorder) item.interest = count;
}

// for tests
export function _resetCatalogCache() { forgetCatalog(); }
