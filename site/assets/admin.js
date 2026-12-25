/* j+k adventures: the owner's page (/admin). Sign in with google, then the server decides whether you are the owner
   (ADMIN_EMAILS in Cloudflare). This page only shows what the server agrees to; every change goes through /api/admin,
   which checks the sign-in again each time. Anyone else sees one line: "this page is for the shop owner." */
import { signedInUser, signInWithGoogle, signOutHere, friendlyError } from './account.js';
import { mountGroups, liftUp, liftFollow, liftLand, liftInto, slideAround } from './admin-menu.js';
import { META_PIXEL_ID } from './pixel-id.js';

// "analytics", its meta ads part: the events manager shortcuts open straight on our pixel (its number is only in pixel-id.js)
document.querySelectorAll('[data-ads-link]').forEach((a) => {
  a.href = 'https://business.facebook.com/events_manager2/list/dataset/' + META_PIXEL_ID + '/' + a.getAttribute('data-ads-link');
});

const $ = (sel) => document.querySelector(sel);
const NOT_OWNER = 'this page is for the shop owner.';
const RESTING = 'we could not reach the server just now. try again in a moment.';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function money(cents) { return '$' + (cents / 100).toFixed(2); }

let user = null;
async function api(method, path, body) {
  const token = await user.getIdToken();
  const headers = { Authorization: 'Bearer ' + token };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'admin ' + res.status); e.status = res.status; e.data = data; throw e; }
  return data;
}

function gate(text) {
  const g = $('#admin-gate');
  g.textContent = text;
  g.hidden = !text;
}

/* ---------- the shop switch ---------- */
function paintShop(state) {
  const sw = $('[data-shop-switch]');
  sw.setAttribute('aria-checked', state.open ? 'true' : 'false');
  sw.disabled = false;
  $('[data-shop-state]').textContent = state.open ? 'the shop is open.' : 'the shop is closed.';
}
function wireShop(state) {
  const sw = $('[data-shop-switch]');
  paintShop(state);
  sw.addEventListener('click', async () => {
    const want = sw.getAttribute('aria-checked') !== 'true';
    sw.disabled = true;
    sw.setAttribute('aria-checked', want ? 'true' : 'false');
    $('[data-shop-state]').textContent = 'saving.';
    try {
      const saved = await api('POST', '/api/admin/shop', { open: want });
      paintShop(saved);
      $('[data-shop-state]').textContent += ' saved.';
    } catch (e) {
      paintShop({ open: !want });
      $('[data-shop-state]').textContent = "that didn't save. the shop is still " + (want ? 'closed.' : 'open.') + ' try again in a moment.';
    }
  });
}

/* ---------- products: which square item is which website product ---------- */
// the pin sets, in the order the owner sees them. "series" in products.json says which set a pin is in
const SERIES = [
  { id: 'pup-club', title: 'pup club' },
  { id: 'hometown', title: 'hometown series' },
  { id: 'zodiac', title: 'chinese zodiac' }
];
function shownName(p) { return p.slug === 'golden' ? 'goldie' : p.name; }
// "1 person is interested." / "4 people are interested."
function peopleWords(n) { return !n ? 'no one has asked yet.' : n === 1 ? '1 person is interested.' : n + ' people are interested.'; }
// the line under each product's name: what the switch means for it right now, and its tally
const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// "december 15", or "january 8, 2028" when it's not this year
function prettyDate(date, today) {
  const [y, m, d] = date.split('-');
  return FULL_MONTHS[Number(m) - 1] + ' ' + Number(d) + (y !== String(today || '').slice(0, 4) ? ', ' + y : '');
}
// what a pre-order says about when it ships: its date. without one (or once it passes) it isn't for sale
function preorderWhen(date, today) {
  if (date && date >= today) return 'expected in stock and shipping around ' + prettyDate(date, today);
  if (date) return 'but its date (' + prettyDate(date, today) + ') has passed, so it shows "being made now. coming soon." and can\'t be bought until you set a new one with the gear';
  return 'but it has no date yet, so it shows "being made now. coming soon." and can\'t be bought until you set one with the gear';
}
function availableWords(on, n, pre, date, today) {
  // pre-order wins over the available switch
  if (pre) return 'pre-order: for sale while the shop is open and it\'s linked, ' + preorderWhen(date, today) + '. a bag with it ships all together then. no stock limit, no "i\'m interested".' + (n ? ' ' + peopleWords(n) : '');
  if (on) return n ? 'in the shop. ' + (n === 1 ? '1 person' : n + ' people') + ' asked for it before it arrived.' : 'in the shop.';
  return 'not in the shop. shows "i\'m interested". ' + peopleWords(n || 0);
}
function optionLabel(s) {
  const bits = [s.label, s.price_cents === null ? 'no fixed price' : money(s.price_cents)];
  bits.push(s.tracked ? s.stock + ' in stock' : 'stock not tracked');
  return bits.join(' · ');
}

/* ---------- "pre-order settings": the date window, behind each product's gear and its pre-order switch ---------- */
// pre-order can't be on without a date. switching it on opens this window, and it only turns on once a date is
// saved (cancel leaves it off). with pre-order already on, the gear opens it to change the date; there's no
// "clear date". one native <dialog>, made the first time it's needed: it keeps the keyboard inside while open,
// closes on escape, and hands the keyboard back to whatever opened it
let settingsDialog = null;
function preorderSettings(p, name, on, date, today, opener, saved) {
  if (!settingsDialog) {
    settingsDialog = el('dialog', 'card clean settings-dialog');
    settingsDialog.setAttribute('aria-labelledby', 'settings-title');
    settingsDialog.innerHTML =
      '<form method="dialog" class="settings-form">' +
        '<h2 class="admin-title" id="settings-title"></h2>' +
        '<p class="caption" data-settings-state></p>' +
        '<div class="field"><label for="settings-date">expected in stock and shipping</label>' +
        '<input id="settings-date" type="date" required data-settings-date>' +
        '<p class="hint" data-settings-hint></p></div>' +
        '<p class="caption" data-settings-note role="status"></p>' +
        '<div class="admin-actions">' +
          '<button class="jka-btn jka-btn--sm" type="submit" data-settings-save></button>' +
          '<button class="linklike" type="button" data-settings-cancel>cancel</button>' +
        '</div>' +
      '</form>';
    document.body.appendChild(settingsDialog);
    settingsDialog.querySelector('[data-settings-cancel]').addEventListener('click', () => settingsDialog.close());
  }
  const d = settingsDialog;
  const input = d.querySelector('[data-settings-date]');
  const note = d.querySelector('[data-settings-note]');
  d.querySelector('#settings-title').textContent = (on ? 'pre-order settings: ' : 'turn on pre-order: ') + name;
  d.querySelector('[data-settings-state]').textContent = on
    ? 'pre-order is on for the ' + name + '. change its date here.'
    : 'pre-order needs a date. pick when the ' + name + ' is expected in stock and shipping, and pre-order turns on when you save.';
  d.querySelector('[data-settings-hint]').textContent =
    'buyers see "pre-order. expected in stock and shipping around <date>." a bag with this pin ships all together then.' +
    (on ? ' orders already paid for it will show "new date to email" under orders to ship.' : '');
  d.querySelector('[data-settings-save]').textContent = on ? 'save date' : 'save and turn on pre-order';
  input.min = today;
  // a date that has passed isn't offered again: pick a new one
  input.value = date && date >= today ? date : '';
  note.textContent = '';
  const form = d.querySelector('form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!input.value) { note.textContent = 'pick a date first.'; input.focus(); return; }
    note.textContent = 'saving.';
    try {
      const res = on
        ? await api('POST', '/api/admin/preorder-date', { slug: p.slug, date: input.value })
        : await api('POST', '/api/admin/preorder', { slug: p.slug, preorder: true, date: input.value });
      saved(res.date || input.value);
      d.close();
    } catch (err) {
      const why = err.data && err.data.error;
      note.textContent = why === 'past' ? 'pick today or a later date.' : why === 'too far' ? 'pick a date within two years.'
        : why === 'date' || why === 'date required' ? 'that date doesn\'t look right.' : 'that didn\'t save. try again in a moment.';
    }
  };
  d.onclose = () => opener.focus();
  d.showModal();
  input.focus();
}

function paintProducts(data) {
  const mode = $('[data-products-mode]');
  const note = $('[data-products-note]');
  const form = $('[data-products-form]');
  const available = data.available || {};
  const preorder = data.preorder || {};
  const early = data.early || {};
  const newPins = data.newPins || {};
  const dates = data.preorderDates || {};
  const today = data.today || new Date().toISOString().slice(0, 10);
  const interest = data.interest || {};
  const asked = data.asked || {};
  paintInterest(data);
  mode.textContent = data.mode === 'sandbox' ? 'connected to square sandbox, the practice account.' : 'connected to your square account.';
  // without square there is nothing to link, but the available switches still work
  const linking = !!data.square;
  form.querySelector('.admin-actions').hidden = !linking;
  if (!linking) {
    note.textContent = data.squareError === 'permission'
      ? 'square said no. the access token in cloudflare needs permission to read items and inventory. see docs/setup/square.md.'
      : data.squareError === 'not configured'
        ? 'square is not set up yet. see docs/setup/square.md.'
        : 'we could not reach square just now. try again in a moment.';
  } else note.textContent = data.square.length
    ? 'pick the square item for each one. anything left unlinked shows as sold out.'
    : 'square has no items at this location yet. add them in your square item library, then come back.';
  const list = $('[data-link-list]');
  // keep whichever groups were open, so saving doesn't fold everything shut
  const wasOpen = new Set([...list.querySelectorAll('details[open]')].map((d) => d.dataset.group));
  list.textContent = '';
  const linkRow = (p, only) => {
    const row = el('div', 'link-row');
    const id = 'link-' + p.key.replace(':', '-');
    // the name is said to screen readers, the size (or "square item") is what shows
    const lab = el('label', 'link-name');
    lab.append(el('span', 'sr-only', shownName(p) + ', '), only ? 'square item' : p.size);
    lab.htmlFor = id;
    const sel = el('select');
    sel.id = id;
    sel.name = p.key;
    sel.appendChild(new Option('not linked', ''));
    data.square.forEach((s) => sel.appendChild(new Option(optionLabel(s), s.id)));
    sel.value = data.links[p.key] || '';
    // a link to an item that has since left square shows as not linked, and saving clears it
    if (sel.value !== (data.links[p.key] || '')) sel.value = '';
    row.append(lab, sel);
    return row;
  };
  // one product: its name, the available switch, what that means right now, then a square link per size
  const productBlock = (keys) => {
    const p = keys[0];
    const box = el('div', 'link-product');
    const head = el('div', 'link-product-head');
    const name = el('span', 'link-product-name', shownName(p));
    // a small labelled switch, like the shop switch. saves at once and leaves any square picks not yet saved alone
    const makeSwitch = (word, label) => {
      const sw = el('button', 'switch switch--sm');
      sw.type = 'button';
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-label', shownName(p) + ' ' + label);
      sw.appendChild(el('span', 'switch-knob'));
      sw.firstChild.setAttribute('aria-hidden', 'true');
      const swWord = el('span', 'caption', word);
      swWord.setAttribute('aria-hidden', 'true');
      const wrap = el('span', 'link-product-switch');
      wrap.append(swWord, sw);
      return { sw, wrap };
    };
    const avail = makeSwitch('available', 'available');
    const pre = makeSwitch('pre-order', 'on pre-order');
    // collectors first: for sale, but only to collectors with a first look (three pins). pins only
    const first = p.kind === 'pin' ? makeSwitch('collectors first', 'with collectors first') : null;
    // new: a small "new" bubble on the pin on the pup club board, until it's switched off. pins only
    const fresh = p.kind === 'pin' ? makeSwitch('new', 'marked new') : null;
    // the gear: "pre-order settings", a small window with this product's pre-order date
    const gear = el('button', 'icon-btn gear-btn');
    gear.type = 'button';
    gear.title = 'pre-order settings';
    gear.setAttribute('aria-label', 'pre-order settings for ' + shownName(p));
    gear.setAttribute('aria-haspopup', 'dialog');
    gear.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
    const switches = el('span', 'link-product-switches');
    switches.append(avail.wrap, pre.wrap, gear);
    if (first) switches.append(first.wrap);
    if (fresh) switches.append(fresh.wrap);
    head.append(name, switches);
    const words = el('p', 'caption link-product-note');
    words.setAttribute('role', 'status');
    let on = available[p.slug] !== false;
    let preOn = preorder[p.slug] === true;
    let firstOn = early[p.slug] === true;
    let newOn = newPins[p.slug] === true;
    const show = (extra) => {
      avail.sw.setAttribute('aria-checked', on ? 'true' : 'false');
      pre.sw.setAttribute('aria-checked', preOn ? 'true' : 'false');
      if (first) first.sw.setAttribute('aria-checked', firstOn ? 'true' : 'false');
      if (fresh) fresh.sw.setAttribute('aria-checked', newOn ? 'true' : 'false');
      box.classList.toggle('is-unavailable', !on && !preOn);
      box.classList.toggle('is-preorder', preOn);
      // in the shop: how many asked before it arrived (this round's tally, or the last round's once "it's here" went out)
      words.textContent = availableWords(on, (interest[p.slug] || 0) || (on ? asked[p.slug] || 0 : 0), preOn, dates[p.slug], today)
        + (firstOn ? (on || preOn ? ' collectors first: only collectors with a first look can buy it for now.' : ' collectors first is on, and starts once it\'s available or on pre-order.') : '')
        + (newOn ? (on || preOn ? ' new: it has a "new" bubble on the pup club board.' : ' new is on, and its "new" bubble shows once it\'s available or on pre-order.') : '')
        + (extra ? ' ' + extra : '');
      // the heading's "n not available" and "n on pre-order" counts listen for this
      box.dispatchEvent(new Event('change', { bubbles: true }));
    };
    show();
    const flip = async (path, field, want, done) => {
      avail.sw.disabled = true;
      pre.sw.disabled = true;
      words.textContent = 'saving.';
      try {
        await api('POST', path, { slug: p.slug, [field]: want });
        done();
        show('saved.');
        paintInterest(data);
        // in or out of the shop changes what can be featured, and what can be emailed about
        loadFeatured();
        loadNotify();
      } catch (e) {
        show("that didn't save. try again in a moment.");
      }
      avail.sw.disabled = false;
      pre.sw.disabled = false;
    };
    if (first) first.sw.addEventListener('click', () => {
      const want = !firstOn;
      flip('/api/admin/early', 'early', want, () => { firstOn = want; early[p.slug] = want; });
    });
    if (fresh) fresh.sw.addEventListener('click', () => {
      const want = !newOn;
      flip('/api/admin/new', 'new', want, () => { newOn = want; newPins[p.slug] = want; });
    });
    avail.sw.addEventListener('click', () => {
      const want = !on;
      flip('/api/admin/availability', 'available', want, () => { on = want; available[p.slug] = want; });
    });
    // a date saved in the window: pre-order is on with it (switching on saves both at once)
    const dateSaved = (date) => {
      dates[p.slug] = date;
      const turnedOn = !preOn;
      preOn = true;
      preorder[p.slug] = true;
      show(turnedOn ? 'pre-order is on.' : 'saved.');
      if (turnedOn) { paintInterest(data); loadFeatured(); loadNotify(); }
    };
    pre.sw.addEventListener('click', () => {
      // switching on needs a date first: the window asks for it, and pre-order turns on once it's saved
      if (!preOn) { preorderSettings(p, shownName(p), false, dates[p.slug] || '', today, pre.sw, dateSaved); return; }
      flip('/api/admin/preorder', 'preorder', false, () => { preOn = false; preorder[p.slug] = false; });
    });
    gear.addEventListener('click', () => preorderSettings(p, shownName(p), preOn, dates[p.slug] || '', today, gear, dateSaved));
    box.append(head, words);
    if (linking) keys.forEach((k) => box.appendChild(linkRow(k, keys.length === 1)));
    return box;
  };
  const productBlocks = (rows, body) => {
    const bySlug = new Map();
    rows.forEach((k) => { if (!bySlug.has(k.slug)) bySlug.set(k.slug, []); bySlug.get(k.slug).push(k); });
    bySlug.forEach((keys) => body.appendChild(productBlock(keys)));
  };
  // a fold-out box: click its heading to open or close it. the heading says how many are linked
  const group = (id, cls, title, rows, empty) => {
    const box = el('details', cls);
    box.dataset.group = id;
    if (wasOpen.has(id)) box.open = true;
    const sum = el('summary', cls + '-title');
    const count = el('span', 'link-count');
    sum.append(el('span', null, title), count);
    box.appendChild(sum);
    const body = el('div', 'link-body');
    if (rows.length) productBlocks(rows, body);
    else body.appendChild(el('p', 'caption', empty));
    box.appendChild(body);
    const recount = () => {
      const sels = [...body.querySelectorAll('select')];
      const off = body.querySelectorAll('.link-product.is-unavailable').length;
      const bits = [];
      if (sels.length) bits.push(sels.filter((s) => s.value).length + ' of ' + sels.length + ' linked');
      if (off) bits.push(off + ' not available');
      const pre = body.querySelectorAll('.link-product.is-preorder').length;
      if (pre) bits.push(pre + ' on pre-order');
      count.textContent = bits.join(' · ');
    };
    body.addEventListener('change', recount);
    recount();
    return { box, body };
  };
  // pins, by series (any series not named here lands in "other pins"), then pin boards
  const pins = data.products.filter((p) => p.kind === 'pin');
  const pinGroup = group('pins', 'link-group', 'pins', pins, 'no pins yet.');
  // inside "pins", one fold-out per set instead of one long list
  pinGroup.body.textContent = '';
  const known = SERIES.map((s) => s.id);
  SERIES.forEach((s) => {
    pinGroup.body.appendChild(group('series-' + s.id, 'link-series', s.title, pins.filter((p) => p.series === s.id), 'no pins in this set yet.').box);
  });
  const other = pins.filter((p) => !known.includes(p.series));
  if (other.length) pinGroup.body.appendChild(group('series-other', 'link-series', 'other pins', other, '').box);
  list.appendChild(pinGroup.box);
  // the pup club sticker packs: one per pup and the mix & match pack (they link to Square like the pins)
  const stickers = data.products.filter((p) => p.kind === 'sticker');
  if (stickers.length) list.appendChild(group('stickers', 'link-group', 'stickers', stickers, '').box);
  list.appendChild(group('boards', 'link-group', 'pin boards', data.products.filter((p) => p.kind === 'board'), 'no pin boards yet.').box);
  // anything that is neither a pin nor a board still gets a row, so nothing goes missing
  const rest = data.products.filter((p) => p.kind !== 'pin' && p.kind !== 'board' && p.kind !== 'sticker');
  if (rest.length) list.appendChild(group('rest', 'link-group', 'everything else', rest, '').box);
  form.hidden = false;
}

function wireProducts() {
  const form = $('[data-products-form]');
  const saved = $('[data-products-saved]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const links = {};
    form.querySelectorAll('select').forEach((s) => { links[s.name] = s.value; });
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    saved.textContent = 'saving.';
    try {
      paintProducts(await api('POST', '/api/admin/products', { links }));
      saved.textContent = 'saved. the shop shows it within a minute.';
      // a new link changes what's in stock, and so what can be featured
      loadFeatured();
    } catch (err) {
      saved.textContent = err.data && err.data.error === 'used twice'
        ? 'one square item is picked for two products. each square item can stand behind only one.'
        : "that didn't save. try again in a moment.";
    }
    btn.disabled = false;
  });
}

/* ---------- interest: what people asked for with "i'm interested" ---------- */
// every product with at least one vote, most asked for first. products in the shop keep their old tally here
/* ---------- interest and emails: "i'm interested" tallies and "email when it's here" lists, one row per product ---------- */
// two loaders feed it: the products list (tallies, switches) and the email lists (who's waiting, today's count).
// whichever arrives repaints the lot, so a row shows both as soon as both are in
let askingProducts = null;
let askingNotify = null;
let askingDone = null;
// the shop's "most asked for" card shows this many (WANTED_MAX in app.js)
const WANTED_MAX = 6;
function paintInterest(data) { askingProducts = data; paintAsking(); }

/* ---------- email when it's here ---------- */
// "2 people waiting. 5 already emailed." the emailed ones stay on the list, so it's a record of everyone who asked
function waitingWords(r) {
  const w = !r.waiting ? 'no one waiting.' : (r.waiting === 1 ? '1 person' : r.waiting + ' people') + ' waiting.';
  return r.emailed ? w + ' ' + r.emailed + ' already emailed.' : w;
}
// "nov 4"
function shortDate(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toLowerCase();
}

// addresses taken off a list by hand this visit, newest first, each with an "undo" until the page is reloaded:
// { slug, name, email, at }. and which "see who's waiting" lists are open, so removing one doesn't fold it shut
let removedPeople = [];
const openWaiting = new Set();

// who's on a product's list, folded away like the email preview: each address, the day they signed up (or "emailed
// dec 9" once "it's here" went to them) and a remove button (an old test address, say), and one button to copy them
// all, waiting and emailed, one per line, to paste somewhere else
function whoIsWaiting(r) {
  const peek = el('details', 'notify-preview');
  peek.open = openWaiting.has(r.slug);
  peek.addEventListener('toggle', () => { if (peek.open) openWaiting.add(r.slug); else openWaiting.delete(r.slug); });
  peek.appendChild(el('summary', 'link-btn', r.emailed ? 'see everyone who asked' : 'see who\'s waiting'));
  const said = el('span', 'caption');
  said.setAttribute('role', 'status');
  const ul = el('ul', 'notify-people');
  (r.people || []).forEach((p) => {
    const li = el('li');
    const end = el('span', 'notify-person-end');
    const remove = el('button', 'link-btn', 'remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'remove ' + p.email + ' from the ' + r.name + ' list');
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      said.textContent = 'removing.';
      try {
        const res = await api('DELETE', '/api/admin/notify/person', { slug: r.slug, email: p.email });
        removedPeople.unshift({ slug: r.slug, name: r.name, email: res.removed.email, at: res.removed.at, sent: res.removed.sent });
        paintNotify(res);
      } catch (e) {
        said.textContent = e.status === 404 ? 'that address was already off the list.' : 'that didn\'t go through. try again in a moment.';
        remove.disabled = false;
        if (e.status === 404) loadNotify();
      }
    });
    end.append(el('span', 'caption', p.sent ? 'emailed ' + shortDate(p.sent) : shortDate(p.at)), remove);
    li.append(el('span', 'notify-email', p.email), end);
    ul.appendChild(li);
  });
  peek.appendChild(ul);
  const copy = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'copy the addresses');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText((r.people || []).map((p) => p.email).join('\n'));
      said.textContent = 'copied.';
    } catch (e) {
      said.textContent = 'your browser wouldn\'t copy. you can select them above instead.';
    }
  });
  const actions = el('div', 'admin-actions');
  actions.append(copy, said);
  peek.appendChild(actions);
  return peek;
}

// "removed jka-test@mailinator.com from the doodle list. undo", for each one taken off this visit
function removedBox() {
  const box = el('div', 'notify-removed');
  box.appendChild(el('p', 'caption', 'removed this visit. undo puts an address back as it was, with the day it signed up.'));
  const ul = el('ul', 'notify-people');
  removedPeople.forEach((p) => {
    const li = el('li');
    const undo = el('button', 'link-btn', 'undo');
    undo.type = 'button';
    undo.setAttribute('aria-label', 'put ' + p.email + ' back on the ' + p.name + ' list');
    const said = el('span', 'caption');
    said.setAttribute('role', 'status');
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      try {
        const res = await api('PUT', '/api/admin/notify/person', { slug: p.slug, email: p.email, at: p.at, sent: p.sent });
        removedPeople = removedPeople.filter((x) => x !== p);
        paintNotify(res);
      } catch (e) {
        said.textContent = 'that didn\'t go through. try again in a moment.';
        undo.disabled = false;
      }
    });
    const end = el('span', 'notify-person-end');
    end.append(said, undo);
    li.append(el('span', 'notify-email', p.email + ' (' + p.name + ')'), end);
    ul.appendChild(li);
  });
  box.appendChild(ul);
  return box;
}

function paintNotify(data, done) { askingNotify = data; askingDone = done || null; paintAsking(); }

// what the shop shows for a product right now
function shelfWords(slug) {
  const d = askingProducts || {};
  if ((d.preorder || {})[slug]) return 'on pre-order now.';
  if ((d.available || {})[slug] === false) return 'not in the shop yet.';
  return 'in the shop now.';
}

// one product's email list: how many are waiting, the send button (or what to do first), who, and the email itself
function emailBits(r, done) {
  const out = [el('p', 'caption', waitingWords(r))];
  const actions = el('div', 'admin-actions');
  const note = el('span', 'caption');
  note.setAttribute('role', 'status');
  if (r.preorder) {
    note.textContent = 'when it\'s here, switch pre-order off and available on in products and square, then send.';
  } else if (!r.available) {
    note.textContent = 'switch it on in products and square when it\'s here, then send.';
  } else if (r.waiting) {
    const send = el('button', 'jka-btn jka-btn--sm', 'send "it\'s here" to ' + r.waiting);
    send.type = 'button';
    send.addEventListener('click', async () => {
      if (!confirm('send "' + r.preview.subject + '" to ' + r.waiting + (r.waiting === 1 ? ' person' : ' people') + '?')) return;
      send.disabled = true;
      note.textContent = 'sending.';
      try {
        const res = await api('POST', '/api/admin/notify', { slug: r.slug });
        paintNotify(res, { slug: r.slug, words: res.left
          ? 'sent to ' + res.sent + '. ' + res.left + ' still waiting: that\'s today\'s emails used up, so press send again tomorrow.'
          : 'sent to ' + res.sent + '. they stay on the list, marked emailed.' });
      } catch (e) {
        const why = e.data && e.data.error;
        note.textContent = why === 'shop closed' ? 'the shop is closed. open it first, so the link leads somewhere.'
          : why === 'not available' ? 'switch it on in products and square first.' : "that didn't send. nothing went out. try again in a moment.";
        send.disabled = false;
      }
    });
    actions.appendChild(send);
  }
  if (done && done.slug === r.slug) note.textContent = done.words;
  actions.appendChild(note);
  out.push(actions);
  if (r.people && r.people.length) out.push(whoIsWaiting(r));
  // what they'll get, word for word, in a sealed-off frame: no scripts, nothing it can reach on this page
  const peek = el('details', 'notify-preview');
  peek.appendChild(el('summary', 'link-btn', 'see the email'));
  peek.appendChild(el('p', 'caption', 'subject: ' + r.preview.subject));
  const frame = el('iframe', 'notify-preview-frame');
  frame.setAttribute('sandbox', '');
  frame.title = 'the "it\'s here" email for the ' + r.name;
  frame.srcdoc = r.preview.html;
  peek.appendChild(frame);
  out.push(peek);
  return out;
}

function paintAsking() {
  const state = $('[data-notify-state]');
  const box = $('[data-asking-list]');
  const n = askingNotify;
  if (n) {
    state.textContent = n.configured
      ? 'emails today: ' + n.sentToday + ' of ' + n.limit + ' sent. the count starts again at midnight (utc).'
      : 'email isn\'t set up yet, so the shop only offers "i\'m interested", not the email box. see docs/setup/email.md.';
  }
  if (!askingProducts && !n) return;
  // every product with a tally or a waiting list, keyed by slug
  // names as products and square shows them ("husky"), whichever list a product comes from
  const names = {};
  if (askingProducts) askingProducts.products.forEach((p) => { names[p.slug] = shownName(p); });
  const rows = new Map();
  const row = (slug, name) => { if (!rows.has(slug)) rows.set(slug, { slug, name: names[slug] || name, interest: 0, list: null }); return rows.get(slug); };
  if (askingProducts) {
    Object.entries(askingProducts.interest || {}).forEach(([slug, count]) => { if (names[slug] && count > 0) row(slug, names[slug]).interest = count; });
  }
  if (n && n.configured) (n.products || []).forEach((r) => { row(r.slug, r.name).list = r; });
  // the same order as the shop's "most asked for" card (buildWanted in app.js), so the two lists line up: first the
  // products the shop counts there (not available, not on pre-order, at least one tap), most taps first, ties in
  // products.json order; then the rest (in the shop now or on pre-order, so the shop leaves them off, or only an email
  // list), by taps, then people waiting
  const order = {};
  if (askingProducts) askingProducts.products.forEach((p, i) => { if (!(p.slug in order)) order[p.slug] = i; });
  const pos = (r) => (r.slug in order ? order[r.slug] : 1e6);
  const counted = (r) => !!askingProducts && r.interest > 0 && (askingProducts.available || {})[r.slug] === false && !(askingProducts.preorder || {})[r.slug];
  const list = [...rows.values()].sort((a, b) => (counted(b) - counted(a)) || (b.interest - a.interest) ||
    (counted(a) ? 0 : (b.list ? b.list.waiting : 0) - (a.list ? a.list.waiting : 0)) || (pos(a) - pos(b)));
  // where each counted one sits in the shop's card, which shows the top WANTED_MAX
  const shopPlace = {};
  list.filter(counted).slice(0, WANTED_MAX).forEach((r, i) => { shopPlace[r.slug] = i + 1; });
  box.textContent = '';
  if (removedPeople.length) box.appendChild(removedBox());
  // a send that emptied its list: say so, since that product's list is gone now
  const done = askingDone;
  if (done && !list.some((r) => r.list && r.slug === done.slug)) box.appendChild(el('p', 'body-sm', done.words));
  if (!list.length) {
    box.appendChild(el('p', 'body-sm muted', 'no one has asked for anything yet. switch a product to not available and its "i\'m interested" button appears in the shop.'));
    return;
  }
  list.forEach((r) => {
    // folded: the name and its counts. opened: the rest, with "clear the count" on the right of the first line
    const fold = el('details', 'link-product asking-fold');
    fold.dataset.slug = r.slug;
    fold.open = openAsking.has(r.slug) || !!(done && done.slug === r.slug);
    fold.addEventListener('toggle', () => { if (fold.open) openAsking.add(r.slug); else openAsking.delete(r.slug); syncAskingAll(); });
    const sum = el('summary', 'order-summary asking-summary');
    sum.appendChild(el('span', 'order-summary-name link-product-name', r.name));
    const bits = [];
    if (r.interest) bits.push(r.interest + ' interested');
    if (r.list && r.list.waiting) bits.push(r.list.waiting + ' waiting');
    if (r.list && r.list.emailed) bits.push(r.list.emailed + ' emailed');
    if (shopPlace[r.slug]) bits.push('no. ' + shopPlace[r.slug] + ' in the shop');
    else if (r.interest) bits.push('not on the shop\'s list');
    sum.appendChild(el('span', 'caption', bits.join(' · ')));
    fold.appendChild(sum);
    const body = el('div', 'asking-body');
    const head = el('div', 'link-product-head');
    // the tally only when there is one: a product can have people waiting for an email without any taps counted
    // why a tallied product isn't on the shop's "most asked for" card, or that it is but past the top six
    const why = !r.interest ? '' : shopPlace[r.slug] ? ' no. ' + shopPlace[r.slug] + ' in the shop\'s "most asked for".'
      : counted(r) ? ' the shop\'s "most asked for" shows only the top ' + WANTED_MAX + '.'
      : ' the shop\'s "most asked for" leaves it off while it\'s ' + ((askingProducts.preorder || {})[r.slug] ? 'on pre-order.' : 'in the shop.');
    head.appendChild(el('p', 'caption', (r.interest ? peopleWords(r.interest) + ' ' : '') + shelfWords(r.slug) + why));
    if (r.interest) head.appendChild(clearCount(r));
    body.appendChild(head);
    if (r.list) emailBits(r.list, done).forEach((x) => body.appendChild(x));
    else if (n && n.configured) body.appendChild(el('p', 'caption', 'no one waiting for an email.'));
    fold.appendChild(body);
    box.appendChild(fold);
  });
  syncAskingAll();
}

// which products are open, so a repaint (after a send or a clear) doesn't fold them all shut
const openAsking = new Set();
// "expand all" / "collapse all": collapses when every product is open, otherwise opens them all
function askingFolds() { return [...document.querySelectorAll('[data-asking-list] .asking-fold')]; }
function syncAskingAll() {
  const btn = $('[data-asking-all]');
  const folds = askingFolds();
  btn.hidden = !folds.length;
  const allOpen = folds.length && folds.every((f) => f.open);
  btn.textContent = allOpen ? 'collapse all' : 'expand all';
  btn.setAttribute('aria-expanded', allOpen ? 'true' : 'false');
}
function wireAskingAll() {
  $('[data-asking-all]').addEventListener('click', () => {
    const folds = askingFolds();
    const open = !folds.every((f) => f.open);
    folds.forEach((f) => { f.open = open; if (open) openAsking.add(f.dataset.slug); else openAsking.delete(f.dataset.slug); });
    syncAskingAll();
  });
}

// "clear the count": the tally back to 0 and its votes forgotten (a stray or test tap, say). the email list stays
function clearCount(r) {
  const row = el('span', 'clear-count');
  const go = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'clear the count');
  go.type = 'button';
  go.setAttribute('aria-label', 'clear the "i\'m interested" count for the ' + r.name);
  const note = el('span', 'caption');
  note.setAttribute('role', 'status');
  go.addEventListener('click', async () => {
    if (!confirm('clear the ' + r.name + '\'s "i\'m interested" count (' + r.interest + ') back to 0?' +
      (r.list && r.list.waiting ? ' its email list stays as it is.' : '') + ' this can\'t be undone.')) return;
    go.disabled = true;
    note.textContent = 'clearing.';
    try {
      const res = await api('DELETE', '/api/admin/interest', { slug: r.slug });
      if (askingProducts) askingProducts.interest = res.interest || {};
      paintAsking();
    } catch (e) {
      note.textContent = 'that didn\'t clear. try again in a moment.';
      go.disabled = false;
    }
  });
  row.append(note, go);
  return row;
}

async function loadNotify() {
  try { paintNotify(await api('GET', '/api/admin/notify')); } catch (e) { $('[data-notify-state]').textContent = RESTING; }
}

/* ---------- orders to ship: the "on its way" email and the tracking number ---------- */
// the gift cards still to write, by square order id, from /api/admin/gifts. a gift order whose card isn't on this list
// any more has had it written. null until it has loaded
let giftCards = null;
let shipData = null;
let shipDone = '';
function paintOrders(data, done) {
  shipData = data;
  shipDone = done || '';
  const state = $('[data-orders-state]');
  const box = $('[data-order-list]');
  box.textContent = '';
  if (!data.square) { state.textContent = 'square isn\'t set up yet, so there are no orders to show.'; return; }
  const n = data.orders.length;
  const lines = [];
  if (done) lines.push(done);
  lines.push(n ? n + (n === 1 ? ' order to ship.' : ' orders to ship.') : 'nothing to ship right now.');
  const cards = giftCards ? giftCards.length : 0;
  if (cards) lines.push(cards + (cards === 1 ? ' gift card to write.' : ' gift cards to write.'));
  const moved = data.orders.filter((o) => o.moved).length;
  if (moved) lines.push(moved + (moved === 1 ? ' pre-order needs its new date emailed.' : ' pre-orders need their new date emailed.'));
  if (!data.email) lines.push('email isn\'t set up, so "mark shipped" only marks it in square. see docs/setup/email.md.');
  state.textContent = lines.join(' ');
  $('[data-ship-count]').textContent = n ? String(n) : 'none';
  data.orders.forEach((o) => box.appendChild(orderRow(o, data)));
}

// which orders are open, so a repaint (after "card written", say) doesn't fold them all shut
const openOrders = new Set();
// "nov 9, 2026"
function orderDay(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toLowerCase();
}
// one labelled part inside an order: a small heading, then its contents
function orderPart(title, ...kids) {
  const part = el('section', 'order-part');
  part.appendChild(el('h3', 'order-part-title', title));
  kids.filter(Boolean).forEach((k) => part.appendChild(k));
  return part;
}
// photos a buyer sent for a board's emojis (server/emoji-photos.js): fetched with the owner's ticket, since they're
// private. tap one to open it full size (and save it from there). kept until the owner deletes them here
function emojiPhotosPart(o) {
  if (!o.emojiPhotos || !o.emojiPhotos.length) return null;
  const n = o.emojiPhotos.length;
  const row = el('div', 'admin-review-photos');
  o.emojiPhotos.forEach(async (id, i) => {
    const link = el('a');
    link.target = '_blank';
    link.rel = 'noopener';
    const img = el('img');
    img.alt = 'emoji photo ' + (i + 1) + ' of ' + n + ' for order ' + o.number;
    img.width = 96;
    img.height = 96;
    link.appendChild(img);
    row.appendChild(link);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/emoji-photo?id=' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error('photo ' + res.status);
      const url = URL.createObjectURL(await res.blob());
      img.src = url;
      link.href = url;
      link.download = 'order-' + o.number.toLowerCase() + '-emoji-' + (i + 1) + '.jpg';
    } catch (e) { link.replaceWith(el('span', 'caption', 'photo ' + (i + 1) + " didn't load.")); }
  });
  const status = el('p', 'caption');
  status.setAttribute('aria-live', 'polite');
  const del = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'delete these photos');
  del.type = 'button';
  del.addEventListener('click', async () => {
    if (!confirm('delete the ' + n + ' emoji photo' + (n > 1 ? 's' : '') + ' for order ' + o.number + '? this can\'t be undone.')) return;
    del.disabled = true;
    status.textContent = 'deleting.';
    try {
      await api('DELETE', '/api/admin/emoji-photos', { id: o.id });
      row.replaceWith(el('p', 'body-sm', 'photos deleted.'));
      del.remove();
      status.textContent = '';
    } catch (e) {
      del.disabled = false;
      status.textContent = 'that didn\'t work. try again in a moment.';
    }
  });
  return orderPart('photos for the emojis', row, el('p', 'caption', 'tap one to open it full size. they stay here until you delete them.'), del, status);
}

function addressLines(name, a) {
  const p = el('p', 'body-sm gift-address');
  [name, a.line1, a.line2, a.city + ', ' + a.state + ' ' + a.zip].filter(Boolean).forEach((l, i) => {
    if (i) p.appendChild(document.createElement('br'));
    p.appendChild(document.createTextNode(l));
  });
  return p;
}

// one order to ship, folded: its number, day and a few tags on the fold; opened, its parts in the order you'd pack it
function orderRow(o, data) {
  const fold = el('details', 'order-fold');
  fold.open = openOrders.has(o.id);
  fold.addEventListener('toggle', () => { if (fold.open) openOrders.add(o.id); else openOrders.delete(o.id); });
  const sum = el('summary', 'order-summary');
  sum.appendChild(el('span', 'order-summary-name', 'order ' + o.number));
  const count = o.items.reduce((n, it) => n + it.qty, 0);
  const bits = [orderDay(o.date), count + (count === 1 ? ' item' : ' items')];
  if (o.pickup) bits.push('pickup or drop-off');
  if (o.gift) bits.push('gift');
  if (o.preorder) bits.push('pre-order');
  if (o.moved) bits.push('new date to email');
  if (o.refunded) bits.push('partly refunded');
  if (o.pathGift) bits.push('collector\'s extra');
  sum.appendChild(el('span', 'caption', bits.filter(Boolean).join(' · ')));
  fold.appendChild(sum);
  const body = el('div', 'order-body');

  // the order: its number and day, and square's full id to find it in the dashboard
  body.appendChild(orderPart('order',
    el('p', 'body-sm', 'order ' + o.number + ', placed ' + orderDay(o.date) + '.'),
    el('p', 'caption', 'square order id: ' + o.id)));

  // what's in it, and how it ships
  const what = el('ul', 'order-items');
  o.items.forEach((it) => what.appendChild(el('li', null, (it.qty > 1 ? it.qty + ' × ' : '') + it.name + (it.names ? ', names to paint: "' + it.names + '"' : ''))));
  const how = [];
  // a board comes from printful on its own, its shipping in its price: only pins go out from here
  const board = o.items.some((it) => /pin board/.test(it.name));
  if (o.pickup) how.push('pickup or drop-off: nothing to mail.' + (o.promo ? ' promo code ' + o.promo + '.' : ''));
  else if (o.shipping === 'board') how.push('just a board: printful ships it, with its shipping in its price.');
  else if (o.shipping === 'stamped mail') how.push('just stickers: stamped mail, no tracking number needed.');
  else if (o.shipping) how.push('usps ' + o.shipping + ' shipping' + (board ? ' for the pins. the board ships on its own from printful.' : '.'));
  if (o.preorder) how.push('has a pre-order: the whole order ' + (o.pickup ? 'is ready' : 'ships') + ' together' + (o.expected ? ' around ' + orderDay(o.expected) : '') + '.');
  body.appendChild(orderPart('what\'s in it', what, how.length ? el('p', 'caption', how.join(' ')) : null));

  // the collector's path: this buyer reached 6 pins, and their little extra rides along with this order
  if (o.pathGift) {
    body.appendChild(orderPart('collector\'s path',
      el('p', 'body-sm', 'this collector reached 6 pins. tuck their little extra into this order (an upgraded backing card, a mini sticker sheet).'),
      el('p', 'caption', 'marking the order ' + (o.pickup ? 'handed over' : 'shipped') + ' counts the extra as sent.')));
  }

  // a pre-order whose date moved since it was paid for: tell the buyer, and the date moves on the square order too
  if (o.moved) body.appendChild(orderPart('new pre-order date', movedPart(o, data)));

  // the buyer. on a gift, the name is the person it's going to; the email is always the buyer's
  body.appendChild(orderPart('buyer',
    el('p', 'body-sm', (o.gift ? 'going to: ' : 'name: ') + (o.name || '')),
    el('p', 'body-sm notify-email', 'email: ' + o.email)));

  // nothing to mail: no address, no tracking number, just "mark handed over"
  if (o.pickup) {
    body.appendChild(handOverPart(o));
    fold.appendChild(body);
    return fold;
  }

  // where it ships, with a button to copy the address for the label
  const copy = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'copy the address');
  copy.type = 'button';
  const copied = el('span', 'caption');
  copied.setAttribute('role', 'status');
  copy.addEventListener('click', async () => {
    const a = o.address;
    const text = [o.name, a.line1, a.line2, a.city + ', ' + a.state + ' ' + a.zip].filter(Boolean).join('\n');
    try { await navigator.clipboard.writeText(text); copied.textContent = 'copied.'; } catch (e) { copied.textContent = 'your browser wouldn\'t copy. you can select it instead.'; }
  });
  const copyRow = el('div', 'admin-actions');
  copyRow.append(copy, copied);
  body.appendChild(orderPart('ships to', addressLines(o.name, o.address), copyRow));

  // a gift: the card to write, and "card written"
  if (o.gift) body.appendChild(orderPart('gift card', giftCard(o.id, o.number, o.giftNote)));
  const photos = emojiPhotosPart(o);
  if (photos) body.appendChild(photos);

  // shipping it: the tracking number, "mark shipped", and the email the buyer will get
  const form = el('form', 'admin-actions order-ship');
  const id = 'track-' + o.id;
  const lab = el('label', 'sr-only', 'usps tracking number for order ' + o.number);
  lab.htmlFor = id;
  const input = el('input');
  input.id = id;
  input.type = 'text';
  input.placeholder = 'usps tracking number';
  input.autocomplete = 'off';
  input.maxLength = 60;
  const go = el('button', 'jka-btn jka-btn--sm', 'mark shipped');
  go.type = 'submit';
  const note = el('span', 'caption');
  note.setAttribute('role', 'status');
  form.append(lab, input, go, note);
  // nothing but stickers: it can go in a stamped envelope, with no tracking number to type
  const stamp = o.stampedPreview ? el('button', 'jka-btn jka-btn--sm', 'sent by stamped mail') : null;
  if (stamp) {
    stamp.type = 'button';
    go.classList.add('jka-btn--quiet');
    stamp.addEventListener('click', () => ship({ stamped: true }, 'stamped mail, no tracking number'));
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = input.value.replace(/[\s-]/g, '');
    if (!/^[A-Za-z0-9]{8,40}$/.test(t)) { note.textContent = 'that tracking number doesn\'t look right.'; input.focus(); return; }
    ship({ tracking: t }, 'tracking: ' + t);
  });
  async function ship(how, words) {
    if (!confirm('mark order ' + o.number + ' shipped' + (data.email ? ' and email ' + o.email : '') + '?\n' + words)) return;
    go.disabled = true;
    if (stamp) stamp.disabled = true;
    note.textContent = 'sending.';
    try {
      const res = await api('POST', '/api/admin/orders', { id: o.id, ...how });
      openOrders.delete(o.id);
      paintOrders(res, 'order ' + o.number + ' is marked shipped' + (res.emailed ? ' and ' + o.email + ' has the email.' : '.'));
      // a gift's card went in the box: the server ticked it off, so fetch the cards again
      if (o.gift) loadGifts();
    } catch (err) {
      const why = err.data && err.data.error;
      note.textContent = why === 'already shipped' ? 'this one is already marked shipped.'
        : why === 'email limit' ? 'today\'s emails are used up. try again tomorrow.'
        : why === 'tracking' ? 'that tracking number doesn\'t look right.'
        : why === 'needs tracking' ? 'this one needs a tracking number.'
        : 'that didn\'t go through. press it again: the email won\'t go out twice.';
      go.disabled = false;
      if (stamp) stamp.disabled = false;
    }
  }
  // what the buyer will get, word for word (with a stand-in tracking number)
  const peekAt = (words, mail) => {
    const peek = el('details', 'notify-preview');
    peek.appendChild(el('summary', 'link-btn', words));
    peek.appendChild(el('p', 'caption', 'subject: ' + mail.subject));
    const frame = el('iframe', 'notify-preview-frame');
    frame.setAttribute('sandbox', '');
    frame.title = 'the "on its way" email for order ' + o.number + (stamp ? ' (' + words + ')' : '');
    frame.srcdoc = mail.html;
    peek.appendChild(frame);
    return peek;
  };
  const gets = 'the buyer gets the "on its way" email' + (o.gift ? ', and the gift card counts as written' : '') + '.';
  if (stamp) {
    const row = el('div', 'admin-actions');
    row.append(stamp, note);
    body.appendChild(orderPart('ship it',
      el('p', 'caption', 'just stickers, so a stamped envelope is fine. ' + gets + ' it says there\'s no tracking number.'), row,
      peekAt('see the stamped mail email', o.stampedPreview),
      el('p', 'caption', 'sent it with tracking instead? type the usps tracking number.'), form,
      peekAt('see the tracking email', o.preview)));
  } else {
    body.appendChild(orderPart('ship it', el('p', 'caption', 'type the usps tracking number. ' + gets), form, peekAt('see the email', o.preview)));
  }

  fold.appendChild(body);
  return fold;
}

// a pickup or drop-off order (a promo code): one button once they have it. they're standing right there, so no email
function handOverPart(o) {
  const row = el('div', 'admin-actions');
  const go = el('button', 'jka-btn jka-btn--sm', 'mark handed over');
  go.type = 'button';
  const note = el('span', 'caption');
  note.setAttribute('role', 'status');
  row.append(go, note);
  go.addEventListener('click', async () => {
    if (!confirm('mark order ' + o.number + ' handed over to ' + (o.name || o.email) + '?')) return;
    go.disabled = true;
    note.textContent = 'saving.';
    try {
      const res = await api('POST', '/api/admin/orders', { id: o.id, handed: true });
      openOrders.delete(o.id);
      paintOrders(res, 'order ' + o.number + ' is marked handed over.');
    } catch (err) {
      note.textContent = err.data && err.data.error === 'already shipped' ? 'this one is already marked handed over.' : 'that didn\'t save. try again in a moment.';
      go.disabled = false;
    }
  });
  return orderPart('hand it over', el('p', 'caption', 'write to them to sort out a time (the thank-you email says you will), then press this once they have it. it finishes the order in square and sends no email.'), row);
}

// "the date moved from dec 15 to jan 10", the button that emails it, and the email word for word
function movedPart(o, data) {
  const wrap = el('div', 'order-moved');
  const day = (d) => orderDay(d + 'T12:00:00');
  wrap.appendChild(el('p', 'body-sm', 'the pre-order date moved since this was paid for: it said around ' + day(o.moved.from) +
    ', now around ' + day(o.moved.to) + '.'));
  const row = el('div', 'admin-actions');
  const go = el('button', 'jka-btn jka-btn--sm', data.email ? 'email the new date' : 'update the date in square');
  go.type = 'button';
  const note = el('span', 'caption');
  note.setAttribute('role', 'status');
  row.append(go, note);
  wrap.appendChild(row);
  go.addEventListener('click', async () => {
    if (!confirm((data.email ? 'email ' + o.email + ' that order ' + o.number + ' now ships around ' : 'move order ' + o.number + ' to ') + day(o.moved.to) + '?')) return;
    go.disabled = true;
    note.textContent = 'sending.';
    try {
      const res = await api('POST', '/api/admin/orders', { id: o.id, moved: true });
      paintOrders(res, 'order ' + o.number + ' now ships around ' + day(res.date) + (res.emailed ? ' and ' + o.email + ' has the email.' : '.'));
    } catch (err) {
      const why = err.data && err.data.error;
      note.textContent = why === 'email limit' ? 'today\'s emails are used up. try again tomorrow.'
        : why === 'not moved' ? 'its date is already up to date.'
        : 'that didn\'t go through. press it again: the email won\'t go out twice.';
      go.disabled = false;
    }
  });
  const peek = el('details', 'notify-preview');
  peek.appendChild(el('summary', 'link-btn', 'see the email'));
  peek.appendChild(el('p', 'caption', 'subject: ' + o.moved.preview.subject));
  const frame = el('iframe', 'notify-preview-frame');
  frame.setAttribute('sandbox', '');
  frame.title = 'the "new date" email for order ' + o.number;
  frame.srcdoc = o.moved.preview.html;
  peek.appendChild(frame);
  wrap.appendChild(peek);
  return wrap;
}

async function loadOrders() {
  try { paintOrders(await api('GET', '/api/admin/orders')); } catch (e) { $('[data-orders-state]').textContent = RESTING; }
}

/* ---------- gift cards: the note to write by hand, shown inside its order in "orders to ship" ---------- */
// the card box for one gift order: the note to write, and "card written" to tick it off
function giftCard(id, number, orderNote) {
  const box = el('div', 'gift-card');
  const card = giftCards && giftCards.find((g) => g.id === id);
  const message = card ? card.message : (orderNote || '');
  box.appendChild(el('p', 'gift-note', message ? '\u201c' + message + '\u201d' : 'no note: a blank card.'));
  if (!giftCards) { box.appendChild(el('p', 'caption', 'one moment.')); return box; }
  if (!card) { box.appendChild(el('p', 'caption gift-card-done', 'card written.')); return box; }
  const actions = el('div', 'admin-actions');
  const done = el('button', 'jka-btn jka-btn--sm jka-btn--quiet', 'card written');
  done.type = 'button';
  done.setAttribute('aria-label', 'card written for order ' + number);
  const note = el('span', 'caption');
  note.setAttribute('role', 'status');
  done.addEventListener('click', async () => {
    done.disabled = true;
    try { paintGifts(await api('POST', '/api/admin/gifts', { id })); } catch (e) {
      note.textContent = 'that didn\'t save. try again in a moment.';
      done.disabled = false;
    }
  });
  actions.append(done, note);
  box.appendChild(actions);
  return box;
}

function paintGifts(data) {
  giftCards = data.square ? data.gifts : [];
  if (shipData) paintOrders(shipData, shipDone);
  // cards for gift orders that aren't waiting to ship any more: still to write, so they aren't missed
  const box = $('[data-gift-list]');
  box.textContent = '';
  const waiting = new Set(((shipData && shipData.orders) || []).map((o) => o.id));
  const left = giftCards.filter((g) => !waiting.has(g.id));
  const group = $('[data-gift-group]');
  group.hidden = !shipData || !left.length;
  if (group.hidden) return;
  $('[data-cards-count]').textContent = String(left.length);
  box.appendChild(el('p', 'caption', 'gift orders already marked shipped (in square, say) whose card wasn\'t ticked off here.'));
  left.forEach((g) => {
    const fold = el('details', 'order-fold');
    const sum = el('summary', 'order-summary');
    sum.appendChild(el('span', 'order-summary-name', 'order ' + g.number));
    sum.appendChild(el('span', 'caption', [orderDay(g.date), 'gift card'].filter(Boolean).join(' · ')));
    fold.appendChild(sum);
    const body = el('div', 'order-body');
    body.appendChild(orderPart('buyer', el('p', 'body-sm', 'going to: ' + g.name), el('p', 'body-sm notify-email', 'email: ' + g.email)));
    body.appendChild(orderPart('ships to', addressLines(g.name, g.address)));
    body.appendChild(orderPart('gift card', giftCard(g.id, g.number)));
    fold.appendChild(body);
    box.appendChild(fold);
  });
}

async function loadGifts() {
  try { paintGifts(await api('GET', '/api/admin/gifts')); } catch (e) { /* the orders still show; their cards say "one moment." */ }
}

/* ---------- the folds in "orders to ship", and the order history ---------- */
// which folds are open is kept in this browser (to ship starts open, the others shut). storage can come back empty
const GROUPS_KEY = 'jka_admin_order_groups';
function wireOrderGroups() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(GROUPS_KEY) || '{}') || {}; } catch (e) { saved = {}; }
  document.querySelectorAll('[data-order-group]').forEach((d) => {
    const name = d.dataset.orderGroup;
    if (typeof saved[name] === 'boolean') d.open = saved[name];
    d.addEventListener('toggle', () => {
      saved[name] = d.open;
      try { localStorage.setItem(GROUPS_KEY, JSON.stringify(saved)); } catch (e) {}
      // the history is only read from square when it's opened, a page at a time
      if (name === 'history' && d.open && !historyLoaded) loadHistory();
    });
  });
  const more = $('[data-history-more]');
  more.addEventListener('click', () => loadHistory(historyCursor));
  $('[data-history-removed-toggle]').addEventListener('click', toggleRemoved);
  if ($('[data-history-group]').open) loadHistory();
}

let historyLoaded = false;
let historyCursor = null;
let historyCount = 0;
let historyBusy = false;
async function loadHistory(cursor) {
  if (historyBusy) return;
  historyBusy = true;
  const state = $('[data-history-state]');
  const more = $('[data-history-more]');
  more.disabled = true;
  state.textContent = 'one moment.';
  try {
    const data = await api('GET', '/api/admin/orders/history' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''));
    historyLoaded = true;
    const box = $('[data-history-list]');
    if (!cursor) { box.textContent = ''; historyCount = 0; }
    if (!data.square) { state.textContent = 'square isn\'t set up yet, so there are no orders to show.'; more.hidden = true; return; }
    data.orders.forEach((o) => box.appendChild(historyRow(o)));
    historyCount += data.orders.length;
    historyCursor = data.cursor;
    more.hidden = !data.cursor;
    state.textContent = historyCount ? 'showing ' + historyCount + (historyCount === 1 ? ' order.' : ' orders.') + (data.cursor ? '' : ' that\'s all of them.')
      : 'nothing shipped yet.';
  } catch (e) {
    state.textContent = 'the history didn\'t load. close it and open it again in a moment.';
    historyLoaded = false;
  } finally {
    more.disabled = false;
    historyBusy = false;
  }
}

// one shipped order, folded: number, day it shipped and its tags; opened, what went, to whom and the tracking number
// removed: true for the "removed orders" list, whose button puts one back
function historyRow(o, removed) {
  const fold = el('details', 'order-fold');
  const sum = el('summary', 'order-summary');
  sum.appendChild(el('span', 'order-summary-name', 'order ' + o.number));
  const count = o.items.reduce((n, it) => n + it.qty, 0);
  const went = o.pickup ? 'handed over ' : 'shipped ';
  const bits = [o.shippedAt ? went + orderDay(o.shippedAt) : orderDay(o.date), count + (count === 1 ? ' item' : ' items')];
  if (o.gift) bits.push('gift');
  if (o.preorder) bits.push('pre-order');
  if (o.refundedAll) bits.push(o.shipped ? 'refunded' : 'refunded · not shipped');
  else if (o.refunded) bits.push('partly refunded');
  sum.appendChild(el('span', 'caption', bits.filter(Boolean).join(' · ')));
  fold.appendChild(sum);
  const body = el('div', 'order-body');
  body.appendChild(orderPart('order',
    el('p', 'body-sm', 'order ' + o.number + ', placed ' + orderDay(o.date) + (o.shippedAt ? ', ' + went + orderDay(o.shippedAt) : '') + '.'),
    o.total !== null ? el('p', 'body-sm', 'total paid: ' + money(o.total) + (o.refundedAll ? ', refunded in full' + (o.shipped ? '.' : o.pickup ? ' before it was handed over.' : ' before it shipped.') : o.refunded ? ' (part of it refunded: see square).' : '.')) : null,
    el('p', 'caption', 'square order id: ' + o.id)));
  const what = el('ul', 'order-items');
  o.items.forEach((it) => what.appendChild(el('li', null, (it.qty > 1 ? it.qty + ' × ' : '') + it.name + (it.names ? ', names to paint: "' + it.names + '"' : ''))));
  body.appendChild(orderPart('what was in it', what, o.shipping ? el('p', 'caption', o.pickup ? 'pickup or drop-off.' + (o.promo ? ' promo code ' + o.promo + '.' : '') : o.shipping === 'board' ? 'just a board, sent by printful.' : o.shipping === 'stamped mail' ? 'stamped mail.' : 'usps ' + o.shipping + ' shipping.') : null));
  body.appendChild(orderPart('buyer',
    el('p', 'body-sm', (o.gift ? 'went to: ' : 'name: ') + (o.name || '')),
    el('p', 'body-sm notify-email', 'email: ' + o.email)));
  if (!o.pickup) body.appendChild(orderPart(o.shipped ? 'shipped to' : 'was going to', addressLines(o.name, o.address)));
  if (o.gift) body.appendChild(orderPart('gift card', el('p', 'gift-note', o.giftNote ? '\u201c' + o.giftNote + '\u201d' : 'no note: a blank card.')));
  const photos = emojiPhotosPart(o);
  if (photos) body.appendChild(photos);
  if (o.tracking) {
    const a = el('a', null, o.tracking);
    a.href = 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' + encodeURIComponent(o.tracking);
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', 'track order ' + o.number + ' on usps.com (opens a new tab)');
    const p = el('p', 'order-track', 'usps tracking: ');
    p.appendChild(a);
    body.appendChild(orderPart('tracking', p));
  } else if (!o.pickup) {
    body.appendChild(orderPart('tracking', el('p', 'caption', !o.shipped ? 'not shipped, so no tracking number.'
      : o.shipping === 'stamped mail' ? 'sent by stamped mail, so no tracking number.' : 'no tracking number on this one (marked shipped in square, say).')));
  }
  body.appendChild(hideButton(o, fold, removed));
  fold.appendChild(body);
  return fold;
}

// "remove from history": hides the order on this page only (it stays in square). an undo line takes its place
function hideButton(o, fold, removed) {
  const row = el('div', 'admin-actions');
  const btn = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', removed ? 'put back in history' : 'remove from history');
  btn.type = 'button';
  const note = el('p', 'form-msg', '');
  note.hidden = true;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    note.hidden = true;
    try {
      await api('POST', '/api/admin/orders/history', { id: o.id, removed: !removed });
    } catch (e) {
      btn.disabled = false;
      note.textContent = 'that didn\'t save. try again in a moment.';
      note.hidden = false;
      return;
    }
    btn.disabled = false;
    // the order's place in the list, with a way back
    const line = el('p', 'body-sm history-gone', 'order ' + o.number + (removed ? ' is back in the history. ' : ' removed from the history. it\'s still in square. '));
    line.setAttribute('role', 'status');
    if (!removed) {
      const undo = el('button', 'linklike', 'undo');
      undo.type = 'button';
      undo.addEventListener('click', async () => {
        undo.disabled = true;
        try { await api('POST', '/api/admin/orders/history', { id: o.id, removed: false }); } catch (e) {
          undo.disabled = false;
          line.firstChild.textContent = 'order ' + o.number + ' removed from the history. the undo didn\'t save, try again. ';
          return;
        }
        line.replaceWith(fold);
        fold.querySelector('summary').focus();
      });
      line.appendChild(undo);
    } else {
      // back in the main list: read it again when it's next opened
      historyLoaded = false;
      if ($('[data-history-group]').open) loadHistory();
    }
    fold.replaceWith(line);
    const focusable = line.querySelector('button');
    if (focusable) focusable.focus();
  });
  row.appendChild(btn);
  row.appendChild(note);
  return row;
}

// the orders taken out of the history, read from square when asked for
async function toggleRemoved() {
  const toggle = $('[data-history-removed-toggle]');
  const box = $('[data-history-removed]');
  const open = toggle.getAttribute('aria-expanded') !== 'true';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? 'hide removed orders' : 'show removed orders';
  box.hidden = !open;
  if (!open) return;
  const state = $('[data-history-removed-state]');
  const list = $('[data-history-removed-list]');
  list.textContent = '';
  state.textContent = 'one moment.';
  try {
    const data = await api('GET', '/api/admin/orders/history?removed=1');
    data.orders.forEach((o) => list.appendChild(historyRow(o, true)));
    state.textContent = data.orders.length ? data.orders.length + (data.orders.length === 1 ? ' removed order.' : ' removed orders.') : 'no removed orders.';
  } catch (e) {
    state.textContent = 'the removed orders didn\'t load. try again in a moment.';
  }
}

/* ---------- featured: what turns in the carousel at the top of the shop ---------- */
// picks keep the order they were ticked in, which is the order they stand on the ring
let picks = [];
let featuredMax = 8;

function stockWords(p, picked) {
  if (p.preorder) return 'on pre-order';
  if (p.available === false) return 'not available';
  if (!p.linked) return 'not linked to square';
  if (p.stock > 0) return p.stock + ' in stock';
  return picked ? "sold out, hidden from the carousel until it's back" : 'sold out';
}

function paintFeatured(data) {
  const note = $('[data-featured-note]');
  const form = $('[data-featured-form]');
  featuredMax = data.max || 8;
  if (!data.stockKnown) {
    form.hidden = true;
    note.textContent = 'we could not read the stock from square just now, so nothing can be picked. try again in a moment.';
    return;
  }
  const known = new Set(data.products.map((p) => p.slug));
  picks = (data.featured || []).filter((s) => known.has(s));
  note.textContent = '';
  const list = $('[data-feature-list]');
  list.textContent = '';
  const rows = [];
  const section = (title, items) => {
    if (!items.length) return;
    list.appendChild(el('p', 'link-series-title feature-head', title));
    items.forEach((p) => {
      const row = el('label', 'feature-row');
      const box = el('input');
      box.type = 'checkbox';
      box.value = p.slug;
      box.checked = picks.includes(p.slug);
      const order = el('span', 'feature-order');
      order.setAttribute('aria-hidden', 'true');
      const words = el('span', 'feature-words');
      const name = el('span', 'feature-name', p.slug === 'golden' ? 'goldie' : p.name);
      const stock = el('span', 'caption');
      words.append(name, stock);
      row.append(box, order, words);
      list.appendChild(row);
      rows.push({ p, box, order, stock });
      box.addEventListener('change', () => {
        picks = box.checked ? picks.concat(p.slug) : picks.filter((s) => s !== p.slug);
        $('[data-featured-saved]').textContent = '';
        refresh();
      });
    });
  };
  // every product, grouped the same way as the square links above
  SERIES.forEach((s) => section(s.title, data.products.filter((p) => p.kind === 'pin' && p.series === s.id)));
  section('other pins', data.products.filter((p) => p.kind === 'pin' && !SERIES.some((s) => s.id === p.series)));
  section('stickers', data.products.filter((p) => p.kind === 'sticker'));
  section('pin boards', data.products.filter((p) => p.kind === 'board'));
  section('everything else', data.products.filter((p) => p.kind !== 'pin' && p.kind !== 'board'));

  function refresh() {
    const full = picks.length >= featuredMax;
    rows.forEach(({ p, box, order, stock }) => {
      const picked = picks.includes(p.slug);
      // a sold-out pick can be unticked, never newly ticked; when eight are picked the rest wait
      box.disabled = !picked && (p.stock <= 0 || full);
      order.textContent = picked ? String(picks.indexOf(p.slug) + 1) : '';
      stock.textContent = stockWords(p, picked);
      box.closest('.feature-row').classList.toggle('is-off', box.disabled);
    });
    $('[data-featured-count]').textContent = picks.length + ' of ' + featuredMax + ' picked.';
  }
  refresh();
  form.hidden = false;
}

function wireFeatured() {
  const form = $('[data-featured-form]');
  const saved = $('[data-featured-saved]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    saved.textContent = 'saving.';
    try {
      paintFeatured(await api('POST', '/api/admin/featured', { slugs: picks }));
      saved.textContent = 'saved. the shop shows it within a minute.';
    } catch (err) {
      const why = err.data && err.data.error;
      saved.textContent = why === 'sold out'
        ? 'one of those just sold out, so it could not be picked. the list has been refreshed.'
        : why === 'too many' ? 'eight is the most the carousel holds.' : "that didn't save. try again in a moment.";
      if (why === 'sold out') loadFeatured();
    }
    btn.disabled = false;
  });
}

async function loadFeatured() {
  try { paintFeatured(await api('GET', '/api/admin/featured')); } catch (e) {
    $('[data-featured-form]').hidden = true;
    $('[data-featured-note]').textContent = RESTING;
  }
}

async function loadProducts() {
  try { paintProducts(await api('GET', '/api/admin/products')); } catch (e) {
    $('[data-products-note]').textContent = RESTING;
  }
}

/* ---------- reviews waiting for a look ---------- */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function dateText(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) + ', ' + m[1] : '';
}
function pinName(slug) { return (slug === 'golden' ? 'goldie' : slug.replace(/-/g, ' ')) + ' pin'; }

// a review's photos, fetched with the owner's ticket (they aren't public until approved). tap one to see it full size
function reviewPhotos(r) {
  const row = el('div', 'admin-review-photos');
  r.photos.forEach(async (ph, i) => {
    const link = el('a');
    link.target = '_blank';
    link.rel = 'noopener';
    const img = el('img');
    img.alt = 'photo ' + (i + 1) + ' of ' + r.photos.length + ' with the review by ' + r.name;
    img.width = 96;
    img.height = 96;
    link.appendChild(img);
    row.appendChild(link);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/photo?id=' + encodeURIComponent(ph.id), { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error('photo ' + res.status);
      const url = URL.createObjectURL(await res.blob());
      img.src = url;
      link.href = url;
    } catch (e) { link.replaceWith(el('span', 'caption', "photo " + (i + 1) + " didn't load.")); }
  });
  return row;
}

function paintReviews(list) {
  const box = $('[data-review-list]');
  box.textContent = '';
  if (!list.length) { box.appendChild(el('p', 'body-sm muted', 'no reviews waiting. all caught up.')); return; }
  list.forEach((r) => {
    const item = el('article', 'admin-review');
    const stars = el('p', 'admin-review-stars', '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating));
    stars.setAttribute('aria-label', r.rating + ' out of 5 stars');
    item.append(el('p', 'admin-review-pin', pinName(r.slug)), stars);
    item.appendChild(el('p', 'review-text', r.text || '(stars only, no words.)'));
    if (r.photos && r.photos.length) item.appendChild(reviewPhotos(r));
    item.appendChild(el('p', 'caption', r.name + (r.guest ? ' (a guest, no account)' : '') + (dateText(r.date) ? ', ' + dateText(r.date) : '') + '.'));
    const row = el('div', 'admin-actions');
    const note = el('span', 'caption');
    note.setAttribute('role', 'status');
    const decide = (status, word) => {
      const b = el('button', status === 'approved' ? 'jka-btn jka-btn--sm' : 'jka-btn jka-btn--quiet jka-btn--sm', word);
      b.type = 'button';
      b.setAttribute('aria-label', word + ' the review of the ' + pinName(r.slug) + ' by ' + r.name);
      b.addEventListener('click', async () => {
        row.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        try {
          await api('POST', '/api/admin/reviews', { id: r.id, status });
          if (status === 'approved') loadHomeReviews();
          row.textContent = '';
          row.appendChild(el('span', 'caption', status === 'approved' ? 'approved. it shows on the pin within ten minutes.' : 'hidden. it will not show.'));
        } catch (e) {
          row.querySelectorAll('button').forEach((x) => { x.disabled = false; });
          note.textContent = "that didn't save. try again in a moment.";
        }
      });
      return b;
    };
    row.append(decide('approved', 'approve'), decide('hidden', 'hide'), note);
    item.appendChild(row);
    box.appendChild(item);
  });
}

async function loadReviews() {
  try { paintReviews((await api('GET', '/api/admin/reviews')).reviews || []); } catch (e) {
    $('[data-review-list]').textContent = RESTING;
  }
}

/* ---------- reviews on the home page: the owner's picks for "kind words." (server/reviews.js) ---------- */
// like a "staff picks" shelf: tick the ones to show. with none ticked, the home page picks the newest good ones itself
function paintHomeReviews(data) {
  const box = $('[data-home-reviews]');
  const said = $('[data-home-reviews-said]');
  const list = data.reviews || [];
  const max = data.max || 6;
  const picked = list.filter((r) => r.homePage).length;
  box.textContent = '';
  said.textContent = !list.length ? ''
    : picked ? picked + ' of ' + max + ' ticked. the home page shows only these.'
    : 'none ticked, so the home page shows the ' + max + ' newest 4 and 5 star reviews with words.';
  if (!list.length) { box.appendChild(el('p', 'body-sm muted', 'no approved reviews yet.')); return; }
  list.forEach((r) => {
    const item = el('article', 'admin-review');
    const stars = el('p', 'admin-review-stars', '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating));
    stars.setAttribute('aria-label', r.rating + ' out of 5 stars');
    item.append(el('p', 'admin-review-pin', pinName(r.slug)), stars);
    item.appendChild(el('p', 'review-text', r.text || '(stars only, no words.)'));
    item.appendChild(el('p', 'caption', r.name + (r.guest ? ' (a guest, no account)' : '') + (dateText(r.date) ? ', ' + dateText(r.date) : '') + '.'));
    const row = el('label', 'feature-row');
    const tick = el('input');
    tick.type = 'checkbox';
    tick.checked = r.homePage;
    // stars-only reviews have nothing to show; a full shelf takes no more until one comes off
    tick.disabled = !r.text || (!r.homePage && picked >= max);
    row.append(tick, el('span', 'body-sm', !r.text ? 'no words, so it can\'t go on the home page.'
      : tick.disabled ? 'show on the home page (untick one first: ' + max + ' is the most).' : 'show on the home page'));
    tick.addEventListener('change', async () => {
      tick.disabled = true;
      said.textContent = 'saving.';
      try {
        paintHomeReviews(await api('POST', '/api/admin/reviews/home-page', { id: r.id, home_page: tick.checked }));
      } catch (e) {
        tick.checked = !tick.checked;
        tick.disabled = false;
        said.textContent = e.data && e.data.error === 'full' ? max + ' are ticked already. untick one first.'
          : "that didn't save. try again in a moment.";
      }
    });
    item.appendChild(row);
    box.appendChild(item);
  });
}

async function loadHomeReviews() {
  try { paintHomeReviews(await api('GET', '/api/admin/reviews/shown')); } catch (e) {
    $('[data-home-reviews]').textContent = RESTING;
  }
}

/* ---------- back in stock emails: "tell me when it's back" for sold-out sizes (server/restock.js) ---------- */
function paintRestock(data, note) {
  const state = $('[data-restock-state]');
  const box = $('[data-restock-list]');
  box.textContent = '';
  const sizes = data.sizes || [];
  const waiting = sizes.reduce((n, x) => n + x.waiting, 0);
  state.textContent = note || (!data.configured ? 'email isn\'t set up yet, so nothing can be sent (see docs/setup/email.md).'
    : !sizes.length ? 'no one is waiting for a size to come back.'
    : waiting === 1 ? 'one person is waiting.' : waiting + ' people are waiting.');
  sizes.forEach((x) => {
    const fold = el('details', 'admin-restock-size');
    const sum = el('summary');
    sum.appendChild(el('strong', null, x.name));
    sum.appendChild(el('span', 'caption', ' · ' + x.waiting + ' waiting' + (x.emailed ? ', ' + x.emailed + ' emailed' : '') + ' · ' + (x.stock > 0 ? x.stock + ' in stock now' : 'still sold out')));
    fold.appendChild(sum);
    const list = el('ul', 'admin-restock-people');
    x.people.forEach((pp) => {
      const li = el('li');
      li.appendChild(el('span', null, pp.email + (pp.sent ? ' (emailed ' + requestDay(pp.sent) + ')' : ' (since ' + requestDay(pp.at) + ')')));
      const rm = el('button', 'link-btn', 'remove');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'take ' + pp.email + ' off the ' + x.name + ' list');
      rm.addEventListener('click', async () => {
        if (!confirm('take ' + pp.email + ' off this list?')) return;
        rm.disabled = true;
        try { paintRestock(await api('DELETE', '/api/admin/restock/person', { key: x.key, email: pp.email })); } catch (e) { rm.disabled = false; state.textContent = "that didn't come off. try again in a moment."; }
      });
      li.appendChild(rm);
      list.appendChild(li);
    });
    fold.appendChild(list);
    if (x.preview) fold.appendChild(el('p', 'caption', 'the email: "' + x.preview.subject + '" ' + x.preview.text.split('\n\n')[1]));
    const send = el('button', 'jka-btn jka-btn--sm', 'send "it\'s back" to ' + x.waiting);
    send.type = 'button';
    const why = !data.configured ? 'email isn\'t set up yet.' : !x.waiting ? 'everyone has had theirs.' : !(x.stock > 0) ? 'still sold out in square: send once it\'s restocked.' : !data.open ? 'the shop is closed: open it first.' : '';
    send.disabled = !!why;
    fold.appendChild(send);
    if (why) fold.appendChild(el('p', 'caption', why));
    send.addEventListener('click', async () => {
      send.disabled = true;
      try {
        const r = await api('POST', '/api/admin/restock', { key: x.key });
        paintRestock(r, 'sent ' + r.sent + (r.left ? '. ' + r.left + ' still waiting (today\'s email allowance ran out): send again tomorrow.' : '.'));
      } catch (e) { send.disabled = false; state.textContent = "that didn't send. try again in a moment."; }
    });
    box.appendChild(fold);
  });
}
async function loadRestock() {
  try { paintRestock(await api('GET', '/api/admin/restock')); } catch (e) { $('[data-restock-state]').textContent = RESTING; }
}

/* ---------- pin requests: pins people asked us to make (server/pin-requests.js) ---------- */
// "november 9, 2026"
function requestDay(at) {
  const d = new Date(at);
  if (isNaN(d)) return '';
  return FULL_MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
}
function paintRequests(data) {
  const state = $('[data-requests-state]');
  const box = $('[data-requests-list]');
  box.textContent = '';
  const rows = data.requests || [];
  state.textContent = !rows.length ? 'no requests yet.' : rows.length === 1 ? 'one request.' : rows.length + ' requests.';
  rows.forEach((r) => {
    const item = el('article', 'admin-request');
    const head = el('p', 'admin-request-head');
    head.appendChild(el('strong', null, r.setName));
    const day = requestDay(r.at);
    if (day) head.appendChild(el('span', 'caption', day));
    item.appendChild(head);
    item.appendChild(el('p', 'admin-request-about', r.about));
    const who = el('p', 'caption admin-request-who');
    who.appendChild(document.createTextNode((r.name || 'no name given') + '. '));
    if (r.email) {
      const a = el('a', null, r.email);
      a.href = 'mailto:' + r.email;
      who.appendChild(a);
    } else {
      who.appendChild(document.createTextNode('no email given.'));
    }
    item.appendChild(who);
    const rm = el('button', 'link-btn', 'remove');
    rm.type = 'button';
    rm.setAttribute('aria-label', 'remove this ' + r.setName + ' request');
    rm.addEventListener('click', async () => {
      if (!confirm('remove this request? it can\'t be undone.')) return;
      rm.disabled = true;
      try { paintRequests(await api('DELETE', '/api/admin/pin-requests', { id: r.id })); } catch (e) {
        rm.disabled = false;
        state.textContent = "that didn't come off. try again in a moment.";
      }
    });
    item.appendChild(rm);
    box.appendChild(item);
  });
}
async function loadRequests() {
  try { paintRequests(await api('GET', '/api/admin/pin-requests')); } catch (e) { $('[data-requests-state]').textContent = RESTING; }
}

/* ---------- promo codes: orders we hand over ourselves (server/promo-codes.js) ---------- */
// no percent and no dollar box on purpose: a code only takes the shipping off, never a pin's price
let promoData = null;
let promoSeq = 0;
const PROMO_SAYS = {
  code: 'a code is 3 to 20 letters and numbers, like FAMILY26.',
  taken: 'you already have that code (it may be with the hidden ones). pick another, or change that one.',
  note: 'that note is too long. 100 letters at most.',
  starts: 'pick the day it starts.',
  ends: 'that last day doesn\'t look right.',
  backwards: 'the last day is before the first one.',
  past: 'that last day has already passed.',
  max: 'how many orders is a whole number, or empty for no limit.',
  'still on': 'this one still works. turn it off first, then hide it.',
  'no such code': 'that code isn\'t there any more. reload the page.'
};
const promoWhy = (e) => PROMO_SAYS[e.data && e.data.error] || 'that didn\'t save. try again in a moment.';

// the boxes for a new code, or for changing one (c). save(body) does the saving; an error shows under the boxes
function promoFields(form, c, label, save, cancel) {
  const n = ++promoSeq;
  const add = (name, words, type, value, extra) => {
    const f = el('div', 'field');
    const lab = el('label', null, words);
    const input = el('input');
    input.id = lab.htmlFor = 'promo-' + name + '-' + n;
    input.type = type;
    input.value = value;
    Object.assign(input, extra || {});
    f.append(lab, input);
    form.appendChild(f);
    return input;
  };
  const code = c ? null : add('code', 'the code', 'text', '', { maxLength: 30, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, placeholder: 'FAMILY26' });
  const note = add('note', 'a note for yourself (optional)', 'text', c ? c.note : '', { maxLength: 100, autocomplete: 'off', placeholder: 'kitty\'s side' });
  const starts = add('starts', 'first day', 'date', c ? c.starts : promoData ? promoData.today : '');
  const ends = add('ends', 'last day (empty: no end)', 'date', c ? c.ends : '');
  const max = add('max', 'how many orders (empty: no limit)', 'number', c && c.max ? c.max : '', { min: 1, max: 10000, step: 1, inputMode: 'numeric' });
  const row = el('div', 'admin-actions promo-save');
  const go = el('button', 'jka-btn jka-btn--sm', label);
  go.type = 'submit';
  row.appendChild(go);
  if (cancel) {
    const no = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'cancel');
    no.type = 'button';
    no.addEventListener('click', cancel);
    row.appendChild(no);
  }
  const said = el('span', 'caption');
  said.setAttribute('role', 'status');
  row.appendChild(said);
  form.appendChild(row);
  form.onsubmit = async (e) => {
    e.preventDefault();
    // a half-typed date or number reads as empty, which would mean "no end" or "no limit": say so instead
    if (ends.validity.badInput) { said.textContent = PROMO_SAYS.ends; return; }
    if (max.validity.badInput || max.value === '0') { said.textContent = PROMO_SAYS.max; return; }
    go.disabled = true;
    said.textContent = 'saving.';
    try {
      await save({ code: c ? c.code : code.value, note: note.value, starts: starts.value, ends: ends.value, max: max.value ? Number(max.value) : 0 });
    } catch (err) { said.textContent = promoWhy(err); }
    go.disabled = false;
  };
  return code || note;
}

function wirePromo() {
  const form = $('[data-promo-form]');
  const fresh = () => {
    form.textContent = '';
    promoFields(form, null, 'make the code', async (body) => {
      const res = await api('POST', '/api/admin/promo-codes', body);
      paintPromos(res, 'code ' + res.made + ' is made.');
      fresh();
    });
  };
  // once the server has said what day it is, for "first day"
  wirePromo.fresh = fresh;
  $('[data-promo-hidden-toggle]').addEventListener('click', () => {
    const box = $('[data-promo-hidden]');
    box.hidden = !box.hidden;
    paintPromos(promoData);
  });
}

function promoDays(c) {
  const day = (d) => prettyDate(d, promoData.today);
  const begun = c.starts <= promoData.today;
  if (!c.ends) return (begun ? 'since ' : 'from ') + day(c.starts) + ', no end date';
  return day(c.starts) + ' to ' + day(c.ends);
}
const PROMO_STATUS = { live: 'on', scheduled: 'starts later', ended: 'ended', 'used up': 'used up', off: 'turned off' };

function promoCard(c) {
  const item = el('article', 'admin-request promo-code' + (c.status === 'live' ? ' is-live' : ''));
  const head = el('p', 'admin-request-head');
  head.append(el('strong', null, c.code), el('span', 'caption', PROMO_STATUS[c.status]));
  item.appendChild(head);
  if (c.note) item.appendChild(el('p', 'admin-request-about', c.note));
  item.appendChild(el('p', 'caption', promoDays(c) + '.'));
  item.appendChild(el('p', 'caption', (!c.uses ? 'not used yet' : 'used on ' + c.uses + (c.uses === 1 ? ' order' : ' orders')) + (c.max ? ', of ' + c.max + ' allowed' : '') +
    (c.uses ? '. ' + money(c.cents) + ' paid in all, last on ' + requestDay(c.lastUsedAt) : '') + '.'));

  const said = el('p', 'caption');
  said.setAttribute('role', 'status');
  const row = el('div', 'admin-actions promo-actions');
  const button = (words, press) => {
    const b = el('button', 'link-btn', words);
    b.type = 'button';
    b.setAttribute('aria-label', words + ', code ' + c.code);
    b.addEventListener('click', () => press(b));
    row.appendChild(b);
    return b;
  };
  const send = async (b, method, body, done) => {
    b.disabled = true;
    try { paintPromos(await api(method, '/api/admin/promo-codes', { code: c.code, ...body }), done); } catch (e) {
      said.textContent = promoWhy(e);
      b.disabled = false;
    }
  };
  button('change', () => {
    const form = el('form', 'admin-codes-form promo-form');
    form.noValidate = true;
    const first = promoFields(form, c, 'save', async (body) => paintPromos(await api('PATCH', '/api/admin/promo-codes', body), 'code ' + c.code + ' is saved.'),
      () => { form.replaceWith(row); row.querySelector('button').focus(); });
    row.replaceWith(form);
    first.focus();
  });
  if (c.on) button('turn off', (b) => send(b, 'PATCH', { on: false }, 'code ' + c.code + ' is turned off.'));
  else button('turn on', (b) => send(b, 'PATCH', { on: true }, 'code ' + c.code + ' is switched back on.'));
  // only one that has stopped working can be hidden, so none is working out of sight
  if (c.hidden) button('show again', (b) => send(b, 'PATCH', { hidden: false }, 'code ' + c.code + ' is back in the list.'));
  else if (c.status !== 'live' && c.status !== 'scheduled') button('hide', (b) => send(b, 'PATCH', { hidden: true }, 'code ' + c.code + ' is hidden.'));
  button('delete', (b) => {
    if (!confirm('delete code ' + c.code + ' for good? it stops working' + (c.uses ? ', and its count and list of orders go too. the orders stay in square' : '') + '. this can\'t be undone.')) return;
    send(b, 'DELETE', {}, 'code ' + c.code + ' is deleted.');
  });
  item.append(row, said);

  if (c.uses) {
    const fold = el('details', 'promo-uses');
    fold.appendChild(el('summary', 'link-btn', 'see the orders'));
    const list = el('ul', 'order-items');
    const state = el('p', 'caption', 'one moment.');
    fold.append(state, list);
    fold.addEventListener('toggle', async () => {
      if (!fold.open || list.children.length) return;
      try {
        const res = await api('GET', '/api/admin/promo-codes/uses?code=' + encodeURIComponent(c.code));
        list.textContent = '';
        res.uses.forEach((u) => list.appendChild(el('li', null, 'order ' + u.number + ', ' + requestDay(u.at) + ', ' + money(u.cents))));
        state.textContent = res.uses.length < c.uses ? 'the newest ' + res.uses.length + '. what each came to when it was paid.' : 'what each came to when it was paid.';
      } catch (e) { state.textContent = 'these didn\'t load. close it and open it again in a moment.'; }
    });
    item.appendChild(fold);
  }
  return item;
}

function paintPromos(data, done) {
  promoData = data;
  const shown = data.codes.filter((c) => !c.hidden);
  const tucked = data.codes.filter((c) => c.hidden);
  const live = shown.filter((c) => c.status === 'live').length;
  $('[data-promo-state]').textContent = (done ? done + ' ' : '') + (!data.codes.length ? 'no codes yet.'
    : data.codes.length + (data.codes.length === 1 ? ' code' : ' codes') + ', ' + (live || 'none') + ' working today.');
  const list = $('[data-promo-list]');
  list.textContent = '';
  shown.forEach((c) => list.appendChild(promoCard(c)));
  const box = $('[data-promo-hidden]');
  const toggle = $('[data-promo-hidden-toggle]');
  $('[data-promo-hidden-wrap]').hidden = !tucked.length;
  toggle.textContent = (box.hidden ? 'show ' : 'put away ') + tucked.length + (tucked.length === 1 ? ' hidden code' : ' hidden codes');
  toggle.setAttribute('aria-expanded', String(!box.hidden));
  box.textContent = '';
  tucked.forEach((c) => box.appendChild(promoCard(c)));
}
async function loadPromo() {
  try { paintPromos(await api('GET', '/api/admin/promo-codes')); wirePromo.fresh(); } catch (e) { $('[data-promo-state]').textContent = RESTING; }
}

/* ---------- custom orders: pins of someone's own dog (server/custom-orders.js) ---------- */
function paintCustomOrders(data) {
  const state = $('[data-custom-state]');
  const box = $('[data-custom-list]');
  box.textContent = '';
  const rows = data.orders || [];
  state.textContent = !rows.length ? 'no custom orders yet.' : rows.length === 1 ? 'one custom order.' : rows.length + ' custom orders.';
  rows.forEach((o) => {
    const item = el('article', 'admin-request');
    const head = el('p', 'admin-request-head');
    head.appendChild(el('strong', null, o.quantity + ' pins of ' + o.dog));
    const day = requestDay(o.at);
    if (day) head.appendChild(el('span', 'caption', day));
    item.appendChild(head);
    o.lines.forEach(([label, words]) => {
      item.appendChild(el('p', 'caption', label));
      const p = el('p', 'admin-request-about');
      if (label === 'email') {
        const a = el('a', null, words);
        a.href = 'mailto:' + words;
        p.appendChild(a);
      } else p.textContent = words;
      item.appendChild(p);
    });
    item.appendChild(customPhotos(o));
    const rm = el('button', 'link-btn', 'remove');
    rm.type = 'button';
    rm.setAttribute('aria-label', 'remove the custom order for ' + o.dog);
    rm.addEventListener('click', async () => {
      if (!confirm('remove this custom order and its photos? it can\'t be undone.')) return;
      rm.disabled = true;
      try { paintCustomOrders(await api('DELETE', '/api/admin/custom-orders', { id: o.id })); } catch (e) {
        rm.disabled = false;
        state.textContent = "that didn't come off. try again in a moment.";
      }
    });
    item.appendChild(rm);
    box.appendChild(item);
  });
}
// fetched with the owner's ticket, since they're private. tap one to open it full size
function customPhotos(o) {
  const row = el('div', 'admin-review-photos');
  o.photos.forEach(async (id, i) => {
    const link = el('a');
    link.target = '_blank';
    link.rel = 'noopener';
    const img = el('img');
    img.alt = 'photo ' + (i + 1) + ' of ' + o.dog;
    img.width = 96;
    img.height = 96;
    link.appendChild(img);
    row.appendChild(link);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/custom-photo?id=' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error('photo ' + res.status);
      img.src = link.href = URL.createObjectURL(await res.blob());
    } catch (e) { link.replaceWith(el('span', 'caption', 'photo ' + (i + 1) + " didn't load.")); }
  });
  return row;
}
async function loadCustomOrders() {
  try { paintCustomOrders(await api('GET', '/api/admin/custom-orders')); } catch (e) { $('[data-custom-state]').textContent = RESTING; }
}

/* ---------- code cards: the card that goes with every pin (server/codes.js) ---------- */
// printed cards always point at the real shop, wherever this page happens to be open
const REGISTER_LINK = 'https://ourjkadventures.com/register?code=';
const sizeWords = (b) => (b.size && b.size !== 'standard' ? b.size + ' ' : '') + b.name + ' pin';
function download(name, text) {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function codesCsv(run) {
  // a numbered pin's cards say which pin each one goes with: "7 of 50"
  const lines = ['code,pin,size,link for the qr code,status,goes with,number'];
  run.codes.forEach((c) => lines.push([c.code, run.batch.name, run.batch.size, REGISTER_LINK + c.code, c.status === 'open' ? (c.shipped ? 'shipped, not registered' : 'not registered') : c.status, run.batch.free ? 'a pin on us' : 'a pin sold', c.number ? c.number + ' of ' + run.batch.of : ''].join(',')));
  return lines.join('\n') + '\n';
}
let codePinList = [];
let codeNumbersLeft = {};
function paintCodeNumbers() {
  const pin = codePinList.find((p) => p.slug === $('[data-codes-pin]').value);
  const size = $('[data-codes-size]').value;
  const of = pin && pin.numbered ? pin.numbered[size] : 0;
  const note = $('[data-codes-numbered]');
  note.hidden = !of;
  if (!of) return;
  const left = codeNumbersLeft[pin.slug + ':' + size];
  note.textContent = 'this one is numbered out of ' + of + '. each card gets the next free number, and ' + (left === undefined ? 'the batch says which' : left === 0 ? 'every number has a card already' : left + (left === 1 ? ' number is' : ' numbers are') + ' left') + '.';
}
function paintCodeSizes() {
  const pin = codePinList.find((p) => p.slug === $('[data-codes-pin]').value);
  const sizes = (pin && pin.sizes) || ['standard'];
  const sel = $('[data-codes-size]');
  sel.textContent = '';
  sizes.forEach((sz) => { const o = el('option', null, sz); o.value = sz; sel.appendChild(o); });
  $('[data-codes-size-field]').hidden = sizes.length < 2;
  paintCodeNumbers();
}
// the owner's undo for a card registered by mistake or by the wrong person: asks first, then tells the server.
// true when it's done
async function unregisterCard(code, email, button) {
  const whose = email ? email + "'s" : "its owner's";
  if (!confirm('un-register ' + code + '? the pin comes out of ' + whose + ' collection and off their count on the collector\'s path, and the card can be registered again by anyone who has it. nothing is sent to them.')) return false;
  button.disabled = true;
  try {
    await api('POST', '/api/admin/codes/card', { code, unregister: true });
    return true;
  } catch (e) {
    button.disabled = false;
    button.textContent = e.status === 409 ? 'not registered any more' : "that didn't work. try again";
    return false;
  }
}

// give a card a code of the owner's choosing. true when it's changed, words to show when it wasn't, '' when they
// thought better of it
async function changeCardCode(code, which) {
  const typed = prompt('a new code for ' + which + ' (now ' + code + ').\n\n8 characters: the same first three letters, then five from 2 to 9 and the letters b c d f g h j k m n p q r s t v w x y z. no vowels, and no 0, 1 or l.', code);
  if (typed === null || !typed.trim() || typed.trim().toUpperCase().replace(/[\s\-_.]/g, '') === code) return '';
  try {
    await api('POST', '/api/admin/codes/card', { code, new_code: typed });
    return true;
  } catch (e) {
    const d = e.data || {};
    return d.error === 'new code' ? '"' + typed.trim() + '" can\'t be a code: 8 characters, no vowels after the first three, and no 0, 1 or l. nothing was changed.'
      : d.error === 'prefix' ? 'this pin\'s codes start with ' + String(d.prefix || '').toLowerCase() + '. nothing was changed.'
        : d.error === 'taken' ? 'another card already has that code. nothing was changed.'
          : e.status === 409 ? 'that card has been registered or cancelled since, so its code stays as it is.'
            : "that didn't save. try again in a moment.";
  }
}

/* the table inside each batch: every card, whether it's been registered, when and by whom. while a table is open it
   asks the server every few seconds for the batch's tally (one small read) and reads the whole table again only when
   that number has changed, so it stays up to date without anyone pressing refresh */
const TABLE_CHECK_MS = 8000;
const openTables = new Set();      // batch ids whose tables are open, so they stay open when the list is redrawn
const tableTimers = new Map();
function stopTables() { tableTimers.forEach((t) => clearInterval(t)); tableTimers.clear(); }
// "3 cards, 1 registered, 1 shipped and waiting. numbered 1 to 3."
function batchLine(b) {
  return (b.count === 1 ? '1 card' : b.count + ' cards') + ', ' + (b.claimed || 0) + ' registered' + (b.waiting ? ', ' + b.waiting + ' shipped and waiting' : '') + '.'
    + (b.numbers ? ' numbered ' + b.numbers.replace(/-/g, ' to ') + '.' : '');
}
// line: the batch's own summary line above the table, kept in step with what the table finds
function codeTable(b, line) {
  const fold = el('details', 'code-table-fold');
  const sum = el('summary', null, 'see the cards');
  sum.setAttribute('aria-label', 'see the cards in the ' + sizeWords(b) + ' batch from ' + requestDay(b.at));
  const body = el('div', 'code-table-body');
  const note = el('p', 'caption', 'one moment.');
  note.setAttribute('role', 'status');
  const wrap = el('div', 'code-table-wrap');
  // the box scrolls, so the keyboard needs to be able to land on it
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', 'the cards in this batch');
  body.append(note, wrap);
  fold.append(sum, body);
  let seen = null;       // the tally the table was last drawn from: how many registered, how many shipped and waiting
  const tally = (batch) => batch.claimed + '/' + (batch.waiting || 0);
  const draw = (run) => {
    seen = tally(run.batch);
    Object.assign(b, { count: run.batch.count, claimed: run.batch.claimed, waiting: run.batch.waiting });
    line.textContent = batchLine(b);
    const numbered = run.codes.some((c) => c.number);
    const table = el('table', 'code-table');
    const cap = el('caption', 'sr-only', 'the cards in this batch');
    const head = el('tr');
    // code, pin, size and whether it's registered first, like the spreadsheet; then the pin's number (large pins),
    // and when and by whom
    ['code', 'pin', 'size', 'status', 'shipped'].concat(numbered ? ['no.'] : [], ['registered on', 'by']).forEach((h) => { const th = el('th', null, h); th.scope = 'col'; head.appendChild(th); });
    // the last column: "un-register", on registered cards only
    const undoHead = el('th');
    undoHead.scope = 'col';
    undoHead.appendChild(el('span', 'sr-only', 'un-register'));
    head.appendChild(undoHead);
    const thead = el('thead'); thead.appendChild(head);
    const tbody = el('tbody');
    run.codes.forEach((c) => {
      const tr = el('tr', 'is-' + c.status);
      const code = el('th', 'code-table-code', c.code); code.scope = 'row';
      tr.appendChild(code);
      tr.appendChild(el('td', null, run.batch.name));
      tr.appendChild(el('td', null, run.batch.size));
      const status = el('td', 'code-table-status', c.status === 'open' ? (c.shipped ? 'shipped, not registered' : 'not registered') : c.status);
      tr.appendChild(status);
      if (c.shipped && c.status === 'open') tr.classList.add('is-shipped');
      // shipped: a tick the owner sets when the card has gone out with a pin. a registered card has plainly gone
      // out, so it shows a plain tick; a cancelled one can't be shipped
      const ship = el('td', 'code-table-ship');
      if (c.status === 'open') {
        const box = el('input');
        box.type = 'checkbox';
        box.checked = !!c.shipped;
        box.setAttribute('aria-label', c.code + ' shipped: given to a buyer, waiting to be registered');
        box.addEventListener('change', async () => {
          const want = box.checked;
          box.disabled = true;
          try {
            const out = await api('POST', '/api/admin/codes/card', { code: c.code, shipped: want });
            c.shipped = out.card.shipped;
            status.textContent = c.shipped ? 'shipped, not registered' : 'not registered';
            tr.classList.toggle('is-shipped', c.shipped);
            countNote(run);
            // the batch's own line says how many are out and waiting: redraw the list. open tables stay open
            loadCodes();
          } catch (e) {
            box.checked = !want;
            // someone registered it (or it was cancelled) in the meantime: show the table as it really is
            if (e.status === 409) load(); else note.textContent = "that didn't save. try again in a moment.";
          }
          box.disabled = false;
        });
        ship.appendChild(box);
      } else if (c.status === 'registered') {
        ship.textContent = 'yes';
      }
      tr.appendChild(ship);
      if (numbered) tr.appendChild(el('td', null, c.number ? c.number + ' of ' + run.batch.of : ''));
      tr.appendChild(el('td', null, c.status === 'registered' ? requestDay(c.at) : ''));
      tr.appendChild(el('td', 'notify-email', c.email || ''));
      const last = el('td');
      // an unregistered card can be given a code of the owner's choosing
      if (c.status === 'open') {
        const change = el('button', 'link-btn', 'change code');
        change.type = 'button';
        change.setAttribute('aria-label', 'change the code ' + c.code);
        change.addEventListener('click', async () => {
          const said = await changeCardCode(c.code, c.number ? 'card ' + c.number + ' of ' + run.batch.of : 'this card');
          if (said === true) load(); else if (said) note.textContent = said;
        });
        last.appendChild(change);
      }
      if (c.status === 'registered') {
        const undo = el('button', 'link-btn', 'un-register');
        undo.type = 'button';
        undo.setAttribute('aria-label', 'un-register ' + c.code);
        undo.addEventListener('click', async () => {
          if (!(await unregisterCard(c.code, c.email, undo))) return;
          // the batch's own line ("3 cards, 1 registered") changes too: redraw the list. open tables stay open
          loadCodes();
        });
        last.appendChild(undo);
      }
      tr.appendChild(last);
      tbody.appendChild(tr);
    });
    table.append(cap, thead, tbody);
    wrap.textContent = '';
    wrap.appendChild(table);
    countNote(run);
  };
  // the line above the table: how many are registered, and how many are out with a buyer and waiting
  const countNote = (run) => {
    const done = run.codes.filter((c) => c.status === 'registered').length;
    const out = run.codes.filter((c) => c.status === 'open' && c.shipped).length;
    // on a narrow screen the table is wider than its box: say so, since some columns start out of sight
    note.textContent = done + ' of ' + run.codes.length + ' registered' + (out ? ', ' + out + ' shipped and waiting' : '') + '. tick "shipped" when a card goes out with a pin. this table keeps itself up to date while it\'s open.'
      + (wrap.scrollWidth > wrap.clientWidth + 4 ? ' swipe it sideways to see the rest.' : '');
  };
  const load = async () => {
    try { draw(await api('GET', '/api/admin/codes/batch?id=' + encodeURIComponent(b.id))); } catch (e) { note.textContent = RESTING; }
  };
  const check = async () => {
    if (document.hidden) return;
    try {
      const now = await api('GET', '/api/admin/codes/batch?id=' + encodeURIComponent(b.id) + '&count=1');
      if (tally(now.batch) !== seen) await load();
    } catch (e) { /* a missed check is fine: the next one asks again */ }
  };
  const start = () => {
    openTables.add(b.id);
    load();
    clearInterval(tableTimers.get(b.id));
    tableTimers.set(b.id, setInterval(check, TABLE_CHECK_MS));
  };
  fold.addEventListener('toggle', () => {
    if (fold.open) { start(); return; }
    openTables.delete(b.id);
    clearInterval(tableTimers.get(b.id));
    tableTimers.delete(b.id);
  });
  if (openTables.has(b.id)) fold.open = true;
  return fold;
}

function paintCodes(data, said) {
  stopTables();
  const state = $('[data-codes-state]');
  const box = $('[data-codes-list]');
  const pinSel = $('[data-codes-pin]');
  codePinList = data.pins || [];
  codeNumbersLeft = data.numbersLeft || {};
  if (!pinSel.options.length) {
    codePinList.forEach((p) => { const o = el('option', null, p.name + ' (' + p.prefix.toLowerCase() + ')'); o.value = p.slug; pinSel.appendChild(o); });
    paintCodeSizes();
  }
  $('[data-codes-count]').max = data.max || 200;
  paintCodeNumbers();
  box.textContent = '';
  const runs = data.batches || [];
  state.textContent = said || (!runs.length ? 'no batches yet.' : runs.length === 1 ? 'one batch.' : runs.length + ' batches, newest first.');
  runs.forEach((b) => {
    const item = el('article', 'admin-request');
    const head = el('p', 'admin-request-head');
    head.appendChild(el('strong', null, sizeWords(b) + (b.free ? ' · for pins on us' : '')));
    const day = requestDay(b.at);
    if (day) head.appendChild(el('span', 'caption', day));
    item.appendChild(head);
    const line = el('p', 'body-sm', batchLine(b));
    item.appendChild(line);
    const dl = el('button', 'link-btn', 'download for printing');
    dl.type = 'button';
    dl.setAttribute('aria-label', 'download the ' + sizeWords(b) + ' batch from ' + day);
    dl.addEventListener('click', async () => {
      dl.disabled = true;
      try {
        const run = await api('GET', '/api/admin/codes/batch?id=' + encodeURIComponent(b.id));
        download('code-cards-' + b.slug + (b.size !== 'standard' ? '-' + b.size : '') + '-' + String(b.at).slice(0, 10) + '.csv', codesCsv(run));
      } catch (e) { state.textContent = "that didn't download. try again in a moment."; }
      dl.disabled = false;
    });
    item.appendChild(dl);
    // remove the batch: its unregistered cards stop working. registered ones stay in their owners' collections
    const open = b.count - (b.claimed || 0);
    if (open > 0) {
      const rm = el('button', 'link-btn', 'remove this batch');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'remove the ' + sizeWords(b) + ' batch from ' + day);
      rm.addEventListener('click', async () => {
        const cards = open === 1 ? '1 card that nobody has registered' : open + ' cards that nobody has registered';
        // cards already out with buyers would stop working for them: say so plainly before anything is removed
        const outThere = b.waiting ? (b.waiting === 1 ? ' careful: 1 of them is marked shipped, and its buyer won\'t be able to register it.' : ' careful: ' + b.waiting + ' of them are marked shipped, and their buyers won\'t be able to register them.') : '';
        if (!confirm('remove this batch? ' + cards + ' will stop working, and this can\'t be undone.' + outThere + (b.claimed ? (b.claimed === 1 ? ' the 1 already registered stays in its owner\'s collection.' : ' the ' + b.claimed + ' already registered stay in their owners\' collections.') : '') + (b.numbers ? ' their numbers go back to being free.' : ''))) return;
        rm.disabled = true;
        try {
          const out = await api('DELETE', '/api/admin/codes', { id: b.id });
          paintCodes(out, 'removed ' + (out.removed === 1 ? '1 card' : out.removed + ' cards') + '.' + (out.kept ? ' ' + out.kept + ' registered ' + (out.kept === 1 ? 'card stays' : 'cards stay') + '.' : ''));
        } catch (e) {
          rm.disabled = false;
          state.textContent = "that didn't come off. try again in a moment.";
        }
      });
      item.appendChild(rm);
    }
    item.appendChild(codeTable(b, line));
    box.appendChild(item);
  });
}
function paintCard(card, said) {
  const box = $('[data-card-result]');
  box.textContent = '';
  if (!card) { box.appendChild(el('p', 'body-sm', said)); return; }
  const day = requestDay(card.at);
  const words = card.status === 'registered'
    ? 'registered' + (day ? ' on ' + day : '') + (card.email ? ' by ' + card.email : '') + '.'
    : card.status === 'cancelled' ? 'cancelled. it won\'t work if someone types it in.' : card.shipped ? 'shipped, and not registered yet.' : 'not registered yet.';
  const item = el('article', 'admin-request');
  const head = el('p', 'admin-request-head');
  head.appendChild(el('strong', null, card.code));
  head.appendChild(el('span', 'caption', sizeWords({ name: card.pin.name, size: card.pin.size }) + (card.pin.number ? ' · no. ' + card.pin.number + ' of ' + card.pin.of : '') + (card.free ? ' · for a pin on us' : '')));
  item.appendChild(head);
  item.appendChild(el('p', 'body-sm admin-request-about', words));
  if (card.status === 'registered') {
    const undo = el('button', 'link-btn', 'un-register this card');
    undo.type = 'button';
    undo.addEventListener('click', async () => {
      if (!(await unregisterCard(card.code, card.email, undo))) return;
      try { paintCard((await api('POST', '/api/admin/codes/card', { code: card.code })).card); } catch (e) {}
      loadCodes();
    });
    item.appendChild(undo);
  }
  if (card.status !== 'registered') {
    const cancel = card.status === 'open';
    const b = el('button', 'link-btn', cancel ? 'cancel this card' : 'put this card back');
    b.type = 'button';
    b.addEventListener('click', async () => {
      if (cancel && !confirm('cancel ' + card.code + '? it will stop working. you can put it back later.')) return;
      b.disabled = true;
      try { paintCard((await api('POST', '/api/admin/codes/card', { code: card.code, cancelled: cancel })).card); } catch (e) {
        b.disabled = false;
        paintCard(card);
        box.appendChild(el('p', 'body-sm', e.data && e.data.error === 'number taken' ? 'another card has its number now, so this one stays cancelled.' : "that didn't save. try again in a moment."));
      }
    });
    item.appendChild(b);
  }
  box.appendChild(item);
}
function wireCodes() {
  $('[data-codes-pin]').addEventListener('change', paintCodeSizes);
  $('[data-codes-size]').addEventListener('change', paintCodeNumbers);
  $('[data-codes-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const state = $('[data-codes-state]');
    const btn = e.target.querySelector('button[type="submit"]');
    const count = Number($('[data-codes-count]').value);
    const max = Number($('[data-codes-count]').max) || 200;
    if (!Number.isInteger(count) || count < 1 || count > max) { state.textContent = 'how many cards? a number from 1 to ' + max + '.'; return; }
    btn.disabled = true;
    state.textContent = 'one moment.';
    try {
      paintCodes(await api('POST', '/api/admin/codes', { slug: $('[data-codes-pin]').value, size: $('[data-codes-size]').value, count }), 'made ' + (count === 1 ? '1 code' : count + ' codes') + '. the new batch is at the top: download it for printing.');
    } catch (err) {
      const d = err.data || {};
      state.textContent = d.error === 'numbers'
        ? (d.left ? 'this pin is numbered out of ' + d.of + ', and only ' + d.left + (d.left === 1 ? ' number is' : ' numbers are') + ' left. make ' + d.left + ' or fewer.' : 'every one of the ' + d.of + ' numbers already has a card. cancel a lost card to free its number.')
        : "that didn't work. try again in a moment.";
    }
    btn.disabled = false;
  });
  $('[data-card-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('[data-card-code]').value.trim();
    if (!code) return;
    try { paintCard((await api('POST', '/api/admin/codes/card', { code })).card); } catch (err) {
      paintCard(null, err.status === 404 ? 'there\'s no card with that code.' : err.status === 400 ? 'a code is 8 characters, like aus7k2m9.' : RESTING);
    }
  });
}
/* ---------- collectors: who has reached 3, 6 and 10 on the collector's path (server/codes.js) ---------- */
function paintCollectors(data) {
  const box = $('[data-collectors-list]');
  box.textContent = '';
  const groups = [
    ['a first look at new pins', 'three pins or more, at some point. for good.', data.early || []],
    ['a little extra still to send', 'reached six pins. it goes out with their next order.', data.gift || []],
    ['a pin on us waiting', 'at ten pins now. they pick it at checkout.', data.pin || []]
  ];
  const total = groups.reduce((n, g) => n + g[2].length, 0);
  $('[data-collectors-state]').textContent = total ? '' : 'nobody has reached three pins yet.';
  groups.forEach(([title, words, people]) => {
    const item = el('article', 'admin-request');
    const head = el('p', 'admin-request-head');
    head.appendChild(el('strong', null, title));
    head.appendChild(el('span', 'caption', people.length === 1 ? '1 collector' : people.length + ' collectors'));
    item.appendChild(head);
    item.appendChild(el('p', 'caption', words));
    if (people.length) {
      const list = el('ul', 'order-items');
      people.forEach((u) => list.appendChild(el('li', 'notify-email', (u.name ? u.name + ', ' : '') + u.email + ' (' + (u.pins === 1 ? '1 pin' : u.pins + ' pins') + ')')));
      item.appendChild(list);
      const copy = el('button', 'link-btn', 'copy their emails');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(people.map((u) => u.email).join(', ')); copy.textContent = 'copied.'; } catch (e) { copy.textContent = "couldn't copy. select them above instead."; }
      });
      item.appendChild(copy);
    }
    box.appendChild(item);
  });
}
async function loadCollectors() {
  try { paintCollectors(await api('GET', '/api/admin/collectors')); } catch (e) { $('[data-collectors-state]').textContent = RESTING; }
}

async function loadCodes() {
  try { paintCodes(await api('GET', '/api/admin/codes')); } catch (e) { $('[data-codes-state]').textContent = RESTING; }
}

/* ---------- where buyers come from: the "how did you hear about us?" answers, added up (server/heard-report.js) ---------- */
// a pile per answer with a bar for its share of the orders, a count per month, and a spreadsheet of every order.
// the period picked is remembered in this browser
const HEARD_KEY = 'jka_admin_heard_period';
const PERIOD_WORDS = { '30d': 'in the last 30 days', '90d': 'in the last 90 days', year: 'this year', all: 'so far' };
let heardData = null;
const ordersWord = (n) => (n === 1 ? '1 order' : n + ' orders');
function monthName(m) {
  const [y, mo] = m.split('-');
  return FULL_MONTHS[Number(mo) - 1] + ' ' + y;
}
function paintHeard(data) {
  heardData = data;
  const state = $('[data-heard-state]');
  const list = $('[data-heard-list]');
  const unasked = $('[data-heard-unasked]');
  const monthsWrap = $('[data-heard-months-wrap]');
  const months = $('[data-heard-months]');
  const download = $('[data-heard-download]');
  list.textContent = '';
  months.textContent = '';
  if (!data.square) {
    state.textContent = 'square isn\'t connected yet, so there are no orders to count.';
    unasked.hidden = true; monthsWrap.hidden = true; download.hidden = true;
    return;
  }
  const when = PERIOD_WORDS[data.period] || '';
  state.textContent = data.asked
    ? ordersWord(data.asked) + ' with an answer ' + when + '.' + (data.partial ? ' that\'s a lot of orders: this only counts the newest 10,000.' : '')
    : 'no answers ' + when + ' yet.';
  // most orders first; ones with none stay on the list (at the bottom), so every choice shows
  const rows = data.sources.slice().sort((a, b) => b.orders - a.orders || b.cents - a.cents);
  if (data.asked) {
    rows.forEach((s) => {
      const share = Math.round((s.orders / data.asked) * 100);
      const li = el('li', 'heard-row');
      li.appendChild(el('span', 'heard-name', s.label));
      li.appendChild(el('span', 'heard-nums', ordersWord(s.orders) + ' · ' + share + '% · ' + money(s.cents) + ' paid'));
      const bar = el('span', 'heard-bar');
      bar.setAttribute('aria-hidden', 'true');
      const fill = el('span');
      fill.style.width = share + '%';
      bar.appendChild(fill);
      li.appendChild(bar);
      list.appendChild(li);
    });
  }
  unasked.hidden = !data.unasked.orders;
  unasked.textContent = 'plus ' + ordersWord(data.unasked.orders) + ' (' + money(data.unasked.cents) + ' paid) from before checkout asked.';
  monthsWrap.hidden = !data.months.length;
  data.months.forEach((m) => {
    const p = el('p');
    p.appendChild(el('strong', null, monthName(m.month) + ': '));
    const parts = rows.filter((s) => m.counts[s.id]).map((s) => s.label + ' ' + m.counts[s.id]);
    if (m.unasked) parts.push('before checkout asked ' + m.unasked);
    p.appendChild(document.createTextNode(parts.join(' · ')));
    months.appendChild(p);
  });
  download.hidden = !data.rows.length;
}
async function loadHeard(period) {
  document.querySelectorAll('[data-heard-periods] [data-period]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.period === period ? 'true' : 'false'));
  $('[data-heard-state]').textContent = 'one moment, counting the orders in square.';
  try { paintHeard(await api('GET', '/api/admin/heard-from?period=' + period)); } catch (e) { $('[data-heard-state]').textContent = RESTING; }
}
// one row per order: date, order number, how they heard about us, what they paid. a quote mark inside a cell is doubled
function heardCsv(data) {
  const cell = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  const lines = [['date', 'order', 'how they heard about us', 'paid'].join(',')];
  data.rows.forEach((r) => lines.push([r.date, r.number, r.heard || 'before checkout asked', (r.cents / 100).toFixed(2)].map(cell).join(',')));
  return lines.join('\n') + '\n';
}
function wireHeard() {
  let period = 'year';
  try { const saved = localStorage.getItem(HEARD_KEY); if (PERIOD_WORDS[saved]) period = saved; } catch (e) {}
  document.querySelectorAll('[data-heard-periods] [data-period]').forEach((b) => {
    b.addEventListener('click', () => {
      try { localStorage.setItem(HEARD_KEY, b.dataset.period); } catch (e) {}
      loadHeard(b.dataset.period);
    });
  });
  $('[data-heard-download]').addEventListener('click', () => {
    if (!heardData) return;
    const blob = new Blob([heardCsv(heardData)], { type: 'text/csv' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'where-buyers-come-from-' + heardData.period + '-' + new Date().toLocaleDateString('en-CA') + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  loadHeard(period);
}

/* ---------- product photos: the owner's own, shown under the pup board (server/media.js) ---------- */
// photos go up one at a time, each shrunk in the browser first by app.js (the same as review photos).
// each photo has a pencil (change its words, right there under it) and a trash can (take it down). the order is the
// order on the pup page: drag a photo by its grip (or the photo itself, with a mouse) to a new spot, or focus the grip
// and use the arrow keys, like shuffling prints on a corkboard. each move is saved straight away, for that product
let mediaProducts = [];
const ICON = {
  pencil: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>',
  grip: '<circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/>'
};
function iconBtn(cls, icon, label) {
  const b = el('button', 'icon-btn ' + cls);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[icon] + '</svg>';
  return b;
}
// after the list is painted again, put the keyboard back where it was
function focusMedia(id, which) {
  const item = id && document.querySelector('.admin-media-photo[data-photo-id="' + id + '"]');
  const b = item && item.querySelector(which);
  if (b) b.focus();
}
function paintMedia(data) {
  const note = $('[data-media-note]');
  const form = $('[data-media-form]');
  const list = $('[data-media-list]');
  list.textContent = '';
  if (!data.on) {
    note.textContent = 'photos are not set up yet: the website needs the review-photos bucket (see docs/setup/reviews.md).';
    form.hidden = true;
    return;
  }
  form.hidden = false;
  const n = data.photos.length;
  note.textContent = n ? (n === 1 ? 'one photo up.' : n + ' photos up.') + ' up to ' + data.max + ' per product.' : 'no photos up yet. up to ' + data.max + ' per product.';
  const bySlug = {};
  data.photos.forEach((ph) => { (bySlug[ph.slug] = bySlug[ph.slug] || []).push(ph); });
  mediaProducts.filter((p) => bySlug[p.slug]).forEach((p) => {
    const photos = bySlug[p.slug];
    const group = el('section', 'admin-media-group');
    group.appendChild(el('h3', null, shownName(p) + ' (' + photos.length + ')'));
    if (photos.length > 1) group.appendChild(el('p', 'caption', 'in the order they show on the pup page. drag one to move it, or focus its grip and use the arrow keys.'));
    const said = el('p', 'caption admin-media-said');
    said.setAttribute('role', 'status');
    const row = el('div', 'admin-media-photos');
    photos.forEach((ph) => row.appendChild(mediaItem(p, ph, photos.length > 1)));
    group.appendChild(row);
    group.appendChild(said);
    if (photos.length > 1) wirePhotoOrder(p, row, said);
    list.appendChild(group);
  });
}

function mediaItem(p, ph, movable) {
  const note = $('[data-media-note]');
  const item = el('figure', 'admin-media-photo');
  item.dataset.photoId = ph.id;
  const frame = el('div', 'admin-media-frame');
  const img = el('img');
  img.src = ph.src;
  img.alt = ph.alt || 'a photo of the ' + shownName(p);
  img.width = 120;
  img.height = 120;
  img.loading = 'lazy';
  img.draggable = false;
  frame.appendChild(img);
  if (movable) frame.appendChild(iconBtn('admin-media-grip', 'grip', 'move this photo of the ' + shownName(p)));
  item.appendChild(frame);
  const words = el('figcaption', 'caption', ph.alt || '(no words yet.)');
  item.appendChild(words);
  const tools = el('div', 'admin-media-tools');
  const edit = iconBtn('admin-media-edit', 'pencil', 'change the words on this photo of the ' + shownName(p));
  const rm = iconBtn('admin-media-remove', 'trash', 'take down this photo of the ' + shownName(p));
  tools.append(edit, rm);
  item.appendChild(tools);

  // the pencil: the words turn into a box with save and cancel. enter saves, escape puts it back as it was
  edit.addEventListener('click', () => {
    const box = el('form', 'admin-media-edit-form');
    const lab = el('label', 'sr-only', 'the words on this photo');
    const input = el('input');
    input.type = 'text';
    input.maxLength = 150;
    input.value = ph.alt || '';
    input.placeholder = 'the ' + shownName(p) + ' pin on a denim jacket';
    input.id = 'media-alt-' + ph.id;
    lab.htmlFor = input.id;
    const save = el('button', 'jka-btn jka-btn--sm', 'save');
    save.type = 'submit';
    const cancel = el('button', 'link-btn', 'cancel');
    cancel.type = 'button';
    const btns = el('div', 'admin-media-edit-btns');
    btns.append(save, cancel);
    box.append(lab, input, btns);
    words.hidden = true;
    tools.hidden = true;
    item.insertBefore(box, tools);
    input.focus();
    const close = () => { box.remove(); words.hidden = false; tools.hidden = false; edit.focus(); };
    cancel.addEventListener('click', close);
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    box.addEventListener('submit', async (e) => {
      e.preventDefault();
      save.disabled = true;
      try {
        paintMedia(await api('PATCH', '/api/admin/media', { id: ph.id, alt: input.value }));
        focusMedia(ph.id, '.admin-media-edit');
        note.textContent = 'words saved.';
      } catch (err) {
        save.disabled = false;
        note.textContent = err.status === 404 ? 'that photo is gone. reload the page.' : "those words didn't save. try again in a moment.";
      }
    });
  });

  rm.addEventListener('click', async () => {
    if (!confirm('take this photo down? it can\'t be undone.')) return;
    rm.disabled = true;
    try { paintMedia(await api('DELETE', '/api/admin/media?id=' + encodeURIComponent(ph.id))); } catch (e) {
      rm.disabled = false;
      note.textContent = "that didn't come down. try again in a moment.";
    }
  });
  return item;
}

// moving photos within one product. the list on screen moves at once; the new order goes to the server a moment
// later (so a few arrow presses in a row are one save). if the photos changed in another tab, the list is read again
function wirePhotoOrder(p, row, said) {
  const items = () => [...row.children];
  const where = (item) => 'photo ' + (items().indexOf(item) + 1) + ' of ' + items().length + '.';
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    said.textContent = 'saving the order.';
    timer = setTimeout(async () => {
      try {
        await api('POST', '/api/admin/media/order', { slug: p.slug, ids: items().map((it) => it.dataset.photoId) });
        said.textContent = 'order saved. it shows on the pup page within a minute or so.';
      } catch (e) {
        if (e.status === 409) {
          said.textContent = '';
          $('[data-media-note]').textContent = 'the photos changed somewhere else, so here they are again. try that move once more.';
          try { paintMedia(await api('GET', '/api/admin/media')); } catch (err) {}
        } else said.textContent = "the order didn't save. try again in a moment.";
      }
    }, 500);
  };

  row.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.admin-media-grip');
    if (!grip) return;
    const item = grip.closest('.admin-media-photo');
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const ahead = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (!back && !ahead) return;
    e.preventDefault();
    if (back && item.previousElementSibling) row.insertBefore(item, item.previousElementSibling);
    else if (ahead && item.nextElementSibling) row.insertBefore(item.nextElementSibling, item);
    else return;
    grip.focus();
    said.textContent = where(item);
    save();
  });

  // dragging: by the grip (mouse, pen or finger), or by the photo itself with a mouse. on a phone, the photo itself
  // still scrolls the page; only the grip picks it up. as it passes over another photo it slides in before or after it
  let drag = null;
  row.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.admin-media-grip');
    const onPhoto = e.target.closest('.admin-media-frame') && e.pointerType === 'mouse';
    if (!grip && !onPhoto) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const item = e.target.closest('.admin-media-photo');
    drag = { item, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, start: items().indexOf(item) };
    item.querySelector('.admin-media-frame').setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  row.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.moved = true;
    drag.item.classList.add('is-dragging');
    const over = items().find((it) => {
      if (it === drag.item) return false;
      const r = it.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (!over) return;
    const r = over.getBoundingClientRect();
    row.insertBefore(drag.item, e.clientX < r.left + r.width / 2 ? over : over.nextElementSibling);
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    d.item.classList.remove('is-dragging');
    if (d.moved && items().indexOf(d.item) !== d.start) { said.textContent = where(d.item); save(); }
  };
  row.addEventListener('pointerup', drop);
  row.addEventListener('pointercancel', drop);
}
function wireMedia() {
  const form = $('[data-media-form]');
  const saved = $('[data-media-saved]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const files = Array.from($('[data-media-file]').files || []);
    const slug = $('[data-media-product]').value;
    if (!files.length) { saved.textContent = 'pick a photo first.'; return; }
    if (!window.JKA || !window.JKA.shrinkPhoto) { saved.textContent = 'the page did not finish loading. reload and try again.'; return; }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    let done = 0, last = null;
    const problems = [];
    for (const file of files) {
      saved.textContent = 'uploading ' + (done + 1) + ' of ' + files.length + '.';
      try {
        const pic = await window.JKA.shrinkPhoto(file);
        last = await api('POST', '/api/admin/media', { slug, jpeg: pic.jpeg, alt: $('[data-media-alt]').value });
        done++;
      } catch (err) {
        problems.push(err.data && err.data.error === 'too many' ? 'that product already has ' + err.data.max + ' photos.'
          : err.heic ? file.name + " is a heic photo this browser can't open. save it as a jpeg, or upload it from your iphone or safari."
          : file.name + " didn't upload.");
        if (err.data && err.data.error === 'too many') break;
      }
    }
    btn.disabled = false;
    if (last) paintMedia(last);
    if (done) { form.reset(); $('[data-media-product]').value = slug; }
    saved.textContent = (done ? (done === 1 ? 'one photo up.' : done + ' photos up.') : '') + (problems.length ? ' ' + problems.join(' ') : '');
  });
}
async function loadMedia() {
  try {
    const data = await api('GET', '/api/admin/media');
    // the pup board shows pup club pins, so those come first in the list
    mediaProducts = (data.products || []).slice().sort((a, b) => (a.series === 'pup-club' ? 0 : 1) - (b.series === 'pup-club' ? 0 : 1));
    const pick = $('[data-media-product]');
    pick.textContent = '';
    mediaProducts.forEach((p) => {
      const o = el('option', null, shownName(p) + (p.series === 'pup-club' ? '' : ' (not on the pup board)'));
      o.value = p.slug;
      pick.appendChild(o);
    });
    paintMedia(data);
  } catch (e) { $('[data-media-note]').textContent = RESTING; }
}

/* ---------- instagram: the account whose reels show on the about page ---------- */
function paintInstagram(s) {
  const state = $('[data-instagram-state]');
  const old = document.querySelector('[data-instagram-diagnostics]');
  if (old) old.remove();
  if (!s.configured) {
    state.textContent = 'instagram is not set up yet. the about page shows stand-in reels until it is. see docs/setup/instagram.md' +
      (s.missing && s.missing.length ? ' (still needed in cloudflare: ' + s.missing.join(', ') + ').' : '.');
    return;
  }
  if (!s.connected) {
    state.textContent = 'the key in cloudflare does not open @ourjkadventures (meta said: ' + (s.check_error || 'nothing') + '). see docs/setup/instagram.md.';
    // the answers to a few test questions, for working out why
    if (s.diagnostics && s.diagnostics.length) {
      const list = el('ul', 'caption');
      list.setAttribute('data-instagram-diagnostics', '');
      s.diagnostics.forEach((d) => list.appendChild(el('li', null, d)));
      state.after(list);
    }
    return;
  }
  const lines = ['connected as @' + (s.username || 'ourjkadventures') + ', with the key in cloudflare.'];
  if (s.reels_count !== null && s.reels_count !== undefined) {
    lines.push(s.reels_count === 1 ? 'one reel on the about page.' : s.reels_count + ' reels on the about page.');
  }
  if (s.last_error) lines.push('the last fetch did not work (meta said: ' + s.last_error + '). the about page keeps the last reels it saved, and tries again within 10 minutes.');
  // share counts need one extra permission on the key (docs/setup/instagram.md, step 4)
  if (Array.isArray(s.permissions)) {
    lines.push(s.permissions.includes('instagram_manage_insights')
      ? 'the key can read share counts.'
      : 'the key can\'t read share counts yet: it needs instagram_manage_insights (it has ' + (s.permissions.join(', ') || 'none') + ').');
  }
  if (s.shares_error) lines.push('the last time we asked for share counts, meta said: ' + s.shares_error + '.');
  state.textContent = lines.join(' ');
}

async function loadInstagram() {
  try { paintInstagram(await api('GET', '/api/admin/instagram')); } catch (e) { $('[data-instagram-state]').textContent = RESTING; }
}

/* ---------- sections: the menu at the top shows one card at a time, like tabs in a folder ---------- */
// built from the card titles, so a new card gets its own button on its own. the open one is kept in the address
// (/admin#admin-orders-title) and in this browser, so a reload comes back to it. localStorage can come back empty
// in a private window: then the first card (the shop) opens
const SECTION_KEY = 'jka_admin_section';
function wireSections() {
  const list = $('[data-admin-menu]');
  const cards = [...document.querySelectorAll('.admin-card')].filter((c) => c.querySelector('.admin-title[id]'));
  if (!list || !cards.length) return;
  const buttons = new Map();
  const show = (id, focus) => {
    cards.forEach((card) => {
      const on = card.querySelector('.admin-title').id === id;
      card.hidden = !on;
      const b = buttons.get(card.querySelector('.admin-title').id);
      b.setAttribute('aria-current', on ? 'page' : 'false');
      b.classList.toggle('is-current', on);
    });
    try { localStorage.setItem(SECTION_KEY, id); } catch (e) {}
    history.replaceState(null, '', '#' + id);
    if (focus) document.getElementById(id).focus({ preventScroll: true });
  };
  cards.forEach((card) => {
    const title = card.querySelector('.admin-title');
    // the title can take the keyboard after a switch, so the next tab lands inside the section
    title.tabIndex = -1;
    const b = el('button', 'admin-menu-btn', title.textContent.trim());
    b.type = 'button';
    b.setAttribute('aria-controls', card.id || (card.id = title.id + '-card'));
    // while rearranging, a tap picks the button up instead of opening its section
    b.addEventListener('click', () => { if (!arranging) show(title.id, true); });
    buttons.set(title.id, b);
    const li = el('li');
    li.dataset.section = title.id;
    li.appendChild(b);
    list.appendChild(li);
  });
  const pageOrder = [...buttons.keys()];
  putInOrder(list, readMenuOrder());
  // the groups bar above the pages (assets/admin-menu.js): picking a group shows only its pages
  const groups = mountGroups({
    nav: list.closest('.admin-menu'), list, said: $('[data-menu-said]'), show: (id) => show(id, false),
    // kept with the owner's account, so every device shows the same groups
    load: () => api('GET', '/api/admin/menu'),
    store: (list2) => api('POST', '/api/admin/menu', { groups: list2 })
  });
  let start = decodeURIComponent(location.hash.slice(1));
  if (!buttons.has(start)) { try { start = localStorage.getItem(SECTION_KEY) || ''; } catch (e) { start = ''; } }
  if (!buttons.has(start)) start = list.querySelector('li').dataset.section;
  show(start, false);
  groups.reveal(start);
  let arranging = false;
  wireArrange(list, pageOrder, (on) => { arranging = on; }, groups);
}

/* ---------- rearranging the menu ---------- */
// The owner can put the sections in any order: the arrows icon at the top right turns on rearrange mode, where each
// button can be dragged (mouse or finger) or moved with the arrow keys. Like moving apps around on a phone's home
// screen. The order is kept in this browser (localStorage), like the open section; a section added later goes at
// the end. Nothing is sent to the server: it only changes how this page is laid out for the person looking at it.
const ORDER_KEY = 'jka_admin_menu_order';
function readMenuOrder() {
  try { const o = JSON.parse(localStorage.getItem(ORDER_KEY) || '[]'); return Array.isArray(o) ? o : []; } catch (e) { return []; }
}
function saveMenuOrder(list) {
  try { localStorage.setItem(ORDER_KEY, JSON.stringify([...list.children].map((li) => li.dataset.section))); } catch (e) {}
}
// the saved ones first, in their saved order; anything not saved keeps its place after them
function putInOrder(list, order) {
  const items = [...list.children];
  const rank = (li) => { const i = order.indexOf(li.dataset.section); return i === -1 ? order.length + items.indexOf(li) : i; };
  items.sort((a, b) => rank(a) - rank(b)).forEach((li) => list.appendChild(li));
}

function wireArrange(list, pageOrder, setMode, groups) {
  const nav = list.closest('.admin-menu');
  const toggle = $('[data-menu-arrange]');
  const help = $('[data-menu-help]');
  const said = $('[data-menu-said]');
  if (!toggle) return;
  toggle.hidden = false;
  const nameOf = (li) => li.querySelector('.admin-menu-btn').textContent.trim();
  // "orders to ship, 2 of 5.", counting the pages showing (a group's, or all)
  const announce = (li) => {
    const all = [...list.children].filter((x) => !x.hidden);
    said.textContent = nameOf(li) + ', ' + (all.indexOf(li) + 1) + ' of ' + all.length + '.';
  };
  const setOn = (on) => {
    setMode(on);
    nav.classList.toggle('is-arranging', on);
    groups.setArranging(on);
    toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    toggle.setAttribute('aria-label', on ? 'done rearranging' : 'rearrange the menu');
    toggle.title = on ? 'done rearranging' : 'rearrange the menu';
    help.hidden = !on;
    said.textContent = on ? 'rearranging the menu.' : 'menu order saved.';
    if (!on) saveMenuOrder(list);
  };
  toggle.addEventListener('click', () => setOn(!nav.classList.contains('is-arranging')));
  $('[data-menu-reset]').addEventListener('click', () => {
    putInOrder(list, pageOrder);
    saveMenuOrder(list);
    said.textContent = 'back to the original order.';
  });
  $('[data-menu-ungroup]').addEventListener('click', () => {
    if (!confirm('remove every group? the pages all stay, in one bar.')) return;
    groups.forget();
    said.textContent = 'every group removed.';
  });

  // keyboard: arrow keys move the focused button one place; escape (or the icon) finishes
  list.addEventListener('keydown', (e) => {
    if (!nav.classList.contains('is-arranging')) return;
    const li = e.target.closest('li');
    if (!li) return;
    if (e.key === 'Escape') { setOn(false); toggle.focus(); return; }
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const ahead = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (!back && !ahead) return;
    e.preventDefault();
    // one place among the pages showing (a group's, or all): pages of other groups, hidden, are stepped over
    const showing = (x) => { while (x && x.hidden) x = back ? x.previousElementSibling : x.nextElementSibling; return x; };
    const next = showing(back ? li.previousElementSibling : li.nextElementSibling);
    if (!next) return;
    slideAround([...list.children], null, () => list.insertBefore(li, back ? next : next.nextElementSibling));
    li.querySelector('.admin-menu-btn').focus();
    saveMenuOrder(list);
    announce(li);
  });

  // dragging: pick a button up and it lifts off the page (a floating copy with a shadow, admin-menu.js), leaving an
  // empty spot that moves as it passes over the others: before or after one by which half the pointer is over. the
  // buttons wrap onto several lines, so the line counts first, then left or right. over a group in the bar above,
  // the group lights up; letting go there shrinks the page into it. anywhere else it settles into its spot
  let drag = null;
  list.addEventListener('pointerdown', (e) => {
    if (!nav.classList.contains('is-arranging') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const li = e.target.closest('li');
    if (!li) return;
    // home: where it sat, so a page dropped on a group goes back to its place in the order
    drag = { li, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, home: li.nextElementSibling };
    // the whole page listens while a button is held: the groups bar is outside this list, and a button that
    // changes places mid-drag would otherwise stop hearing about the pointer
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', drop);
    document.addEventListener('pointercancel', drop);
  });
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      drag.moved = true;
      Object.assign(drag, liftUp(drag.li, drag.x, drag.y));
    }
    liftFollow(drag, e.clientX, e.clientY);
    // over a group in the bar above: it lights up, the page shrinks a little so the group shows through, and
    // letting go there puts the page in it
    const onGroup = groups.hover(e.clientX, e.clientY);
    drag.ghost.classList.toggle('is-over', onGroup);
    if (onGroup) return;
    const over = [...list.children].find((li) => {
      if (li === drag.li || li.hidden) return false;
      const r = li.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (!over) return;
    const r = over.getBoundingClientRect();
    const before = e.clientX < r.left + r.width / 2;
    if ((before && over.previousElementSibling === drag.li) || (!before && over.nextElementSibling === drag.li)) return;
    slideAround([...list.children], drag.li, () => list.insertBefore(drag.li, before ? over : over.nextElementSibling));
  };
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', drop);
    document.removeEventListener('pointercancel', drop);
    const was = drag;
    drag = null;
    if (!was.moved) return;
    // onto a group: it joins the group, shrinks into its button, and keeps its place in the order.
    // anywhere else: it settles into its new spot and the new order is kept
    const into = groups.drop(was.li, e.clientX, e.clientY);
    if (into) {
      slideAround([...list.children], was.li, () => list.insertBefore(was.li, was.home && was.home.parentNode === list ? was.home : null));
      liftInto(was, was.li, into.rect);
    } else {
      liftLand(was, was.li);
      saveMenuOrder(list);
      announce(was.li);
    }
  };
}

/* ---------- start ---------- */
function showSignIn() {
  gate(NOT_OWNER);
  const box = $('#admin-signin');
  box.hidden = false;
  $('[data-admin-google]').addEventListener('click', async () => {
    $('[data-admin-signin-note]').textContent = '';
    try {
      user = await signInWithGoogle();
      box.hidden = true;
      await open();
    } catch (e) {
      $('[data-admin-signin-note]').textContent = friendlyError(e) || 'something went wrong. try again in a moment.';
    }
  });
}

/* ---------- visitors: cloudflare web analytics' totals, on the analytics page (server/visitors.js) ---------- */
// visits and page views, a bar per day, the most opened pages, where people came from and devices. the period
// picked is remembered in this browser. until the key is set in cloudflare, it says so and the links still work
const VISIT_KEY = 'jka_admin_visit_period';
const VISIT_WORDS = { '7d': 'in the last 7 days', '30d': 'in the last 30 days' };
const visitsWord = (n) => (n === 1 ? '1 visit' : n.toLocaleString('en-US') + ' visits');
const viewsWord = (n) => (n === 1 ? '1 page view' : n.toLocaleString('en-US') + ' page views');
const pageName = (p) => (p === '/' ? 'home' : p);
function shortDay(d) {
  const [y, m, dd] = d.split('-').map(Number);
  return FULL_MONTHS[m - 1] + ' ' + dd;
}
// rows like "where buyers come from": a name, its number and a bar for its share of the biggest
function visitRows(list, rows, name, count, word) {
  list.textContent = '';
  const top = rows.reduce((n, r) => Math.max(n, r[count]), 0) || 1;
  if (!rows.length) { list.appendChild(el('li', 'caption', 'nothing yet.')); return; }
  rows.forEach((r) => {
    const li = el('li', 'heard-row');
    li.appendChild(el('span', 'heard-name', name(r)));
    li.appendChild(el('span', 'heard-nums', word(r[count])));
    const bar = el('span', 'heard-bar');
    bar.setAttribute('aria-hidden', 'true');
    const fill = el('span');
    fill.style.width = Math.max(2, Math.round((r[count] / top) * 100)) + '%';
    bar.appendChild(fill);
    li.appendChild(bar);
    list.appendChild(li);
  });
}
function paintVisitors(data) {
  const state = $('[data-visit-state]');
  const report = $('[data-visit-report]');
  if (!data.configured) {
    state.textContent = 'connect cloudflare to see visitors here. the steps are in docs/setup/cloudflare.md, under "visitors on /admin".';
    report.hidden = true;
    return;
  }
  if (data.error) {
    state.textContent = 'cloudflare didn\'t give us the numbers just now. it said: ' + data.error;
    report.hidden = true;
    return;
  }
  state.textContent = visitsWord(data.visits) + ' and ' + viewsWord(data.views) + ' ' + (VISIT_WORDS[data.period] || '') + '.';
  report.hidden = false;
  // a bar per day, tallest day full height. the words for each day are in the fold under it
  const chart = $('[data-visit-days]');
  chart.textContent = '';
  const most = data.days.reduce((n, d) => Math.max(n, d.visits), 0) || 1;
  data.days.forEach((d) => {
    const bar = el('span', 'visit-day');
    bar.style.height = Math.max(2, Math.round((d.visits / most) * 100)) + '%';
    bar.title = shortDay(d.date) + ': ' + visitsWord(d.visits);
    chart.appendChild(bar);
  });
  const daylist = $('[data-visit-daylist]');
  daylist.textContent = '';
  data.days.slice().reverse().forEach((d) => {
    const p = el('p');
    p.appendChild(el('strong', null, shortDay(d.date) + ': '));
    p.appendChild(document.createTextNode(visitsWord(d.visits) + ', ' + viewsWord(d.views)));
    daylist.appendChild(p);
  });
  visitRows($('[data-visit-pages]'), data.pages, (r) => pageName(r.path), 'views', viewsWord);
  visitRows($('[data-visit-from]'), data.from, (r) => r.name, 'visits', visitsWord);
  visitRows($('[data-visit-devices]'), data.devices, (r) => r.type, 'visits', visitsWord);
}
async function loadVisitors(period) {
  document.querySelectorAll('[data-visit-periods] [data-period]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.period === period ? 'true' : 'false'));
  $('[data-visit-state]').textContent = 'one moment, asking cloudflare.';
  try { paintVisitors(await api('GET', '/api/admin/visitors?period=' + period)); } catch (e) { $('[data-visit-state]').textContent = RESTING; }
}
// the analytics folds: which are open is kept in this browser, like the order folds ("visits each day" starts open)
const VISIT_GROUPS_KEY = 'jka_admin_visit_groups';
function wireVisitGroups() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(VISIT_GROUPS_KEY) || '{}') || {}; } catch (e) { saved = {}; }
  document.querySelectorAll('[data-visit-group]').forEach((d) => {
    const name = d.dataset.visitGroup;
    if (typeof saved[name] === 'boolean') d.open = saved[name];
    d.addEventListener('toggle', () => {
      saved[name] = d.open;
      try { localStorage.setItem(VISIT_GROUPS_KEY, JSON.stringify(saved)); } catch (e) {}
    });
  });
}
function wireVisitors() {
  wireVisitGroups();
  let period = '7d';
  try { const saved = localStorage.getItem(VISIT_KEY); if (VISIT_WORDS[saved]) period = saved; } catch (e) {}
  document.querySelectorAll('[data-visit-periods] [data-period]').forEach((b) => {
    b.addEventListener('click', () => {
      try { localStorage.setItem(VISIT_KEY, b.dataset.period); } catch (e) {}
      loadVisitors(b.dataset.period);
    });
  });
  loadVisitors(period);
}

async function open() {
  gate('one moment.');
  let me;
  try { me = await api('GET', '/api/admin'); } catch (e) {
    // signed in, but not the owner: one line and nothing else
    gate(e.status === 401 || e.status === 403 ? NOT_OWNER : RESTING);
    return;
  }
  gate('');
  $('[data-admin-who]').textContent = 'signed in as ' + me.email.toLowerCase() + '.';
  $('[data-admin-sign-out]').addEventListener('click', async () => {
    await signOutHere();
    location.href = 'index.html';
  });
  $('#admin-view').hidden = false;
  wireSections();
  try { wireShop(await api('GET', '/api/admin/shop')); } catch (e) { $('[data-shop-state]').textContent = RESTING; }
  wireOrderGroups();
  wireAskingAll();
  loadOrders().then(loadGifts);
  wireProducts();
  loadProducts();
  wireFeatured();
  loadFeatured();
  loadNotify();
  loadRequests();
  loadCustomOrders();
  wirePromo();
  loadPromo();
  loadRestock();
  wireCodes();
  loadCodes();
  loadCollectors();
  wireHeard();
  wireVisitors();
  wireMedia();
  loadMedia();
  loadReviews();
  loadHomeReviews();
  loadInstagram();
}

(async function start() {
  user = await signedInUser();
  if (!user) showSignIn();
  else open();
})();
