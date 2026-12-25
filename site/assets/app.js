/* j+k adventures: shop and bag. The shelf comes from /api/catalog (our products, with Square's prices and stock);
   "check out" goes to our own checkout page (/checkout, site/assets/checkout.js, server/checkout.js). The bag holds keys: "aussie" is the standard
   aussie pin, "aussie:large" the large one. A board with add-ons is a line of its own, its choices and names after
   the key: "bay-area-pin-board|custom.names,frame.brown|justin%20%26%20kitty", and photos for its emojis after that
   ("|<id>.<id>"). */
(function () {
  'use strict';

  var CONTACT_EMAIL = 'support@ourjkadventures.com';
  var PIN_IMG = {};
  ['aussie', 'beagle', 'cavalier', 'corgi', 'dachshund', 'doodle', 'french-bulldog', 'german-shepherd', 'golden', 'husky',
    'pit-bull', 'pomeranian', 'pug', 'rottweiler', 'shiba', 'terrier', 'yorkie'].forEach(function (s) {
    // ?v= changes whenever pin pictures are redone, so browsers don't keep showing an old one for a week (see _headers)
    PIN_IMG[s] = 'assets/img/pins/' + s + '.webp?v=9';
    // its sticker pack shows the same pup's drawing until there are photos of the packs
    PIN_IMG[s + '-stickers'] = PIN_IMG[s];
  });
  // the mix & match pack: three pups together
  PIN_IMG['mix-stickers'] = 'assets/img/stickers/mix-stickers.webp?v=1';

  /* ---------- storage that survives a blocked localStorage ---------- */
  var mem = {};
  function save(k, v) {
    mem[k] = v;
    try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {}
  }
  function read(k) {
    try { var v = localStorage.getItem(k); if (v !== null) return v; } catch (e) {}
    return mem[k] === undefined ? null : mem[k];
  }

  /* ---------- the catalog (/api/catalog) ---------- */
  var catalog = { currency: 'USD', open: false, items: {}, byKey: {}, featured: [], shipping: [] };
  var catalogPromise = null;
  function loadCatalog(fresh) {
    if (catalogPromise && !fresh) return catalogPromise;
    catalogPromise = fetch('/api/catalog', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('catalog ' + r.status);
      return r.json();
    }).then(function (j) {
      catalog.currency = j.currency || 'USD';
      catalog.open = j.open === true;
      catalog.items = {};
      catalog.byKey = {};
      // the owner's picks for the carousel at the top of the shop: slugs, already only ones in stock
      catalog.featured = Array.isArray(j.featured) ? j.featured : [];
      // whether "email me when it's here" is offered (the site's email is set up)
      catalog.email = j.email === true;
      // the shipping choices for the bag (ground, priority, express). the server keeps the prices honest
      catalog.shipping = Array.isArray(j.shipping) ? j.shipping : [];
      // where we ship (u.s. states and d.c.) and how long a gift note may be. the server checks both again
      catalog.states = Array.isArray(j.states) ? j.states : [];
      catalog.giftMax = Number(j.gift_max) || 100;
      // the checkout page's "how did you hear about us?" choices
      catalog.heardFrom = Array.isArray(j.heard_from) ? j.heard_from : [];
      catalog.heardOtherMax = Number(j.heard_other_max) || 100;
      // the checkout page's embedded card form (Square's Web Payments SDK), or null for Square's hosted page
      catalog.card = j.card || null;
      // whether photos for a board's emojis can be added on its page (server/emoji-photos.js)
      catalog.emojiPhotos = j.emoji_photos === true;
      (j.items || []).forEach(function (p) {
        p.sizes = p.sizes || [];
        catalog.items[p.slug] = p;
        p.sizes.forEach(function (sz) { catalog.byKey[sz.key] = { product: p, size: sz }; });
      });
      // a pin that's with collectors first: before anything is drawn, find out whether this visitor has a first
      // look (only asked when there is such a pin, and only of someone signed in)
      if (!(j.items || []).some(function (p) { return p.early; })) return catalog;
      return askFirstLook().then(function () { return catalog; });
    });
    catalogPromise.catch(function () { catalogPromise = null; });
    return catalogPromise;
  }

  /* ---------- helpers ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function money(n, cur) {
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur || 'USD' }).format(n); }
    catch (e) { return '$' + Number(n).toFixed(2); }
  }
  function svg(paths) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.5');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    paths.forEach(function (d) {
      var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      s.appendChild(p);
    });
    return s;
  }

  // pups whose name changed: an old link or a bag saved before the change still finds the new one
  var RENAMED_PUPS = { poodle: 'doodle' };

  /* ---------- the bag: lives in this browser until checkout ---------- */
  var cart = {};
  // a bag line: a key, and for a board its add-ons ("frame.brown") and the names to paint, like a ticket clipped to it
  var LINE_RE = /^[a-z0-9-]{1,40}(:large)?(\|[a-z0-9.,-]{1,120}(\|[^|]{0,500}(\|[a-f0-9.]{32,98})?)?)?$/;
  function lineKey(id) { return String(id).split('|')[0]; }
  function lineChoice(id) {
    var parts = String(id).split('|');
    var addons = {};
    (parts[1] ? parts[1].split(',') : []).forEach(function (x) {
      var d = x.split('.');
      if (d.length === 2 && d[0] && d[1]) addons[d[0]] = d[1];
    });
    var names = '';
    try { names = parts[2] ? decodeURIComponent(parts[2]) : ''; } catch (e) {}
    var photos = (parts[3] || '').split('.').filter(function (id) { return /^[a-f0-9]{32}$/.test(id); });
    return { addons: addons, names: names, photos: photos };
  }
  function makeLine(key, addons, names, photos) {
    var picks = Object.keys(addons || {}).filter(function (g) { return addons[g]; }).sort()
      .map(function (g) { return g + '.' + addons[g]; });
    if (!picks.length) return key;
    var pics = (photos || []).join('.');
    return key + '|' + picks.join(',') + (names || pics ? '|' + encodeURIComponent(names || '') : '') + (pics ? '|' + pics : '');
  }
  // the line's add-ons as the shop offers them now: [{ group, choice }], or null when one isn't offered any more
  function linePicks(id) {
    var en = catalog.byKey[lineKey(id)];
    var want = lineChoice(id).addons;
    var groups = (en && en.size.addons) || [];
    var out = [];
    var ok = true;
    Object.keys(want).forEach(function (gid) {
      var g = groups.filter(function (x) { return x.id === gid; })[0];
      var c = g && g.choices.filter(function (x) { return x.id === want[gid]; })[0];
      if (c) out.push({ group: g, choice: c }); else ok = false;
    });
    // in the order the page shows them: the frame, then the names
    out.sort(function (a, b) { return groups.indexOf(a.group) - groups.indexOf(b.group); });
    return ok ? out : null;
  }
  // one of this line, add-ons and all. only for showing: the server works out what's charged
  function lineCents(id) {
    var en = catalog.byKey[lineKey(id)];
    if (!en) return 0;
    return (linePicks(id) || []).reduce(function (n, p) { return n + p.choice.price_cents; }, en.size.price_cents);
  }
  // "brown frame", "names: justin & kitty"
  function lineExtras(id) {
    var all = linePicks(id) || [];
    // a mix & match pack's pups say so together: "picks: aussie, corgi, shiba"
    var pups = all.filter(function (p) { return p.choice.pick; }).map(function (p) { return p.choice.name; });
    var words = all.filter(function (p) { return !p.choice.pick; }).map(function (p) { return p.choice.name; });
    if (pups.length) words.push('picks: ' + pups.join(', '));
    var ch = lineChoice(id);
    if (ch.names) words.push('names: ' + ch.names);
    if (ch.photos.length) words.push(ch.photos.length + (ch.photos.length > 1 ? ' photos' : ' photo') + ' for the emojis');
    return words;
  }
  function lineBuyable(id) { return buyable(catalog.byKey[lineKey(id)]) && linePicks(id) !== null; }
  var drawer, scrim, bodyEl, footEl, countEls, lastFocus;

  function loadCart() {
    try {
      var o = JSON.parse(read('jka_cart') || '{}');
      cart = {};
      var renamed = false;
      Object.keys(o).forEach(function (s) {
        var q = Math.floor(Number(o[s]));
        var k = s.replace(/^[a-z0-9-]+/, function (slug) { return RENAMED_PUPS[slug] || slug; });
        if (k !== s) renamed = true;
        if (LINE_RE.test(k) && k.length <= 600 && q > 0) cart[k] = Math.min((cart[k] || 0) + q, 20);
      });
      if (renamed) saveCart();
    } catch (e) { cart = {}; }
  }
  function saveCart() {
    save('jka_cart', Object.keys(cart).length ? JSON.stringify(cart) : null);
    cartChanged();
  }
  // the checkout page repaints its order summary when the bag or the shipping choice changes (site/assets/checkout.js)
  function cartChanged() {
    try { document.dispatchEvent(new CustomEvent('jka:cart')); } catch (e) {}
  }
  function itemCount() { return Object.keys(cart).reduce(function (n, s) { return n + cart[s]; }, 0); }
  function paintCount() {
    var n = itemCount();
    countEls.forEach(function (c) { c.textContent = String(n); c.hidden = n === 0; });
  }

  function buildDrawer() {
    scrim = el('div', 'scrim');
    scrim.addEventListener('click', closeBag);
    drawer = el('aside', 'drawer');
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-label', 'your bag');
    drawer.setAttribute('aria-hidden', 'true');

    var head = el('div', 'drawer-head');
    head.appendChild(el('h2', null, 'your bag'));
    var close = el('button', 'icon-btn');
    close.type = 'button';
    close.setAttribute('aria-label', 'close your bag');
    close.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
    close.addEventListener('click', closeBag);
    head.appendChild(close);

    bodyEl = el('div', 'drawer-body');
    footEl = el('div', 'drawer-foot');
    drawer.appendChild(head);
    drawer.appendChild(bodyEl);
    drawer.appendChild(footEl);
    document.body.appendChild(scrim);
    document.body.appendChild(drawer);

    document.addEventListener('keydown', function (e) {
      // the bag's own escape: marked as handled, so the pup card underneath stays open
      if (e.key === 'Escape' && drawer.classList.contains('open')) { e.preventDefault(); closeBag(); }
    });
    // back with the back button: the browser may show this page just as it was left, so paint the bag afresh
    window.addEventListener('pageshow', function (e) {
      if (e.persisted && drawer.classList.contains('open')) refreshCart(true);
    });
  }

  // added: the name of what just went in ("aussie pin"), when the bag opens because of it. the bag then says so on top,
  // and that line takes the focus, so a screen reader reads it out
  var justAdded = '';
  function openBag(added) {
    justAdded = typeof added === 'string' ? added : '';
    if (!drawer.classList.contains('open') && !justAdded) lastFocus = document.activeElement;
    drawer.classList.add('open');
    scrim.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    var c = drawer.querySelector('.icon-btn');
    if (c && !justAdded) c.focus();
    loadBagPhotos();
    refreshCart().then(function () {
      var note = justAdded && bodyEl.querySelector('.bag-added');
      if (note) note.focus(); else if (c && document.activeElement !== c) c.focus();
    });
  }
  function closeBag() {
    justAdded = '';
    drawer.classList.remove('open');
    scrim.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function onCheckout() { return !!document.querySelector('[data-checkout]'); }

  // the most of one thing the bag may hold: what is on the shelf, and never more than 20
  function maxQty(entry) { return catalog.open ? Math.min(20, entry.size.stock) : 20; }
  function buyable(entry) { return !!entry && catalog.open && entry.size.stock > 0 && !(entry.product.early && firstLook !== true); }

  /* ---------- collectors first (the collector's path, three pins: server/interest.js, server/codes.js) ---------- */
  // The owner can switch a pin to "collectors first": it's in the shop for everyone to see, but only an account with
  // a first look can buy it yet. The server decides at checkout; this only decides what the page offers. null until
  // asked, then true or false for this visit.
  var firstLook = null;
  var firstLookAsk = null;
  function askFirstLook() {
    if (firstLookAsk) return firstLookAsk;
    firstLookAsk = signInTicket().then(function (token) {
      if (!token) return false;
      return fetch('/api/collection', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : {}; })
        .then(function (c) { return !!(c.rewards && c.rewards.early); });
    }).catch(function () { return false; }).then(function (yes) { firstLook = yes; return yes; });
    return firstLookAsk;
  }
  // the same shape as the buy area, with the price but no button: what it is, and how to get a first look
  function earlyArea(p) {
    var area = el('div', 'buy');
    var first = p.sizes[0];
    area.appendChild(el('p', 'price', first ? money(first.price_cents / 100, catalog.currency) : ''));
    area.appendChild(el('p', 'caption stock-line', 'with our collectors first. it\'ll be in the shop for everyone soon.'));
    var how = el('p', 'caption early-how', 'a first look comes with three pins registered. ');
    var link = el('a', null, read('jka_user') === null ? 'sign in' : 'see my collection');
    link.href = read('jka_user') === null ? '/sign-in' : '/collection';
    how.appendChild(link);
    how.appendChild(document.createTextNode('.'));
    area.appendChild(how);
    return area;
  }

  // the small picture beside each thing in the bag: our own first photo of it (the one its page leads with), or its
  // drawing when we have no photo yet. the photos are asked for once a page, the first time the bag opens or on /checkout, whose order summary shows the same pictures; the drawing holds the spot until they come
  var bagPhotos = null; // slug -> address of its photo, once we know
  var bagPhotosAsked = false;
  function loadBagPhotos() {
    if (bagPhotosAsked) return;
    bagPhotosAsked = true;
    fetch('/api/media')
      .then(function (r) { if (!r.ok) throw new Error('media'); return r.json(); })
      .then(function (data) {
        bagPhotos = {};
        (data.photos || []).forEach(function (ph) {
          if (ph.from === 'shop' && !bagPhotos[ph.slug]) bagPhotos[ph.slug] = ph.src;
        });
        Array.prototype.forEach.call(document.querySelectorAll('.lpic'), paintBagPic);
      })
      .catch(function () { bagPhotosAsked = false; }); // the drawings stay; the next time the bag opens asks again
  }
  function paintBagPic(pic) {
    var slug = pic.getAttribute('data-slug');
    var img = pic.firstChild;
    var drawing = PIN_IMG[slug] || BOARD_IMG[slug] || '';
    var photo = bagPhotos && bagPhotos[slug];
    img.onerror = photo && drawing ? function () { img.onerror = null; img.className = ''; img.src = drawing; } : null;
    img.className = photo ? 'is-photo' : '';
    if (photo || drawing) img.src = photo || drawing;
    pic.hidden = !(photo || drawing);
  }
  function bagPic(slug) {
    var pic = el('span', 'lpic');
    pic.setAttribute('data-slug', slug);
    var img = el('img');
    img.alt = ''; // the name is right beside it
    img.width = 64;
    img.height = 64;
    pic.appendChild(img);
    paintBagPic(pic);
    return pic;
  }

  function paintDrawer() {
    var moreWas = lookAtMore();
    bodyEl.textContent = '';
    footEl.textContent = '';
    // keys for products we know, even ones not for sale right now, so the bag can say so
    var keys = Object.keys(cart).filter(function (k) { return catalog.items[lineKey(k).split(':')[0]]; });
    if (!keys.length) {
      bodyEl.appendChild(el('p', 'empty', 'your bag is empty. a pin would look good in it.'));
      return;
    }
    if (justAdded) {
      var added = el('p', 'bag-added', 'the ' + justAdded + ' is in your bag.');
      added.tabIndex = -1;
      bodyEl.appendChild(added);
    }
    var sum = 0;
    var ready = 0;
    var trimmed = false;
    keys.forEach(function (k) {
      var entry = catalog.byKey[lineKey(k)];
      var name = lineName(k);
      var extras = lineExtras(k);
      var row = el('div', 'line');
      row.appendChild(bagPic(lineKey(k).split(':')[0]));
      row.appendChild(el('div', 'lname', name));
      var ctl = el('div', 'lctl');
      var rm = el('button', 'linklike', 'remove');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'remove ' + name);
      rm.addEventListener('click', function () { changeQty(k, 0); });

      if (catalog.open && !lineBuyable(k)) {
        // gone from the shelf since it went in the bag, or one of its add-ons isn't offered now
        row.appendChild(el('div', 'lprice', buyable(entry) ? 'not available.' : 'sold out.'));
        ctl.appendChild(el('span', 'caption', 'it will not be in this order.'));
        ctl.appendChild(rm);
        row.appendChild(ctl);
        bodyEl.appendChild(row);
        return;
      }
      if (entry && cart[k] > maxQty(entry)) { cart[k] = maxQty(entry); trimmed = true; }
      var q = cart[k];
      if (entry) { sum += lineCents(k) * q; ready++; }
      row.appendChild(el('div', 'lprice', entry ? money(lineCents(k) * q / 100, catalog.currency) : ''));
      var qty = el('div', 'qty');
      var minus = el('button', null, '−');
      minus.type = 'button';
      minus.setAttribute('aria-label', 'one fewer ' + name);
      var plus = el('button', null, '+');
      plus.type = 'button';
      plus.setAttribute('aria-label', 'one more ' + name);
      if (entry && q >= maxQty(entry)) plus.disabled = true;
      qty.appendChild(minus);
      qty.appendChild(el('span', null, String(q)));
      qty.appendChild(plus);
      minus.addEventListener('click', function () { changeQty(k, q - 1); });
      plus.addEventListener('click', function () { changeQty(k, q + 1); });
      ctl.appendChild(qty);
      ctl.appendChild(rm);
      row.appendChild(ctl);
      if (extras.length) row.appendChild(el('p', 'caption lnote', extras.join(' · ')));
      if (entry && entry.size.preorder) row.appendChild(el('p', 'caption lnote', preorderText(entry.product)));
      else if (catalog.open && entry && q >= entry.size.stock) row.appendChild(el('p', 'caption lnote', 'that is all we have of this one.'));
      bodyEl.appendChild(row);
    });
    if (trimmed) { saveCart(); paintCount(); }
    // the strip at the bottom stays put while the items scroll, like the counter at the end of a shop aisle: the
    // subtotal, how far from free shipping, the shipping choice, then the total and the button, always in sight.
    // the few more pins and the notes scroll with the items, right under them
    var summary = el('div', 'bag-summary');
    var sub = el('div', 'subtotal');
    sub.appendChild(el('span', null, 'subtotal'));
    sub.appendChild(el('span', null, money(sum / 100, catalog.currency)));
    summary.appendChild(sub);
    if (!catalog.open || !ready || !catalog.shipping.length) {
      if (!catalog.open) bodyEl.appendChild(el('p', 'caption bag-note', 'the shop opens soon. your bag will keep these for you.'));
      paintFoot(sum, catalog.open ? 'check out' : 'coming soon', null);
      summary.appendChild(el('p', 'caption', 'shipping and tax are added at checkout.'));
      footEl.insertBefore(summary, footEl.firstChild);
      return;
    }
    if (!onCheckout()) paintSuggestions(bodyEl, moreWas);
    if (hasPreorder()) bodyEl.appendChild(el('p', 'caption bag-note', preorderTogether()));
    // the checkout page asks where it goes, takes the payment and shows the tax. on the checkout page itself the
    // button just closes the bag, back to the page
    paintFoot(sum + shipCents(shipChoice()), onCheckout() ? 'back to checkout' : 'check out', function () {
      if (onCheckout()) closeBag(); else location.href = '/checkout';
    });
    // in the page before the bar is drawn, so it can slide from its last width
    footEl.insertBefore(summary, footEl.firstChild);
    paintFreeShip(summary);
    paintShipping(sum, summary);
    // last, once everything is in place, so measuring it doesn't nudge how far the bag is scrolled
    slideMore(moreWas);
  }

  // the strip at the bottom of the bag: the total (with shipping once it's chosen) and one button, always in sight.
  // onGo null: the button shows but can't be pressed (the shop is closed, or nothing in the bag can be bought)
  function paintFoot(cents, label, onGo) {
    footEl.textContent = '';
    if (givingOn()) footEl.appendChild(el('p', 'bag-giving', GIVING_WORDS));
    var row = el('div', 'foot-row');
    var total = el('div', 'total');
    total.appendChild(el('span', 'total-label', 'total'));
    total.appendChild(el('span', 'total-amount', money(cents / 100, catalog.currency)));
    total.appendChild(el('span', 'total-note', 'plus tax'));
    var go = el('button', 'jka-btn', label);
    go.type = 'button';
    if (onGo) go.addEventListener('click', onGo); else go.disabled = true;
    row.appendChild(total);
    row.appendChild(go);
    footEl.appendChild(row);
    return go;
  }

  // a pre-order in the bag holds the whole order: it all ships together once the last pre-order pin arrives
  function bagPreorders() {
    return Object.keys(cart).map(function (k) { return catalog.byKey[lineKey(k)]; })
      .filter(function (en) { return buyable(en) && en.size.preorder; });
  }
  function hasPreorder() { return bagPreorders().length > 0; }
  // the same rule the server uses (site/_worker.js): the latest of the bag's pre-order dates. here it's only for showing
  function preorderTogether() {
    var last = bagPreorders().map(function (en) { return preorderDate(en.product); }).sort().pop();
    return 'your order has a pre-order in it, so it all ships together around ' + prettyDate(last) + ', once the pins arrive.';
  }

  // the shipping choice: one radio per option from /api/catalog, remembered in this browser.
  // the price shown here is only for the customer to see: the server charges its own (products.json)
  function shipChoice() {
    var saved = read('jka_ship');
    for (var i = 0; i < catalog.shipping.length; i++) if (catalog.shipping[i].id === saved) return catalog.shipping[i];
    return catalog.shipping[0];
  }
  // the same rule the server uses (server/catalog.js shippingCharge): shipping is for the pins. a board's shipping is
  // in its price, so a bag of only boards ships free, and the pins' free line counts pins only. here it's only for
  // showing; the server decides what's charged
  function bagKinds() {
    var out = { pins: 0, pin: false, board: false };
    Object.keys(cart).forEach(function (k) {
      var en = catalog.byKey[lineKey(k)];
      if (!buyable(en)) return;
      // stickers ship with the pins and count toward free shipping like them (server/catalog.js shippingCharge)
      if (en.product.kind === 'board') out.board = true;
      else { out.pin = true; out.pins += en.size.price_cents * cart[k]; if (en.product.kind === 'sticker') out.sticker = true; else out.realPin = true; }
    });
    return out;
  }
  // stickers with no pin have their own price (sticker_cents). pinOnUs: checkout is adding a collector's path pin
  function shipCents(o, pinOnUs) {
    var b = bagKinds();
    if (!b.pin) return 0;
    if (o.free_over_cents && b.pins >= o.free_over_cents) return 0;
    return !b.realPin && !pinOnUs && typeof o.sticker_cents === 'number' ? o.sticker_cents : o.cents;
  }
  // nothing but stickers in the bag: on ground they go by stamped mail (sticker_name), which has no tracking number
  function shipStamped(o, pinOnUs) {
    var b = bagKinds();
    return !!o.sticker_name && b.pin && !b.realPin && !b.board && !pinOnUs;
  }
  function shipName(o, pinOnUs) { return shipStamped(o, pinOnUs) ? o.sticker_name : o.name; }
  // "ground shipping", or just "stamped mail"
  function shipPhrase(o, pinOnUs) { return shipStamped(o, pinOnUs) ? o.sticker_name : o.name + ' shipping'; }
  var STAMPED_WORDS = 'stickers on their own go by stamped mail, without a tracking number.';
  // a board in the bag: what to say about its shipping. '' when there's no board
  function boardShipWords() {
    var b = bagKinds();
    if (!b.board) return '';
    return b.pin ? 'your board\'s shipping is in its price, and it ships to you on its own. the shipping here is for your pins.'
      : 'shipping is free: it\'s in your board\'s price. your board ships to you on its own.';
  }
  // the shipping choice, into `into` (the summary under the items). changing it updates the total at the bottom
  function paintShipping(sum, into) {
    // only boards: nothing to choose, their shipping is in their price
    if (!bagKinds().pin) {
      var only = el('div', 'ship');
      only.appendChild(el('p', 'caption', boardShipWords()));
      into.appendChild(only);
      return;
    }
    var stamped = el('p', 'caption', STAMPED_WORDS);
    stamped.hidden = !shipStamped(shipChoice());
    function paintGrand() {
      var amount = footEl.querySelector('.total-amount');
      if (amount) amount.textContent = money((sum + shipCents(shipChoice())) / 100, catalog.currency);
      stamped.hidden = !shipStamped(shipChoice());
    }
    // one row: "shipping" and a drop-down, so the bag's fixed strip stays snug ("ground, 2 to 5 days, free")
    var box = el('div', 'ship');
    var row = el('div', 'ship-row');
    var label = el('label', 'ship-label', 'shipping');
    label.htmlFor = 'jka-ship';
    var pick = el('select');
    pick.id = 'jka-ship';
    catalog.shipping.forEach(function (o) {
      var cents = shipCents(o);
      // "stamped mail" leaves its days to the checkout page, so its price isn't cut off on a phone
      var opt = el('option', null, [shipName(o), shipStamped(o) ? '' : o.days, cents === 0 ? 'free' : money(cents / 100, catalog.currency).replace(/\.00$/, '')]
        .filter(Boolean).join(', '));
      opt.value = o.id;
      opt.selected = o.id === shipChoice().id;
      pick.appendChild(opt);
    });
    pick.addEventListener('change', function () { save('jka_ship', pick.value); paintGrand(); cartChanged(); });
    row.appendChild(label);
    row.appendChild(pick);
    box.appendChild(row);
    box.appendChild(stamped);
    if (boardShipWords()) box.appendChild(el('p', 'caption', boardShipWords()));
    into.appendChild(box);
  }

  // how far the pins in the bag are from free ground shipping (the owner asked for this in 2026-12; it replaced the
  // single "free when your pins come to $35" line). calm words and a thin bar, nothing flashing. counted the same way
  // as the server (pins only, at square's prices), but only for showing: the server decides what's charged
  // the bag is drawn afresh on every change, so the bar remembers how full it was: each new bar starts there and
  // slides to its new width, like a thermometer rising or falling instead of jumping. the first one fills from empty
  var freeShipWas = 0;
  function paintFreeShip(into) {
    var freeOne = catalog.shipping.filter(function (o) { return o.free_over_cents; })[0];
    var b = bagKinds();
    if (!freeOne || !b.pin) return;
    var line = money(freeOne.free_over_cents / 100, catalog.currency).replace(/\.00$/, '');
    var left = freeOne.free_over_cents - b.pins;
    var box = el('div', 'free-ship');
    box.appendChild(el('p', 'free-ship-words', left <= 0
      ? shipPhrase(freeOne) + ' is on us, since your ' + (!b.realPin ? 'stickers come' : b.sticker ? 'pins and stickers come' : 'pins come') + ' to ' + line + ' or more.'
      : money(left / 100, catalog.currency).replace(/\.00$/, '') + (b.sticker ? ' more in pins or stickers, and ' : ' more in pins and ') + shipPhrase(freeOne) + ' is free.'));
    var bar = el('div', 'free-ship-bar');
    bar.setAttribute('aria-hidden', 'true');
    var fill = el('span');
    var pct = Math.min(100, Math.round(b.pins / freeOne.free_over_cents * 100));
    fill.style.width = freeShipWas + '%';
    if (pct >= 100) box.classList.add('is-free');
    bar.appendChild(fill);
    box.appendChild(bar);
    into.appendChild(box);
    // read its width once so the browser takes the old width as the starting point, then set the new one
    fill.getBoundingClientRect();
    fill.style.width = pct + '%';
    freeShipWas = pct;
  }

  // the pins (and stickers) in the bag come to enough for free ground shipping
  function freeShipReached() {
    var pins = bagKinds().pins;
    return catalog.shipping.some(function (o) { return o.free_over_cents && pins >= o.free_over_cents; });
  }

  // "a few more from the pack" shows only until shipping is free (the owner's ask, 2026-12-23). crossing that line with
  // the bag open folds it away, and dropping back under it folds it out again, like a drawer in the counter sliding shut
  // and open. the bag is drawn afresh on every change, so this remembers the section and how far along it was. the first
  // time the bag opens, or with "reduce motion" on, it's simply there or not
  var MORE_MS = 550;
  var moreBox = null;   // the section, as last drawn
  var moreMove = null;  // its slide, while it's moving
  function lookAtMore() {
    if (!drawer.classList.contains('open') || !bodyEl.querySelector('.line')) return null;
    if (!moreBox || !moreBox.isConnected) return { height: 0, opacity: 0, moving: false };
    return { height: moreBox.offsetHeight, opacity: Number(getComputedStyle(moreBox).opacity), moving: !!moreMove };
  }
  function slideMore(was) {
    // was null: there was no bag on screen to change from
    if (!moreBox || !moreBox.isConnected || !was || calmMotion() || !moreBox.animate) return;
    var leaving = moreBox.inert;
    // already on its way out, or already all there
    if (leaving ? moreMove : (was.height && !was.moving)) return;
    // an earlier slide lets go first, so the height read here is the full one
    moreBox.getAnimations().forEach(function (a) { a.cancel(); });
    var there = { height: moreBox.offsetHeight + 'px', paddingTop: getComputedStyle(moreBox).paddingTop, opacity: 1 };
    var now = { height: was.height + 'px', paddingTop: was.height ? there.paddingTop : '0px', opacity: was.opacity };
    var box = moreBox;
    box.style.overflow = 'hidden';
    var move = box.animate([now, leaving ? { height: '0px', paddingTop: '0px', opacity: 0 } : there],
      { duration: MORE_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' });
    moreMove = move;
    move.onfinish = function () {
      if (moreMove === move) moreMove = null;
      if (leaving) { box.remove(); return; }
      box.style.overflow = '';
      move.cancel(); // lets go of the fixed height
    };
  }

  // a few more pins that are in stock and not in the bag yet, each with a quick add. the owner's featured picks come
  // first, then the board's order. a pin in two sizes adds its standard size, or the size that's in stock
  var SUGGEST_MAX = 3;
  function suggestSize(p) {
    var ok = p.sizes.filter(function (sz) { return !sz.preorder && sz.stock > 0 && buyable(catalog.byKey[sz.key]); });
    return ok[0] || null;
  }
  function paintSuggestions(into, was) {
    if (freeShipReached()) {
      // the section as it was, on its way out: nothing in it can be pressed or read out any more
      if (!moreBox || !was || !was.height || calmMotion() || !moreBox.animate) { moreBox = null; moreMove = null; return; }
      if (!moreBox.inert) { moreBox.inert = true; moreMove = null; }
      into.appendChild(moreBox);
      return;
    }
    moreBox = null;
    moreMove = null;
    var inBag = {};
    Object.keys(cart).forEach(function (k) { inBag[lineKey(k).split(':')[0]] = true; });
    var order = catalog.featured.concat(PUP_ORDER).filter(function (s, i, a) { return a.indexOf(s) === i; });
    var picks = order.map(function (s) { return catalog.items[s]; }).filter(function (p) {
      return p && p.kind === 'pin' && !inBag[p.slug] && p.available !== false && suggestSize(p);
    }).slice(0, SUGGEST_MAX);
    if (!picks.length) return;
    var box = el('section', 'bag-more');
    box.setAttribute('aria-label', 'more pins you could add');
    box.appendChild(el('h3', 'bag-more-title', 'a few more from the pack'));
    var list = el('ul', 'bag-more-list');
    picks.forEach(function (p) {
      var sz = suggestSize(p);
      var li = el('li', 'bag-more-row');
      var img = el('img');
      img.src = PIN_IMG[p.slug] || '';
      img.alt = '';
      img.width = 48;
      img.height = 48;
      img.loading = 'lazy';
      li.appendChild(img);
      var words = el('span', 'bag-more-words');
      var name = (sz.size === 'large' ? 'large ' : '') + pupName(p);
      words.appendChild(el('span', 'bag-more-name', name));
      words.appendChild(el('span', 'bag-more-price', priceOf(sz)));
      li.appendChild(words);
      var add = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'add');
      add.type = 'button';
      add.setAttribute('aria-label', 'add the ' + name + ' pin to your bag, ' + priceOf(sz));
      add.addEventListener('click', function () {
        if (!buyable(catalog.byKey[sz.key])) return;
        cart[sz.key] = Math.min((cart[sz.key] || 0) + 1, maxQty(catalog.byKey[sz.key]));
        saveCart();
        paintCount();
        pixel('AddToCart', [{ key: sz.key, qty: 1 }]);
        justAdded = lineName(sz.key);
        paintDrawer();
        var note = bodyEl.querySelector('.bag-added');
        if (note) note.focus();
      });
      li.appendChild(add);
      list.appendChild(li);
    });
    box.appendChild(list);
    into.appendChild(box);
    moreBox = box;
  }

  function refreshCart(fresh) {
    return loadCatalog(fresh).then(function () { paintCount(); paintDrawer(); }).catch(function () {
      bodyEl.textContent = '';
      footEl.textContent = '';
      bodyEl.appendChild(el('p', 'empty', 'we could not open your bag just now. try again in a moment.'));
    });
  }

  function changeQty(key, qty) {
    var entry = catalog.byKey[lineKey(key)];
    if (qty < 1) delete cart[key]; else cart[key] = Math.min(qty, entry ? maxQty(entry) : 20);
    saveCart();
    paintCount();
    paintDrawer();
  }

  // "aussie pin", "large aussie pin", "goldie pin", "bay area pin board"
  function lineName(key) {
    var parts = lineKey(key).split(':');
    var p = catalog.items[parts[0]];
    if (!p) return key;
    return (parts[1] === 'large' ? 'large ' : '') + pupName(p) + (p.kind === 'pin' ? ' pin' : '');
  }

  /* ---------- accounts: the header link, and a sign-in ticket for checkout (see account.js) ---------- */
  function paintAccountLink() {
    var name = read('jka_user');
    Array.prototype.forEach.call(document.querySelectorAll('[data-account-link]'), function (a) {
      a.textContent = name === null ? 'sign in' : (name.toLowerCase() || 'your account');
    });
  }
  // signed-out buyers, or a slow or blocked sign-in service, simply check out without a ticket
  function signInTicket() {
    if (read('jka_user') === null) return Promise.resolve(null);
    var ticket = import('/assets/account.js').then(function (m) { return m.currentToken(); });
    var giveUp = new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 4000); });
    return Promise.race([ticket, giveUp]).catch(function () { return null; });
  }

  /* ---------- the meta pixel's tray (assets/pixel.js) ---------- */
  // events wait here until pixel.js picks them up, and it only does once the visitor has said yes to the cookie
  // note. items: [{ key, qty }]. never lets a problem there reach the shop
  function pixel(name, items) {
    try {
      var tray = window.jkaPixel = window.jkaPixel || [];
      tray.push({ name: name, items: items });
      if (typeof tray.go === 'function') tray.go();
    } catch (e) {}
  }

  /* ---------- adding things ---------- */
  // addons and names: a board's choices ({ frame: 'brown' }) and what to paint on it, or nothing
  // photos: the ids of photos for a board's emojis. true when it went in the bag
  function addToBag(key, btn, label, addons, names, photos) {
    var entry = catalog.byKey[key];
    if (!buyable(entry)) return false;
    var id = makeLine(key, addons, names, photos);
    var before = cart[id] || 0;
    cart[id] = Math.min(before + 1, maxQty(entry));
    saveCart();
    paintCount();
    if (cart[id] > before) pixel('AddToCart', [{ key: key, qty: 1 }]);
    btn.textContent = cart[id] > before ? 'in your bag.' : 'that is all we have.';
    setTimeout(function () { btn.textContent = label; }, 1600);
    // the bag slides open to show it's in, with how far the pins are from free shipping and a few more to add.
    // closing it comes back to this button. when nothing more could go in, the button just says so, as before
    if (cart[id] > before) { lastFocus = btn; openBag(lineName(id)); }
    else { btn.disabled = true; setTimeout(function () { btn.disabled = false; }, 1600); }
    return cart[id] > before;
  }

  /* ---------- the shop ---------- */
  var PUP_ORDER = ['aussie', 'beagle', 'cavalier', 'corgi', 'dachshund', 'doodle', 'french-bulldog', 'german-shepherd', 'golden',
    'husky', 'pit-bull', 'pomeranian', 'pug', 'rottweiler', 'shiba', 'terrier', 'yorkie'];
  var PUP_BREED = {
    'aussie': 'australian shepherd', 'beagle': 'beagle', 'cavalier': 'cavalier king charles spaniel', 'corgi': 'corgi',
    'dachshund': 'dachshund', 'doodle': 'doodle', 'french-bulldog': 'french bulldog', 'german-shepherd': 'german shepherd', 'golden': 'golden retriever',
    'husky': 'siberian husky', 'pit-bull': 'pit bull', 'pomeranian': 'pomeranian', 'pug': 'pug',
    'rottweiler': 'rottweiler', 'shiba': 'shiba inu', 'terrier': 'terrier', 'yorkie': 'yorkshire terrier'
  };

  // "$12", not "$12.00" (a price with cents keeps them)
  function priceOf(sz) { return money(sz.price_cents / 100, catalog.currency).replace(/\.00$/, ''); }
  // the price line: "$12", or "$12 or $15" when a pin comes in two sizes. empty until it is linked to square
  function priceRange(p) {
    var prices = p.sizes.map(function (sz) { return sz.price_cents; }).filter(function (c, i, a) { return a.indexOf(c) === i; });
    var words = prices.map(function (c) { return money(c / 100, catalog.currency); }).join(' or ');
    // a board with add-ons (a frame, names) starts at its own price
    return words && p.sizes.some(function (sz) { return sz.addons && sz.addons.length; }) ? 'from ' + words : words;
  }
  function buttonLabel(sz) {
    if (!catalog.open) return 'coming soon';
    if (sz && sz.preorder) return 'pre-order';
    return sz && sz.stock > 0 ? 'add to bag' : 'sold out';
  }
  // "pre-order. expected in stock and shipping around december 15."
  function preorderText(p) { return 'pre-order. expected in stock and shipping around ' + prettyDate(preorderDate(p)) + '.'; }
  // the pin's date from the catalog: every pin on sale as a pre-order has one
  function preorderDate(p) { return p && p.preorder_date; }
  // "december 15", or "january 8, 2028" when it's not this year. the twin of prettyDate in server/preorder-words.js
  var FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  function prettyDate(date) {
    var bits = date.split('-');
    var year = String(new Date().getFullYear());
    return FULL_MONTHS[Number(bits[1]) - 1] + ' ' + Number(bits[2]) + (bits[0] !== year ? ', ' + bits[0] : '');
  }
  // a plain count, the same calm words whether there are 2 or 200. a pre-order says when it ships instead
  // pins and stickers: "ready to ship." with more than 5 on the shelf, "only 3 left." at 5 or fewer (the owner's
  // wording, 2026-12-16). a board keeps its plain "20 in stock." (made to order; its words are still to decide)
  var FEW_LEFT = 5;
  function stockText(sz) {
    if (!catalog.open || !sz) return '';
    var en = catalog.byKey[sz.key];
    if (sz.preorder) return preorderText(en && en.product);
    if (!(sz.stock > 0)) return '';
    if (en && en.product.kind === 'board') return sz.stock + ' in stock.';
    return sz.stock > FEW_LEFT ? 'ready to ship.' : 'only ' + sz.stock + ' left.';
  }

  /* ---------- "i'm interested": products the owner marked not available yet (see server/interest.js) ---------- */
  // the server is what counts one vote each; this only remembers which buttons this browser already tapped
  // each entry is "corgi@2": the pin and the round it was tapped in. when the owner sends "it's here", that pin's round
  // ends and the server clears its votes, so a tap from an earlier round no longer counts and the button is fresh
  // again. a plain "corgi" (saved before rounds existed) is round 0
  function interestedIn() {
    try { var a = JSON.parse(read('jka_interest') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function entrySlug(e) { return String(e).split('@')[0]; }
  function hasInterest(p) {
    var want = p.slug + '@' + (p.interest_round || 0);
    return interestedIn().some(function (e) { return e === want || (e === p.slug && !p.interest_round); });
  }
  function rememberInterest(p) {
    var a = interestedIn().filter(function (e) { return entrySlug(e) !== p.slug; });
    a.push(p.slug + '@' + (p.interest_round || 0));
    save('jka_interest', JSON.stringify(a));
  }
  function forgetInterest(slug) {
    var a = interestedIn().filter(function (e) { return entrySlug(e) !== slug; });
    save('jka_interest', a.length ? JSON.stringify(a) : null);
  }

  // "1 is interested." / "4 are interested."
  function interestedWords(n) { return n === 1 ? '1 is interested.' : n + ' are interested.'; }

  // same shape as buyArea (a price line, a stock line, a button) so every page places it the same way.
  // above the button only ever "not in the shop yet." and the count. below it, once tapped, a thank you and
  // (when the site's email is set up) a box to be emailed when it arrives
  function interestArea(p, btnClass) {
    var area = el('div', 'buy');
    var price = el('p', 'price', '');
    var line = el('p', 'caption stock-line', '');
    line.setAttribute('aria-live', 'polite');
    var btn = el('button', btnClass + ' interest-btn', '');
    btn.type = 'button';
    var name = p.kind === 'pin' ? pupName(p) + ' pin' : p.name;
    // an on and off button, like a light switch: tap to say you're interested, tap again to take it back
    btn.setAttribute('aria-label', 'i\'m interested in the ' + name);
    var after = el('div', 'notify');
    var thanks = notifyBox(p);
    var msg = el('p', 'caption notify-note');
    msg.setAttribute('role', 'status');
    after.appendChild(thanks);
    after.appendChild(msg);
    var voted = hasInterest(p);
    var sorry = 'we could not count that just now. try again in a moment.';
    function paint(note) {
      line.textContent = 'not in the shop yet.' + (p.interest > 0 ? ' ' + interestedWords(p.interest) : '');
      btn.textContent = voted ? 'you\'re interested.' : 'i\'m interested!';
      btn.setAttribute('aria-pressed', voted ? 'true' : 'false');
      btn.disabled = false;
      thanks.hidden = !voted;
      msg.textContent = note || '';
    }
    function send(method) {
      return fetch('/api/interest', { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: p.slug }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.status_code = r.status; return j; }); });
    }
    btn.addEventListener('click', function () {
      btn.disabled = true;
      btn.textContent = 'one moment.';
      if (voted) {
        send('DELETE').then(function (j) {
          if (j.status_code !== 200) { paint(sorry); return; }
          if (typeof j.count === 'number') p.interest = j.count;
          // "not counted" means this browser's vote was already gone (a cleared cookie, say): off either way
          voted = false;
          forgetInterest(p.slug);
          paint();
        }).catch(function () { paint(sorry); });
        return;
      }
      send('POST').then(function (j) {
        if (typeof j.count === 'number') p.interest = j.count;
        if (j.counted || j.reason === 'already') {
          voted = true;
          rememberInterest(p);
          paint();
        } else if (j.reason === 'limit') {
          // lots of taps from one connection today (a shared wifi, say): this one wasn't added, and that's fine
          paint('we have counted plenty from this connection today. thank you all the same.');
          btn.disabled = true;
        } else if (j.error === 'preorder') {
          paint('this one is being made now. refresh the page to leave your email for it.');
          btn.disabled = true;
        } else if (j.status_code === 409) {
          paint('this one just arrived in the shop. refresh the page to see it.');
          btn.disabled = true;
        } else {
          paint(sorry);
        }
      }).catch(function () { paint(sorry); });
    });
    area.appendChild(price);
    area.appendChild(line);
    area.appendChild(btn);
    area.appendChild(after);
    paint();
    return area;
  }

  /* ---------- pre-order: the owner says it's being made (see server/interest.js) ---------- */
  // while the shop is open and the pin is linked to square, a pre-order is bought like any pin (buyArea says when it
  // ships). otherwise, the same shape as buyArea with no price and no button: just that it's on its way, and (when
  // the site's email is set up) the box to be emailed when it arrives. never a vote
  function preorderArea(p) {
    var area = el('div', 'buy');
    area.appendChild(el('p', 'price', ''));
    area.appendChild(el('p', 'caption stock-line', 'being made now. coming soon.'));
    var after = el('div', 'notify');
    after.appendChild(notifyBox(p, ''));
    area.appendChild(after);
    return area;
  }

  /* ---------- "did you mean ...@gmail.com?": the slips people make most, caught before anything is sent ---------- */
  var MAIL_DOMAINS = ['gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'icloud.com',
    'me.com', 'mac.com', 'aol.com', 'comcast.net', 'att.net', 'sbcglobal.net', 'verizon.net', 'proton.me', 'protonmail.com',
    'ymail.com', 'mail.com', 'gmx.com'];
  // how many single-letter fixes apart two words are (a swapped pair of letters counts as one)
  function editsApart(a, b) {
    var d = [];
    for (var i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (var j = 0; j <= b.length; j++) { d[0][j] = j; }
    for (i = 1; i <= a.length; i++) {
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }
  // "pup@gmial.com" -> "pup@gmail.com". nothing for a domain that's fine as it is, or not close to a common one
  function suggestEmail(email) {
    var at = email.lastIndexOf('@');
    var domain = email.slice(at + 1).toLowerCase();
    if (MAIL_DOMAINS.indexOf(domain) >= 0) return null;
    for (var k = 0; k < MAIL_DOMAINS.length; k++) {
      if (editsApart(domain, MAIL_DOMAINS[k]) === 1) return email.slice(0, at + 1) + MAIL_DOMAINS[k];
    }
    return null;
  }

  // the line under a tapped "i'm interested": "thank you!", and when the site's email is set up,
  // "be notified when it's available:" with one email box. checked on the spot (looks like an email, a common
  // typo, a domain that takes mail), then on the list. nothing is sent until the pin arrives
  // lead: the words before the box ("thank you!" after a tap; nothing for a pin on pre-order)
  // back: { key, what } for "tell me when it's back", a sold-out size (server/restock.js), on its own list. without
  // it, "email me when it's here" for a product not in the shop yet (server/notify.js)
  function notifyBox(p, lead, back) {
    if (lead === undefined) lead = 'thank you!';
    var box = el('div', 'notify-thanks');
    var ask = back ? 'we\'ll email you once, when ' + back.what + ' is back:' : lead ? ' be notified when it\'s available:' : 'be notified when it\'s here:';
    var words = el('p', 'notify-words', lead + (catalog.email ? ask : ''));
    if (!lead && !catalog.email) words.hidden = true;
    box.appendChild(words);
    if (!catalog.email) return box;
    var form = el('form', 'notify-form');
    form.noValidate = true;
    var id = 'notify-' + (back ? 'back-' + back.key.replace(':', '-') : p.slug);
    var lab = el('label', 'sr-only', 'your email');
    lab.htmlFor = id;
    var input = el('input');
    input.type = 'email';
    input.id = id;
    input.name = 'email';
    input.placeholder = 'enter email';
    input.autocomplete = 'email';
    input.setAttribute('inputmode', 'email');
    var go = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'notify me');
    go.type = 'submit';
    var note = el('p', 'caption notify-note');
    note.setAttribute('role', 'status');
    form.appendChild(lab);
    form.appendChild(input);
    form.appendChild(go);
    box.appendChild(form);
    box.appendChild(note);
    function say(text, keepForm) {
      note.textContent = text;
      form.hidden = !keepForm;
      // the box is done with: "be notified when it's available:" would point at nothing
      if (!keepForm) { words.textContent = lead; words.hidden = !lead; }
      go.disabled = false;
    }
    // the address we already offered a fix for: pressing notify me again keeps it as typed
    var offered = null;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = input.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        input.setAttribute('aria-invalid', 'true');
        say('that email doesn\'t look quite right.', true);
        input.focus();
        return;
      }
      var fix = email !== offered && suggestEmail(email);
      if (fix) {
        offered = email;
        note.textContent = 'did you mean ' + fix + '? ';
        var use = el('button', 'link-btn', 'yes, use that');
        use.type = 'button';
        use.addEventListener('click', function () {
          input.value = fix;
          offered = fix;
          note.textContent = '';
          if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true }));
        });
        note.appendChild(use);
        note.appendChild(document.createTextNode(' or press notify me to keep it.'));
        return;
      }
      input.removeAttribute('aria-invalid');
      go.disabled = true;
      note.textContent = 'one moment.';
      fetch(back ? '/api/notify/back' : '/api/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(back ? { key: back.key, email: email } : { slug: p.slug, email: email }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.status_code = r.status; return j; }); })
        .then(function (j) {
          if (j.status === 'added') say('you\'re on the list. we\'ll email ' + email.toLowerCase() + (back ? ' when ' + back.what + ' is back.' : ' when it\'s here.'));
          else if (j.status === 'already') say('you\'re already on the list for this one.');
          else if (j.status === 'limit') say('we have had a lot of sign-ups from this connection today. try again tomorrow.');
          else if (j.error === 'email') { input.setAttribute('aria-invalid', 'true'); say('that email doesn\'t look quite right.', true); }
          else if (j.error === 'domain') {
            input.setAttribute('aria-invalid', 'true');
            say('we couldn\'t find mail at "' + email.slice(email.lastIndexOf('@') + 1) + '". check the part after the @.', true);
            input.focus();
          }
          else if (j.status_code === 409) say(back ? 'it\'s just come back in stock. refresh the page to see it.' : 'this one just arrived in the shop. refresh the page to see it.');
          else say('we could not do that just now. try again in a moment, or write to us at ' + CONTACT_EMAIL + '.', true);
        }).catch(function () { say('we could not do that just now. try again in a moment, or write to us at ' + CONTACT_EMAIL + '.', true); });
    });
    return box;
  }

  /* ---------- pin-request.html: "tell us what to make next" (server/pin-requests.js) ---------- */
  // the pin set comes from the address (/pin-request?set=pup-club, the pup club board's "request a breed"), and the
  // words under the big box follow whichever set is picked. name and email are optional; the email gets the same
  // "did you mean ...@gmail.com?" check as the "notify me" box. nothing is sent back to them
  var REQUEST_SETS = {
    'pup-club': {
      hint: 'which breed? anything that makes them special helps too, like their colors, their ears or that one silly face.',
      placeholder: 'a bernese mountain dog! black, white and rust, with a big fluffy tail, like our neighbor\'s dog ollie.',
      back: '/pup-club', backWords: 'back to the pup club'
    },
    hometown: {
      hint: 'which town or city? tell us what makes it home, like a favorite spot, a landmark or a local food.',
      placeholder: 'half moon bay, with the pumpkin patches and the foggy beach.',
      back: '/hometown-series', backWords: 'back to the hometown series'
    },
    zodiac: {
      hint: 'which animal, and is there anything you\'d love to see in it?',
      placeholder: 'the rabbit, for my mom. she was born in the year of the rabbit.',
      back: '/chinese-zodiac', backWords: 'back to the chinese zodiac'
    }
  };
  function initPinRequest() {
    var form = document.querySelector('[data-pin-request-form]');
    if (!form) return;
    var pick = form.querySelector('[data-request-set]');
    var about = form.querySelector('[data-request-about]');
    var hint = form.querySelector('[data-request-hint]');
    var name = form.querySelector('[data-request-name]');
    var email = form.querySelector('[data-request-email]');
    var msg = form.querySelector('[data-request-msg]');
    var go = form.querySelector('button[type="submit"]');
    var thanks = document.querySelector('[data-request-thanks]');
    var done = document.querySelector('[data-request-done]');
    var back = document.querySelector('[data-request-back]');
    var asked = /[?&]set=([a-z-]+)/.exec(location.search);
    if (asked && REQUEST_SETS[asked[1]]) {
      pick.value = asked[1];
      // the little back link goes to the set they came from
      if (back) { back.href = REQUEST_SETS[asked[1]].back; back.textContent = '\u2190 ' + REQUEST_SETS[asked[1]].backWords; }
    }
    function paintSet() {
      var s = REQUEST_SETS[pick.value] || REQUEST_SETS['pup-club'];
      hint.textContent = s.hint;
      about.placeholder = s.placeholder;
      done.href = s.back;
      done.textContent = s.backWords;
    }
    pick.addEventListener('change', paintSet);
    paintSet();
    function say(text, field) {
      msg.textContent = text;
      msg.hidden = !text;
      msg.classList.remove('ok');
      go.disabled = false;
      if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
    }
    [about, email, name].forEach(function (f) { f.addEventListener('input', function () { f.removeAttribute('aria-invalid'); }); });
    // the address we already offered a fix for: sending again keeps it as typed
    var offered = null;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var words = about.value.trim();
      var mail = email.value.trim();
      if (words.length < 2) { say('tell us a little about the pin you\'d like to see.', about); return; }
      if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { say('that email doesn\'t look quite right. it\'s optional, so you can leave it empty too.', email); return; }
      var fix = mail && mail !== offered && suggestEmail(mail);
      if (fix) {
        offered = mail;
        say('did you mean ' + fix + '? ');
        var use = el('button', 'link-btn', 'yes, use that');
        use.type = 'button';
        use.addEventListener('click', function () {
          email.value = fix;
          offered = fix;
          if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true }));
        });
        msg.appendChild(use);
        msg.appendChild(document.createTextNode(' or press send to keep it.'));
        return;
      }
      say('one moment.');
      msg.classList.add('ok');
      go.disabled = true;
      var body = { set: pick.value, about: words, name: name.value.trim(), email: mail, website: form.querySelector('[data-request-website]').value };
      fetch('/api/pin-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }); })
        .then(function (j) {
          if (j.status === 'added') {
            form.reset();
            pick.value = body.set;
            paintSet();
            offered = null;
            say('');
            form.hidden = true;
            thanks.hidden = false;
            thanks.focus();
          }
          else if (j.status === 'limit') say('we\'ve had a lot of requests from this connection today. try again tomorrow, or write to us at ' + CONTACT_EMAIL + '.');
          else if (j.error === 'about') say('tell us a little about the pin you\'d like to see, in 1000 letters or fewer.', about);
          else if (j.error === 'name') say('that name is a little long. 60 letters at most.', name);
          else if (j.error === 'email') say('that email doesn\'t look quite right. it\'s optional, so you can leave it empty too.', email);
          else if (j.error === 'domain') say('we couldn\'t find mail at "' + mail.slice(mail.lastIndexOf('@') + 1) + '". check the part after the @, or leave it empty.', email);
          else say('we couldn\'t send that just now. try again in a moment, or write to us at ' + CONTACT_EMAIL + '.');
        }).catch(function () { say('we couldn\'t send that just now. try again in a moment, or write to us at ' + CONTACT_EMAIL + '.'); });
    });
    document.querySelector('[data-request-again]').addEventListener('click', function () {
      thanks.hidden = true;
      form.hidden = false;
      about.focus();
    });
  }

  /* ---------- custom-order.html: pins of your own dog, 50 or more (server/custom-orders.js) ---------- */
  // everything we need to start a design, sent to us as one email with the photos attached. nothing is bought here.
  // the boxes are found by their names, which are also what the server calls them when one needs another look
  var CUSTOM_MIN = 50;
  var CUSTOM_MAX_PHOTOS = 6;
  var CUSTOM_SOONEST_DAYS = 56; // 8 weeks
  function initCustomOrder() {
    var form = document.querySelector('[data-custom-form]');
    if (!form) return;
    var f = form.elements;
    var msg = form.querySelector('[data-custom-msg]');
    var go = form.querySelector('button[type="submit"]');
    var thanks = document.querySelector('[data-custom-thanks]');
    var cost = form.querySelector('[data-custom-cards-cost]');
    var cardNotes = form.querySelector('[data-custom-card-notes]');
    var plainCost = cost.textContent;
    var writeUs = ' or write to us at ' + CONTACT_EMAIL + '.';
    var picker = photoPicker('custom-photos', [], { max: CUSTOM_MAX_PHOTOS, label: 'photos of your dog. one to ' + CUSTOM_MAX_PHOTOS + '.' });
    var tip = el('p', 'hint', 'clear, well-lit ones work best: one from the front, one from the side, and any markings you love.');
    picker.field.insertBefore(tip, picker.field.children[1]);
    form.querySelector('[data-custom-photos]').appendChild(picker.field);
    // the calendar grays out anything sooner than 8 weeks from today (a phone may still let you pick one: see wrong())
    var now = new Date();
    now.setDate(now.getDate() + CUSTOM_SOONEST_DAYS);
    f.need_by.min = now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2) + '-' + ('0' + now.getDate()).slice(-2);

    // whole pins only: "50", not "50.5" or "5e3"
    function quantity() { return /^\d+$/.test(f.quantity.value.trim()) ? Number(f.quantity.value) : 0; }
    function paintCards() {
      cardNotes.hidden = !f.cards.checked;
      var n = quantity();
      cost.textContent = f.cards.checked && n >= CUSTOM_MIN ? plainCost + ' that\'s $' + n.toLocaleString('en-US') + ' for ' + n.toLocaleString('en-US') + ' pins.' : plainCost;
    }
    f.cards.addEventListener('change', paintCards);
    f.quantity.addEventListener('input', paintCards);
    paintCards();

    function say(text, field) {
      msg.textContent = text;
      msg.hidden = !text;
      msg.classList.remove('ok');
      go.disabled = false;
      if (field === picker) picker.focus();
      else if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
    }
    form.addEventListener('input', function (e) { e.target.removeAttribute('aria-invalid'); });
    var WORDS = {
      name: 'what should we call you? 60 letters at most.',
      email: 'that email doesn\'t look quite right. we need it to write back to you.',
      company: 'that company name is a little long. 80 letters at most.',
      dog: 'tell us your dog\'s name, in 80 letters or fewer.',
      notes: 'tell us a little about your dog, in 1500 letters or fewer.',
      quantity: 'custom orders start at 50 pins. type a whole number, up to 10,000.',
      card_notes: 'that\'s a little long for the cards box. 500 letters at most.',
      need_by: 'pick a day at least 8 weeks from today, so there\'s time to get your pins right. it\'s optional, so you can leave it empty too.',
      zip: 'a zip code is five numbers, like 94607. it\'s optional, so you can leave it empty too.',
      rights: 'please tick the box to say we can use your photos to draw from.'
    };
    // the first box that needs another look, in the page's order
    function wrong(b) {
      if (!b.name) return 'name';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) return 'email';
      if (!b.dog) return 'dog';
      if (picker.busy() || !b.photos.length) return 'photos';
      if (!b.notes) return 'notes';
      if (b.quantity < CUSTOM_MIN || b.quantity > 10000) return 'quantity';
      if (f.need_by.validity && f.need_by.validity.badInput || (b.need_by && b.need_by < f.need_by.min)) return 'need_by';
      if (b.zip && !/^\d{5}(-\d{4})?$/.test(b.zip)) return 'zip';
      if (!b.rights) return 'rights';
      return '';
    }
    var offered = null;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (go.disabled) return;
      function words(k) { return f[k].value.trim(); }
      var body = {
        name: words('name'), email: words('email'), company: words('company'), dog: words('dog'), notes: words('notes'),
        photos: picker.value().map(function (p) { return p.jpeg; }),
        size: f.size.value, plating: f.plating.value, quantity: quantity(),
        cards: f.cards.checked, card_notes: f.cards.checked ? words('card_notes') : '',
        need_by: f.need_by.value, zip: words('zip'), rights: f.rights.checked, website: f.website.value
      };
      var bad = wrong(body);
      if (bad === 'photos') { say(picker.busy() ? 'one moment, your photos are still getting ready.' : 'add at least one photo of your dog, so we know who we\'re drawing.', picker); return; }
      if (bad) { say(WORDS[bad], f[bad]); return; }
      var fix = body.email !== offered && suggestEmail(body.email);
      if (fix) {
        offered = body.email;
        say('did you mean ' + fix + '? ');
        var use = el('button', 'link-btn', 'yes, use that');
        use.type = 'button';
        use.addEventListener('click', function () {
          f.email.value = fix;
          offered = fix;
          if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true }));
        });
        msg.appendChild(use);
        msg.appendChild(document.createTextNode(' or press send to keep it.'));
        return;
      }
      say('sending your photos. one moment.');
      msg.classList.add('ok');
      go.disabled = true;
      fetch('/api/custom-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }); })
        .then(function (j) {
          if (j.status === 'added') {
            say('');
            document.querySelector('[data-custom-dog]').textContent = body.dog;
            document.querySelector('[data-custom-mail]').textContent = body.email;
            form.hidden = true;
            thanks.hidden = false;
            thanks.focus();
            thanks.scrollIntoView({ block: 'center' });
          }
          else if (j.status === 'limit') say('we\'ve had a few requests from this connection today. try again tomorrow,' + writeUs);
          else if (j.error === 'photo' || j.error === 'photos') say('one of the photos didn\'t come through. try a different one,' + writeUs, picker);
          else if (j.error === 'domain') say('we couldn\'t find mail at "' + body.email.slice(body.email.lastIndexOf('@') + 1) + '". check the part after the @.', f.email);
          else if (WORDS[j.error]) say(WORDS[j.error], f[j.error]);
          else say('we couldn\'t send that just now. try again in a moment,' + writeUs);
        }).catch(function () { say('we couldn\'t send that just now. try again in a moment,' + writeUs); });
    });
  }

  /* ---------- email.html: the stop link from our emails lands here ---------- */
  // nothing happens until the button is pressed, because some mail apps open every link in an email to check it
  function initEmailPage() {
    var page = document.querySelector('[data-email-page]');
    if (!page) return;
    var stopCode = new URLSearchParams(location.search).get('stop');
    var title = page.querySelector('[data-email-title]');
    var words = page.querySelector('[data-email-words]');
    var go = page.querySelector('[data-email-go]');
    var status = page.querySelector('[data-email-status]');
    if (!stopCode) {
      title.textContent = 'nothing to do here.';
      words.textContent = 'this page is for the links in our emails.';
      return;
    }
    title.textContent = 'stop these emails?';
    words.textContent = 'we\'ll take this address off every list. you won\'t hear from us about new pins.';
    go.textContent = 'stop emailing me';
    go.hidden = false;
    go.addEventListener('click', function () {
      go.disabled = true;
      status.textContent = 'one moment.';
      fetch('/api/notify/stop', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: stopCode })
      }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (j) {
        status.textContent = '';
        if (j.stopped) {
          title.textContent = 'done.';
          words.textContent = 'this address is off every list. you won\'t hear from us again unless you ask.';
        } else {
          title.textContent = 'that link didn\'t work.';
          words.textContent = 'it may be cut short. write to us at ' + CONTACT_EMAIL + ' and we\'ll take you off.';
        }
        go.hidden = true;
        // the code has done its job: keep it out of the address bar and history
        try { history.replaceState(null, '', location.pathname); } catch (e) {}
      }).catch(function () {
        go.disabled = false;
        status.textContent = 'we could not reach the server. try again in a moment.';
      });
    });
  }

  // the buy button, the price and the stock line for one size, kept in step when the size changes
  function buyArea(p, btnClass) {
    if (p.preorder && !(catalog.open && p.sizes.length)) return preorderArea(p);
    if (p.available === false && !p.preorder) return interestArea(p, btnClass);
    if (catalog.open && p.early && firstLook !== true) return earlyArea(p);
    var area = el('div', 'buy');
    var price = el('p', 'price', '');
    var stock = el('p', 'caption stock-line', '');
    stock.setAttribute('aria-live', 'polite');
    var btn = el('button', btnClass, '');
    btn.type = 'button';
    var current = startSize(p);
    // a board's add-ons (frame, names): only offered while it can be bought. the price shows what's picked
    var choices = current && current.addons && current.addons.length && buyable(catalog.byKey[current.key]) ? current.addons : null;
    // a pack the buyer fills: the button says "customize" and opens the pop-up, which has "add to bag" in it
    var picker = choices && choices.every(function (g) { return g.pick; })
      ? pupPicker(p, choices, function () { return price.textContent; }, function (addons) { return addToBag(current.key, btn, 'customize', addons, '', []); })
      : null;
    var extra = choices && !picker ? addonPicker(p, choices, function () { show(current); }) : null;
    function show(sz) {
      current = sz;
      price.textContent = sz ? money((sz.price_cents + (extra ? extra.cents() : 0)) / 100, catalog.currency).replace(/\.00$/, '') : '';
      stock.textContent = stockText(sz);
      stock.hidden = !stock.textContent;
      btn.textContent = picker ? 'customize' : buttonLabel(sz);
      btn.disabled = !(sz && buyable(catalog.byKey[sz.key]));
    }
    if (picker) {
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-label', 'customize your ' + p.name);
    }
    btn.addEventListener('click', function () {
      if (!current) return;
      if (picker) { picker.open(); return; }
      if (!extra) { addToBag(current.key, btn, 'add to bag'); return; }
      var v = extra.value();
      // the photos go with this board: the next board starts with none
      if (v && addToBag(current.key, btn, 'add to bag', v.addons, v.names, v.photos)) extra.added();
    });
    area.appendChild(price);
    // a board's shipping is in its price (server/catalog.js shippingCharge)
    if (p.kind === 'board') area.appendChild(el('p', 'caption board-ship', 'shipping is included, and it ships to you on its own.'));
    if (p.sizes.length > 1) area.appendChild(sizePicker(p, current, show));
    if (extra) area.appendChild(extra.box);
    area.appendChild(stock);
    area.appendChild(btn);
    var asks = backArea(p);
    if (asks) area.appendChild(asks);
    // a pin's shipping line. the pin card moves it to the bottom, under its story and the giving line
    if (p.kind === 'pin' && shipWords()) area.appendChild(el('p', 'caption buy-fact', shipWords()));
    show(current);
    return area;
  }

  // "$4.99 ground shipping, or free shipping at $33." read from the shipping choices, so it follows them.
  // only while the shop is open
  function shipWords() {
    var o = catalog.shipping.filter(function (x) { return x.free_over_cents; })[0];
    if (!o || !catalog.open) return '';
    return shortMoney(o.cents) + ' ' + o.name + ' shipping, or free shipping at ' + shortMoney(o.free_over_cents) + '.';
  }
  // the same for the stickers page: stickers with no pin in the bag have their own price (sticker_cents)
  function stickerShipWords() {
    var o = catalog.shipping.filter(function (x) { return x.free_over_cents; })[0];
    if (!o || !catalog.open) return '';
    if (typeof o.sticker_cents !== 'number') return shipWords();
    return shortMoney(o.sticker_cents) + " shipping when it's just stickers, or free shipping at " + shortMoney(o.free_over_cents) + '.';
  }

  // a size that's in the shop but not on the shelf right now (not a pre-order, which isn't held back by stock)
  function sizeGone(sz) { return catalog.open && !sz.preorder && !(sz.stock > 0); }

  // "tell me when it's back" under the button, one for each sold-out size: a small link that opens the email box.
  // like asking at the counter to be told when they get more in. only with the site's email set up
  function backArea(p) {
    if (!catalog.email || p.available === false || p.preorder || (p.early && firstLook !== true)) return null;
    var gone = p.sizes.filter(sizeGone);
    if (!gone.length) return null;
    var wrap = el('div', 'back-asks');
    gone.forEach(function (sz) {
      var two = p.sizes.length > 1;
      var what = two ? 'the ' + sz.size + ' size' : 'it';
      var open = el('button', 'link-btn back-ask', two ? 'tell me when the ' + sz.size + ' size is back' : 'tell me when it\'s back');
      open.type = 'button';
      open.setAttribute('aria-expanded', 'false');
      var box = notifyBox(p, '', { key: sz.key, what: what });
      box.hidden = true;
      open.addEventListener('click', function () {
        var on = box.hidden;
        box.hidden = !on;
        open.setAttribute('aria-expanded', on ? 'true' : 'false');
        if (on) { var input = box.querySelector('input'); if (input) input.focus(); }
      });
      wrap.appendChild(open);
      wrap.appendChild(box);
    });
    return wrap;
  }

  // the size picked to start with: the first one that can be bought, so a pin whose standard size is sold out opens on
  // its large size (and doesn't look sold out). nothing can be bought: the first size, as before
  function startSize(p) {
    for (var i = 0; i < p.sizes.length; i++) if (buyable(catalog.byKey[p.sizes[i].key])) return p.sizes[i];
    return p.sizes[0] || null;
  }

  function sizePicker(p, start, onPick) {
    var fs = el('fieldset', 'size-pick');
    fs.appendChild(el('legend', 'sr-only', 'size'));
    p.sizes.forEach(function (sz) {
      var id = 'size-' + p.slug + '-' + sz.size;
      var radio = el('input');
      radio.type = 'radio';
      radio.name = 'size-' + p.slug;
      radio.id = id;
      radio.value = sz.key;
      if (sz === start) radio.checked = true;
      radio.addEventListener('change', function () { if (radio.checked) onPick(sz); });
      // sold out: grayed out and says so before anyone taps it (the one picked to start can't be, see startSize)
      var gone = sizeGone(sz);
      if (gone && sz !== start) radio.disabled = true;
      var lab = el('label', null, sz.size + ', ' + (gone ? 'sold out' : priceOf(sz)));
      lab.htmlFor = id;
      fs.appendChild(radio);
      fs.appendChild(lab);
    });
    return fs;
  }

  // a board's add-ons: a row of choices per group ("frame": no frame, white, black, brown), each with what it adds,
  // and a box for the names when the choice paints them. value() is null (and says why) until the names are in
  var NAMES_MAX = 80;
  function addonPicker(p, groups, onChange) {
    var box = el('div', 'addons');
    var picked = {};
    var namesWrap = el('div', 'field addon-names');
    var namesId = 'names-' + p.slug;
    var namesLabel = el('label', null, 'add names');
    namesLabel.htmlFor = namesId;
    var namesIn = el('input');
    namesIn.id = namesId;
    namesIn.type = 'text';
    namesIn.maxLength = NAMES_MAX;
    namesIn.autocomplete = 'off';
    namesIn.setAttribute('aria-describedby', namesId + '-hint');
    var namesHint = el('p', 'hint', 'like "justin, kitty and luna". we add them just as you type them.');
    namesHint.id = namesId + '-hint';
    var namesMsg = el('p', 'caption addon-msg', 'add the names you\'d like on it, up to ' + NAMES_MAX + ' letters.');
    namesMsg.id = namesId + '-msg';
    namesMsg.hidden = true;
    namesWrap.appendChild(namesLabel);
    namesWrap.appendChild(namesIn);
    namesWrap.appendChild(namesHint);
    namesWrap.appendChild(namesMsg);
    var photo = catalog.emojiPhotos ? emojiPhotoBox(p) : null;
    var photoBox = photo ? photo.box : el('p', 'caption addon-photo', 'after you order, we\'ll email you to ask for a photo of up to three of your crew, people or pets, and draw each one as a little emoji.');
    namesIn.addEventListener('input', function () { namesIn.removeAttribute('aria-invalid'); namesMsg.hidden = true; });

    function chosen(g) { return g.choices.filter(function (c) { return c.id === picked[g.id]; })[0] || null; }
    function all() { return groups.map(chosen).filter(Boolean); }
    function paintNames() {
      var cs = all();
      namesWrap.hidden = !cs.some(function (c) { return c.names; });
      photoBox.hidden = !cs.some(function (c) { return c.photo; });
    }
    groups.forEach(function (g) {
      var fs = el('fieldset', 'size-pick addon-pick');
      fs.appendChild(el('legend', 'addon-legend', g.name));
      [{ id: '', name: g.none }].concat(g.choices).forEach(function (c) {
        var id = 'addon-' + p.slug + '-' + g.id + '-' + (c.id || 'none');
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'addon-' + p.slug + '-' + g.id;
        radio.id = id;
        radio.value = c.id;
        radio.checked = !c.id;
        radio.addEventListener('change', function () {
          if (!radio.checked) return;
          picked[g.id] = c.id;
          paintNames();
          onChange();
          // the board's picture follows the choices (initBoardMock)
          try { document.dispatchEvent(new CustomEvent('jka:addons', { detail: { slug: p.slug, addons: picked } })); } catch (e) {}
        });
        var lab = el('label', null, c.id ? c.name + ', +' + money(c.price_cents / 100, catalog.currency).replace(/\.00$/, '') : c.name);
        lab.htmlFor = id;
        fs.appendChild(radio);
        fs.appendChild(lab);
      });
      box.appendChild(fs);
    });
    box.appendChild(namesWrap);
    box.appendChild(photoBox);
    paintNames();
    return {
      box: box,
      cents: function () { return all().reduce(function (n, c) { return n + c.price_cents; }, 0); },
      value: function () {
        var addons = {};
        all().forEach(function (c) { groups.forEach(function (g) { if (chosen(g) === c) addons[g.id] = c.id; }); });
        var names = namesIn.value.replace(/\s+/g, ' ').trim();
        if (namesWrap.hidden) return { addons: addons, names: '', photos: [] };
        if (!names) {
          namesIn.setAttribute('aria-invalid', 'true');
          namesIn.setAttribute('aria-describedby', namesId + '-hint ' + namesId + '-msg');
          namesMsg.hidden = false;
          namesIn.focus();
          return null;
        }
        // photos only go with a choice that draws from them, and not while one is still on its way up
        var wantsPhotos = !photoBox.hidden && photo;
        if (wantsPhotos && !photo.ready()) return null;
        return { addons: addons, names: names, photos: wantsPhotos ? photo.ids() : [] };
      },
      // the board went in the bag with its photos: the next one starts fresh
      added: function () { if (photo) photo.clear(); }
    };
  }

  // a pack the buyer fills (mix & match stickers): its card has a "customize" button, which opens this pop-up. three
  // spots on top, like the squares of an egg carton, and every pup under them with its drawing beside its name. a tap
  // on a pup fills the next empty spot (the same pup can go in twice), a tap on a filled spot empties it. a native
  // <dialog>: it keeps the keyboard inside, closes on escape, and hands the keyboard back to the button.
  // the picks stay if it's closed half way, until the pack goes in the bag. add(addons): puts it there
  function pupPicker(p, groups, price, add) {
    var chosen = groups.map(function () { return ''; });
    var pups = groups[0].choices;
    var nameOf = {};
    pups.forEach(function (c) { nameOf[c.id] = c.name; });
    var d = null, slots, list, status, go;

    function drawing(slug) {
      var img = el('img');
      img.src = PIN_IMG[slug] || '';
      img.alt = '';
      img.width = 56;
      img.height = 56;
      return img;
    }
    function paint(say) {
      var n = chosen.filter(Boolean).length;
      slots.textContent = '';
      chosen.forEach(function (slug, i) {
        var li = el('li');
        var spot = el(slug ? 'button' : 'div', 'pick-spot' + (slug ? ' is-full' : ''));
        if (slug) {
          spot.type = 'button';
          spot.setAttribute('aria-label', 'take out the ' + nameOf[slug] + ', ' + groups[i].name);
          spot.appendChild(drawing(slug));
          var x = el('span', 'pick-spot-x');
          x.setAttribute('aria-hidden', 'true');
          x.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
          spot.appendChild(x);
          spot.addEventListener('click', function () {
            chosen[i] = '';
            paint(nameOf[slug] + ' taken out.');
            list.querySelector('[data-pup="' + slug + '"]').focus({ preventScroll: true });
          });
        } else {
          spot.appendChild(el('span', null, String(i + 1)));
          spot.setAttribute('aria-hidden', 'true');
        }
        li.appendChild(spot);
        slots.appendChild(li);
      });
      Array.prototype.forEach.call(list.querySelectorAll('.pick-pup'), function (b) {
        var times = chosen.filter(function (c) { return c === b.getAttribute('data-pup'); }).length;
        b.classList.toggle('is-picked', times > 0);
        b.querySelector('.pick-count').textContent = times ? '\u00d7' + times : '';
        b.setAttribute('aria-label', nameOf[b.getAttribute('data-pup')] + (times ? ', ' + times + ' in your pack' : ''));
        // all three picked: the pups rest until a spot is emptied
        b.setAttribute('aria-disabled', n === chosen.length ? 'true' : 'false');
      });
      go.setAttribute('aria-disabled', n === chosen.length ? 'false' : 'true');
      status.textContent = (say ? say + ' ' : '') + (n === chosen.length ? 'that\'s your three! tap one to swap it.' : n + ' of ' + chosen.length + ' picked.');
    }
    function build() {
      d = el('dialog', 'card clean pick-dialog');
      var id = 'pick-' + p.slug;
      d.setAttribute('aria-labelledby', id);
      var head = el('div', 'pick-head');
      var title = el('h2', 'pick-title', 'pick your three pups');
      title.id = id;
      var close = el('button', 'icon-btn');
      close.type = 'button';
      close.setAttribute('aria-label', 'close');
      close.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
      close.addEventListener('click', function () { d.close(); });
      head.appendChild(title);
      head.appendChild(close);
      d.appendChild(head);
      d.appendChild(el('p', 'caption pick-hint', 'any three you like. two of the same is fine too.'));
      slots = el('ul', 'pick-spots');
      slots.setAttribute('aria-label', 'your pack');
      d.appendChild(slots);
      status = el('p', 'caption pick-status');
      status.setAttribute('role', 'status');
      d.appendChild(status);
      list = el('ul', 'pick-pups');
      list.setAttribute('aria-label', 'the pups');
      pups.forEach(function (c) {
        var li = el('li');
        var b = el('button', 'pick-pup');
        b.type = 'button';
        b.setAttribute('data-pup', c.id);
        b.appendChild(drawing(c.id));
        b.appendChild(el('span', 'pick-name', c.name));
        b.appendChild(el('span', 'pick-count'));
        b.addEventListener('click', function () {
          var spot = chosen.indexOf('');
          if (spot < 0) { paint(); return; }
          chosen[spot] = c.id;
          paint(c.name + ' added.');
        });
        li.appendChild(b);
        list.appendChild(li);
      });
      d.appendChild(list);
      var foot = el('div', 'pick-foot');
      foot.appendChild(el('span', 'price', price()));
      go = el('button', 'jka-btn', 'add to bag');
      go.type = 'button';
      go.addEventListener('click', function () {
        if (chosen.indexOf('') >= 0) { paint('pick a pup for each of the three.'); return; }
        var addons = {};
        groups.forEach(function (g, i) { addons[g.id] = chosen[i]; });
        // close first: the bag slides open underneath a pop-up otherwise
        d.close();
        if (add(addons)) chosen = groups.map(function () { return ''; });
      });
      foot.appendChild(go);
      d.appendChild(foot);
      // a tap on the dimmed page around it closes it
      d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    }
    return {
      open: function () {
        if (!d) build();
        // the page can redraw its cards, so the pop-up lives on the page itself only while it's open
        document.body.appendChild(d);
        d.onclose = function () { d.remove(); };
        paint();
        d.showModal();
        list.scrollTop = 0;
      }
    };
  }

  // photos for a board's emojis: up to three, each shrunk to a jpeg on this device first (camera details and all left
  // out, like review photos), then sent to us at once, so "add to bag" only has to carry their numbers.
  // optional: without any, we email the buyer for some after the order
  var EMOJI_PHOTOS_MAX = 3;
  function emojiPhotoBox(p) {
    var box = el('div', 'addon-photos');
    var items = []; // { id, src }
    var working = 0;
    var inputId = 'emoji-photos-' + p.slug;
    box.appendChild(el('p', 'addon-legend', 'photos for the emojis'));
    box.appendChild(el('p', 'hint', 'up to three of your crew, people or pets, with faces easy to see. we\'ll draw each one as a little emoji. no photos handy? skip this, and we\'ll email you for them after you order.'));
    var row = el('div', 'addon-photo-row');
    var input = el('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.id = inputId;
    input.className = 'sr-only';
    var add = el('label', 'jka-btn jka-btn--quiet jka-btn--sm addon-photo-add', 'add photos');
    add.htmlFor = inputId;
    add.tabIndex = 0;
    add.setAttribute('role', 'button');
    add.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    var status = el('p', 'caption addon-msg');
    status.setAttribute('aria-live', 'polite');
    status.hidden = true;
    function say(words, problem) {
      status.textContent = words || '';
      status.hidden = !words;
      status.classList.toggle('addon-msg--ok', !problem);
    }
    function paint() {
      row.textContent = '';
      items.forEach(function (it, i) {
        var fig = el('figure', 'addon-photo');
        var img = el('img');
        img.src = it.src;
        img.alt = 'your photo ' + (i + 1);
        img.width = 72;
        img.height = 72;
        var rm = el('button', 'addon-photo-rm');
        rm.type = 'button';
        rm.setAttribute('aria-label', 'remove photo ' + (i + 1));
        rm.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
        rm.addEventListener('click', function () {
          items.splice(i, 1);
          try { URL.revokeObjectURL(it.src); } catch (e) {}
          paint();
          say('photo removed.');
          add.focus();
        });
        fig.appendChild(img);
        fig.appendChild(rm);
        row.appendChild(fig);
      });
      for (var w = 0; w < working; w++) row.appendChild(el('span', 'addon-photo addon-photo--busy', '…'));
      row.hidden = !items.length && !working;
      var full = items.length + working >= EMOJI_PHOTOS_MAX;
      add.hidden = full;
      input.disabled = full;
    }
    // one photo: shrunk, sent, and shown. resolves to null, or what went wrong ("limit", "closed", "photo")
    function send(file) {
      working++;
      paint();
      var counted = true;
      function done() { if (counted) { counted = false; working--; } }
      return shrinkPhoto(file).then(function (pic) {
        return fetch('/api/emoji-photos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jpeg: pic.jpeg }) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j, blob: pic.blob }; }); });
      }).then(function (res) {
        done();
        if (!res.ok || !res.j.id) throw new Error(res.j.error || 'photo');
        items.push({ id: res.j.id, src: URL.createObjectURL(res.blob) });
        paint();
        return null;
      }).catch(function (e) {
        done();
        paint();
        return e && /^(limit|closed)$/.test(e.message) ? e.message : 'photo';
      });
    }
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || [], 0, Math.max(0, EMOJI_PHOTOS_MAX - items.length - working));
      var extra = (input.files || []).length - files.length;
      input.value = '';
      if (!files.length) return;
      say(files.length > 1 ? 'adding your photos.' : 'adding your photo.');
      Promise.all(files.map(send)).then(function (problems) {
        var bad = problems.filter(Boolean);
        if (bad.indexOf('limit') >= 0) say('that\'s all the photos we can take from here today. you can still add your board to the bag, and we\'ll email you for photos.', true);
        else if (bad.indexOf('closed') >= 0) say('the shop is closed just now, so photos can\'t be added yet.', true);
        else if (bad.length) say((bad.length === problems.length ? 'that photo didn\'t go through' : 'one of those didn\'t go through') + '. try another, or skip it and we\'ll email you for photos.', true);
        else say(extra > 0 ? 'added. that\'s three, the most a board can have.' : (items.length === 1 ? 'photo added.' : 'photos added.'));
      });
    });
    box.appendChild(row);
    box.appendChild(add);
    box.appendChild(input);
    box.appendChild(status);
    paint();
    return {
      box: box,
      ids: function () { return items.map(function (it) { return it.id; }); },
      ready: function () {
        if (!working) return true;
        say('one moment, your photos are still being added.', true);
        return false;
      },
      clear: function () {
        items.forEach(function (it) { try { URL.revokeObjectURL(it.src); } catch (e) {} });
        items = [];
        paint();
        say('your photos went in the bag with your board.');
      }
    };
  }

  // boards with a page of their own, for a closer look
  var BOARD_PAGE = { 'bay-area-pin-board': '/bay-area-pin-board' };

  function boardCard(p) {
    var card = el('article', 'card clean product product--board');
    var art = el(BOARD_PAGE[p.slug] ? 'a' : 'div', 'art');
    if (BOARD_PAGE[p.slug]) {
      art.href = BOARD_PAGE[p.slug];
      art.setAttribute('aria-label', 'see the ' + p.name + ' up close');
    }
    var img = el('img');
    img.src = BOARD_IMG[p.slug] || BOARD_IMG['bay-area-pin-board'];
    if (BOARD_SRCSET[p.slug]) { img.srcset = BOARD_SRCSET[p.slug]; img.sizes = '280px'; }
    img.alt = BOARD_PAGE[p.slug] ? '' : 'the ' + p.name + ' design';
    img.loading = 'lazy';
    art.appendChild(img);
    card.appendChild(art);
    var info = el('div', 'info');
    info.appendChild(el('h3', 'name', p.name));
    var buy = buyArea(p, 'jka-btn jka-btn--quiet jka-btn--sm');
    var desc = el('p', 'body-sm muted', p.description || '');
    buy.insertBefore(desc, buy.querySelector('.addons') || buy.querySelector('.stock-line'));
    info.appendChild(buy);
    card.appendChild(info);
    return card;
  }

  /* ---------- see in 3D ---------- */
  var MODEL_3D = {};
  ['aussie', 'beagle', 'corgi', 'dachshund', 'doodle', 'german-shepherd', 'golden', 'husky', 'pit-bull', 'pomeranian', 'pug', 'rottweiler', 'shiba', 'terrier'].forEach(function (s) {
    // ?v= changes whenever the model files are redone: /assets/3d/ is cached as never-changing (see _headers)
    MODEL_3D[s] = 'assets/3d/' + s + '.glb?v=10';
  });
  var MV_SRC = 'https://cdn.jsdelivr.net/npm/@google/model-viewer@3.5.0/dist/model-viewer.min.js';
  var mvPromise = null;
  function loadViewerLib() {
    if (window.customElements && customElements.get('model-viewer')) return Promise.resolve();
    if (mvPromise) return mvPromise;
    mvPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.type = 'module';
      s.src = MV_SRC;
      s.onload = function () { resolve(); };
      s.onerror = function () { mvPromise = null; reject(new Error('viewer library')); };
      document.head.appendChild(s);
    });
    return mvPromise;
  }

  var v3d = null;
  function buildViewer() {
    var root = el('div', 'v3d');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '3D view');
    root.setAttribute('aria-hidden', 'true');
    var card = el('div', 'v3d-card');
    var head = el('div', 'v3d-head');
    var title = el('h2', 'v3d-title');
    var close = el('button', 'icon-btn');
    close.type = 'button';
    close.setAttribute('aria-label', 'close the 3D view');
    close.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
    head.appendChild(title);
    head.appendChild(close);
    var stage = el('div', 'v3d-stage');
    var status = el('p', 'v3d-status', 'loading the pin.');
    stage.appendChild(status);
    var hint = el('p', 'caption v3d-hint', 'drag to turn it. pinch or scroll to zoom.');
    card.appendChild(head);
    card.appendChild(stage);
    card.appendChild(hint);
    root.appendChild(card);
    document.body.appendChild(root);
    root.addEventListener('click', function (e) { if (e.target === root) close3d(); });
    close.addEventListener('click', close3d);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && root.classList.contains('open')) close3d();
    });
    v3d = { root: root, title: title, stage: stage, status: status, close: close, last: null };
  }

  function close3d() {
    if (!v3d || !v3d.root.classList.contains('open')) return;
    v3d.root.classList.remove('open');
    v3d.root.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    var mv = v3d.stage.querySelector('model-viewer');
    if (mv) mv.remove();
    if (v3d.last && v3d.last.focus) v3d.last.focus();
  }

  function open3d(name, url, trigger) {
    if (!v3d) buildViewer();
    v3d.last = trigger;
    v3d.title.textContent = name;
    v3d.status.textContent = 'loading the pin.';
    v3d.status.hidden = false;
    var old = v3d.stage.querySelector('model-viewer');
    if (old) old.remove();
    v3d.root.classList.add('open');
    v3d.root.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    v3d.close.focus();
    loadViewerLib().then(function () {
      var mv = document.createElement('model-viewer');
      mv.setAttribute('alt', 'a 3D model of the ' + name + ' pin');
      mv.setAttribute('camera-controls', '');
      mv.setAttribute('shadow-intensity', '1');
      mv.setAttribute('exposure', '1.1');
      mv.setAttribute('environment-image', 'neutral');
      mv.setAttribute('interaction-prompt', 'none');
      var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!calm) mv.setAttribute('auto-rotate', '');
      mv.addEventListener('load', function () { v3d.status.hidden = true; });
      mv.addEventListener('error', function () {
        v3d.status.hidden = false;
        v3d.status.textContent = 'we could not load the 3D view just now. try again in a moment.';
      });
      v3d.stage.appendChild(mv);
      mv.setAttribute('src', url);
    }).catch(function () {
      v3d.status.textContent = 'we could not load the 3D view just now. try again in a moment.';
    });
  }

  function pupName(p) { return p.slug === 'golden' ? 'goldie' : p.name; }

  // each pup has its own page, /pup-club/corgi (server/pup-pages.js). while a pup is open the address, the tab title
  // and the heading follow it, so a copied or shared link is to that pup; closing it goes back to the whole pack.
  // the pack's own words wait in data-pack (the worker puts them there on a pup's page). the pup's words are in its
  // card, so the intro line under the heading steps aside while a pup is open instead of saying them twice
  function pupTitle(p) {
    var name = pupName(p), breed = p.breed || p.name;
    var what = breed.indexOf(name) >= 0 ? breed : name + ' ' + breed;
    if (what.indexOf(' ') < 0) what += ' dog';
    return what + ' enamel pin. j+k adventures';
  }
  function packSpot(node) {
    if (node && !node.hasAttribute('data-pack')) node.setAttribute('data-pack', node.textContent);
    return node;
  }
  function pupAddress(p) {
    var heading = packSpot(document.querySelector('[data-pup-heading]'));
    if (!heading) return;
    var words = packSpot(document.querySelector('[data-pup-words]'));
    var title = packSpot(document.querySelector('title'));
    var path = p ? '/pup-club/' + p.slug : '/pup-club';
    if (location.pathname !== path || location.hash) {
      try { history.replaceState(null, '', path); } catch (e) {}
    }
    heading.textContent = p ? 'the ' + pupName(p) + '.' : heading.getAttribute('data-pack');
    // the open pup's card shows its name, so the big heading is only for screen readers (and search engines) then
    heading.classList.toggle('sr-only', !!p);
    // the pack's giving and shipping card steps aside too: the pup has one of its own, under its card
    paintPackFacts();
    if (words) { words.textContent = p ? '' : words.getAttribute('data-pack'); words.hidden = !!p; }
    if (title) document.title = p ? pupTitle(p) : title.getAttribute('data-pack');
    // "don't see your pup in the pack?" is for the whole pack: it steps aside while a pup is open
    var ask = document.querySelector('[data-pin-request]');
    if (ask) ask.hidden = !!p;
  }

  // switching pups, or closing one, is a little scene change rather than a jump cut: the open pup's heading, card,
  // reviews and photos fade and slide out together (PUP_LEAVE_MS), the page glides back up to the top of the board
  // if you'd scrolled down past it, and the next pup's fade in (pup-in in styles.css). like a stage crew swapping the
  // set between acts while the curtain dips. each tap gets a number (pupSwap), so tapping quickly through several
  // pups only ever paints the last one. with "reduce motion" on, everything changes at once and the page jumps
  var PUP_LEAVE_MS = 200;
  var pupSwap = 0;
  function calmMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function narrowBoard() { return !!(window.matchMedia && window.matchMedia('(max-width: 760px)').matches); }
  // everything that belongs to the open pup, to fade out together
  function pupParts() {
    var parts = [document.getElementById('pup-panel'), document.querySelector('[data-pup-heading]'), document.querySelector('[data-media]')];
    return parts.filter(function (n) { return n && !n.hidden; });
  }
  function leavePup(parts, then) {
    var swap = ++pupSwap;
    if (calmMotion() || !parts.length) { then(); return; }
    parts.forEach(function (n) { n.classList.remove('pup-arriving'); n.classList.add('pup-leaving'); });
    setTimeout(function () {
      if (swap !== pupSwap) return;
      // in the same moment as the new pup is painted, so the old one never flashes back between frames
      parts.forEach(function (n) { n.classList.remove('pup-leaving'); });
      then();
    }, PUP_LEAVE_MS);
  }
  function arrive(node) {
    if (!node || calmMotion()) return;
    node.classList.remove('pup-arriving');
    void node.offsetWidth; // start the fade over, even if the last one hadn't finished
    node.classList.add('pup-arriving');
  }
  // side by side: back up to the "pup club" line above the heading, so the heading, the board and the pin's card are
  // all in view (only ever up: from above it, the page stays put). on a phone the card sits above the board: its top
  function scrollToPup() {
    var target = narrowBoard() ? document.getElementById('pup-panel') : document.querySelector('[data-pup-heading]');
    if (!target) return;
    if (!narrowBoard()) target = target.parentNode.querySelector('.eyebrow') || target;
    var y = Math.max(0, target.getBoundingClientRect().top + window.pageYOffset - 16);
    if (!narrowBoard() && window.pageYOffset <= y + 4) return;
    window.scrollTo({ top: y, behavior: calmMotion() ? 'auto' : 'smooth' });
  }

  function closePup() {
    var panel = document.getElementById('pup-panel');
    if (!panel || panel.hidden) return;
    var on = document.querySelector('.pup-pin[aria-current]');
    if (on) { on.removeAttribute('aria-current'); on.focus(); }
    loadMedia(null, true);
    leavePup(pupParts(), function () {
      pupAddress(null);
      panel.hidden = true;
      panel.textContent = '';
      loadMedia(null);
      arrive(document.querySelector('[data-pup-heading]'));
    });
  }

  function showPup(p, btn) {
    var panel = document.getElementById('pup-panel');
    if (!panel) return;
    var open = !panel.hidden;
    // the same pup again: nothing to swap, just bring it back into view
    if (open && btn.getAttribute('aria-current') && panel.getAttribute('data-slug') === p.slug) { scrollToPup(); return; }
    Array.prototype.forEach.call(document.querySelectorAll('.pup-pin'), function (b) { b.removeAttribute('aria-current'); });
    btn.setAttribute('aria-current', 'page');
    if (!open) { ++pupSwap; paintPup(p, panel); scrollToPup(); return; }
    // a pup is open: it steps out while the page heads back up, then the new one steps in
    scrollToPup();
    loadMedia(null, true);
    leavePup(pupParts(), function () {
      paintPup(p, panel);
      arrive(document.querySelector('[data-pup-heading]'));
    });
  }

  function paintPup(p, panel) {
    panel.setAttribute('data-slug', p.slug);
    pupAddress(p);
    pixel('ViewContent', [{ key: p.slug, qty: 1 }]);
    panel.textContent = '';
    var sheet = el('div', 'card clean pup-sheet');
    var close = el('button', 'icon-btn close');
    close.type = 'button';
    close.setAttribute('aria-label', 'close');
    close.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
    close.addEventListener('click', closePup);
    sheet.appendChild(close);
    var modelUrl = MODEL_3D[p.slug];
    var see = el('button', 'pup-3d');
    see.type = 'button';
    see.appendChild(svg(['M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9']));
    see.appendChild(el('span', null, 'See in 3D'));
    if (modelUrl) {
      see.setAttribute('aria-label', 'see the ' + pupName(p) + ' pin in 3D');
      see.addEventListener('click', function () { open3d(pupName(p), modelUrl, see); });
    } else {
      see.disabled = true;
      see.setAttribute('aria-label', 'see in 3D, not available for this pin yet');
      see.title = '3D view coming soon';
    }
    sheet.appendChild(see);
    var art = el('div', 'art');
    art.setAttribute('data-slug', p.slug);
    var img = el('img');
    img.src = PIN_IMG[p.slug] || '';
    img.alt = 'the ' + pupName(p) + ' pin';
    art.appendChild(img);
    sheet.appendChild(art);
    sheet.appendChild(el('h2', 'name', pupName(p)));
    var buy = buyArea(p, 'jka-btn');
    var starLine = el('p', 'pup-star-line');
    starLine.hidden = true;
    var about = el('p', 'about', p.about || '');
    // a few of its photos, filled in with the photos section below (paintThumbs); hidden while it has none
    var thumbs = el('div', 'pup-thumbs');
    thumbs.setAttribute('data-pup-thumbs', '');
    thumbs.hidden = true;
    // name, price, photos, stars, then size, stock and the button (in view without scrolling on a laptop), and the
    // pup's story under it. the december giving line and the shipping line go in a little card of their own below,
    // like a note tucked behind the price tag, so the pin's card stays uncluttered
    sheet.appendChild(buy.querySelector('.price'));
    sheet.appendChild(thumbs);
    sheet.appendChild(starLine);
    var ship = buy.querySelector('.buy-fact');
    sheet.appendChild(buy);
    sheet.appendChild(about);
    var facts = el('section', 'card clean pup-facts');
    facts.setAttribute('aria-label', 'good to know');
    if (givingOn() && p.series === 'pup-club') {
      var giving = el('div', 'giving-pin');
      var logo = el('img', 'giving-pin-logo');
      logo.src = '/assets/img/giving/peninsula-humane-society-spca.webp';
      logo.width = 300;
      logo.height = 105;
      logo.decoding = 'async';
      logo.alt = 'peninsula humane society & spca';
      giving.appendChild(logo);
      giving.appendChild(el('p', null, GIVING_PIN_WORDS));
      facts.appendChild(giving);
    }
    if (ship) facts.appendChild(ship);
    panel.appendChild(sheet);
    if (facts.children.length) panel.appendChild(facts);
    panel.appendChild(reviewBlock(p, starLine));
    panel.hidden = false;
    loadMedia(p);
  }

  /* ---------- reviews: stars and notes on each pup, approved by us first (see server/reviews.js) ---------- */
  // five stars, filled to the nearest half
  function starsEl(value) {
    var wrap = el('span', 'stars');
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', value + ' out of 5 stars');
    wrap.appendChild(el('span', 'stars-empty', '\u2605\u2605\u2605\u2605\u2605'));
    var full = el('span', 'stars-full', '\u2605\u2605\u2605\u2605\u2605');
    full.style.width = (Math.round(value * 2) / 2 / 5 * 100) + '%';
    wrap.appendChild(full);
    return wrap;
  }
  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function monthYear(iso) {
    var m = /^(\d{4})-(\d{2})/.exec(iso || '');
    return m ? MONTHS[Number(m[2]) - 1] + ' ' + m[1] : '';
  }
  // about: say which pin the review is about, in words ("about the corgi pin."), for reviews shown away from it
  function reviewItem(r, showPin, about) {
    var item = el('article', 'review');
    if (about) {
      var other = catalog.items[r.slug];
      item.appendChild(el('p', 'review-about', 'about the ' + (other ? pupName(other) : (PUP_BREED[r.slug] || r.slug)) + ' pin.'));
    }
    var top = el('div', 'review-top');
    if (showPin && PIN_IMG[r.slug]) {
      var img = el('img', 'review-pin');
      img.src = PIN_IMG[r.slug];
      img.alt = 'the ' + (r.slug === 'golden' ? 'goldie' : (PUP_BREED[r.slug] || r.slug)) + ' pin';
      img.width = 48;
      img.height = 48;
      img.loading = 'lazy';
      top.appendChild(img);
    }
    top.appendChild(starsEl(r.rating));
    item.appendChild(top);
    if (r.text) item.appendChild(el('p', 'review-text', r.text));
    if (r.photos && r.photos.length) {
      item.appendChild(photoStrip(r.photos.map(function (ph) { return { src: photoUrl(ph.id), w: ph.w, h: ph.h }; }), r.name));
    }
    item.appendChild(el('p', 'review-by', r.name + (monthYear(r.date) ? ', ' + monthYear(r.date) : '') + '.'));
    return item;
  }

  /* ---------- review photos: up to four on a review, shown once we approve it (see server/photos.js) ---------- */
  var MAX_PHOTOS = 4;
  function photoUrl(id) { return '/api/reviews/photo?id=' + encodeURIComponent(id); }
  function photoAlt(name, i, n) { return 'photo ' + (i + 1) + ' of ' + n + ' from ' + name + '\'s review'; }

  // a row of small square photos; tapping one opens it big
  function photoStrip(pics, name) {
    var row = el('div', 'review-photos');
    pics.forEach(function (pic, i) {
      var b = el('button', 'review-photo');
      b.type = 'button';
      b.setAttribute('aria-label', 'open ' + photoAlt(name, i, pics.length));
      var img = el('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.width = 72;
      img.height = 72;
      img.src = pic.src;
      b.appendChild(img);
      b.addEventListener('click', function () { openPhotos(pics, i, name, b); });
      row.appendChild(b);
    });
    return row;
  }

  // the big view: one photo at a time, with previous and next when there are more. escape or the x closes it
  var pv = null;
  function buildPhotoViewer() {
    var root = el('div', 'v3d photo-view');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'photo');
    root.setAttribute('aria-hidden', 'true');
    var card = el('div', 'v3d-card photo-view-card');
    var head = el('div', 'v3d-head');
    var count = el('p', 'caption', '');
    count.setAttribute('aria-live', 'polite');
    var close = el('button', 'icon-btn');
    close.type = 'button';
    close.setAttribute('aria-label', 'close the photo');
    close.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
    head.appendChild(count);
    head.appendChild(close);
    var stage = el('div', 'photo-view-stage');
    var img = el('img');
    stage.appendChild(img);
    var nav = el('div', 'photo-view-nav');
    var prev = el('button', 'icon-btn');
    prev.type = 'button';
    prev.setAttribute('aria-label', 'previous photo');
    prev.appendChild(svg(['M15 6l-6 6 6 6']));
    var next = el('button', 'icon-btn');
    next.type = 'button';
    next.setAttribute('aria-label', 'next photo');
    next.appendChild(svg(['M9 6l6 6-6 6']));
    nav.appendChild(prev);
    nav.appendChild(next);
    card.appendChild(head);
    card.appendChild(stage);
    card.appendChild(nav);
    root.appendChild(card);
    document.body.appendChild(root);
    pv = { root: root, img: img, count: count, close: close, nav: nav, pics: [], at: 0, name: '', last: null };
    function show(i) {
      pv.at = (i + pv.pics.length) % pv.pics.length;
      var pic = pv.pics[pv.at];
      pv.img.src = pic.src;
      if (pic.w && pic.h) { pv.img.width = pic.w; pv.img.height = pic.h; } else { pv.img.removeAttribute('width'); pv.img.removeAttribute('height'); }
      pv.img.alt = pic.alt || photoAlt(pv.name, pv.at, pv.pics.length);
      // the photos section's pictures say who they're from ("from us." or "from juniper h.'s review.")
      pv.count.textContent = [pv.pics.length > 1 ? 'photo ' + (pv.at + 1) + ' of ' + pv.pics.length + '.' : '', pic.credit || ''].join(' ').trim();
    }
    pv.show = show;
    prev.addEventListener('click', function () { show(pv.at - 1); });
    next.addEventListener('click', function () { show(pv.at + 1); });
    close.addEventListener('click', closePhotos);
    root.addEventListener('click', function (e) { if (e.target === root) closePhotos(); });
    document.addEventListener('keydown', function (e) {
      if (!root.classList.contains('open')) return;
      if (e.key === 'Escape') closePhotos();
      else if (e.key === 'ArrowLeft' && pv.pics.length > 1) show(pv.at - 1);
      else if (e.key === 'ArrowRight' && pv.pics.length > 1) show(pv.at + 1);
    });
  }
  function openPhotos(pics, i, name, trigger) {
    if (!pv) buildPhotoViewer();
    pv.pics = pics;
    pv.name = name;
    pv.last = trigger;
    pv.nav.hidden = pics.length < 2;
    pv.show(i);
    pv.root.classList.add('open');
    pv.root.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    pv.close.focus();
  }
  function closePhotos() {
    if (!pv || !pv.root.classList.contains('open')) return;
    pv.root.classList.remove('open');
    pv.root.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    if (pv.last && pv.last.focus) pv.last.focus();
  }

  /* ---------- photos under the pup board: ours (uploaded on /admin), then the ones from reviews (server/media.js) ---------- */
  // only while a pup is open, and only that pup's photos: with no pup open the section stays hidden.
  // only the newest answer is painted, so tapping pups quickly never leaves the wrong pup's photos showing
  var MEDIA_FIRST = 12;
  var mediaAsk = 0;
  // the card fades and rises into place as it scrolls up into view, and fades back out as it scrolls down out of it,
  // in step with the scroll itself: stop halfway and it stays halfway, like a dimmer rather than a light switch.
  // the rule: anything in the bottom 12% of the window is part way faded (fully gone at the bottom edge), anything
  // above that is solid. the card follows its top edge; each photo follows its own, a little later the further right
  // it sits, so they still arrive one after another. the numbers are worked out once per screen frame
  // (requestAnimationFrame), only while the section is showing. with "reduce motion" on, the photos simply stay put
  var FADE_BAND = 0.12;
  var mediaWatch = null;
  function watchMedia(box) {
    if (mediaWatch) { mediaWatch(); return; }
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    box.classList.add('can-reveal');
    var queued = false;
    function reveal(node) { var v = parseFloat(node.style.getPropertyValue('--reveal')); return isNaN(v) ? 1 : v; }
    function amount(top, vh, band) { return Math.max(0, Math.min(1, (vh - top) / band)); }
    function paint() {
      queued = false;
      if (box.hidden) return;
      var vh = window.innerHeight || document.documentElement.clientHeight;
      var band = Math.max(80, vh * FADE_BAND);
      // measured where each would sit without its slide (the slide itself moves it, and must not feed back in).
      // the slide distances match styles.css: 32px for the card, 16px for a photo
      var boxShift = (1 - reveal(box)) * 32;
      var boxP = amount(box.getBoundingClientRect().top - boxShift, vh, band);
      box.style.setProperty('--reveal', boxP.toFixed(3));
      var grid = box.querySelector('[data-media-grid]');
      var g = grid.getBoundingClientRect();
      Array.prototype.forEach.call(grid.children, function (t) {
        var r = t.getBoundingClientRect();
        var top = r.top - boxShift - (1 - reveal(t)) * 16;
        // up to a third of the band later for the photo at the far right of its row
        var lag = g.width ? ((r.left - g.left) / g.width) * band * 0.35 : 0;
        t.style.setProperty('--reveal', amount(top + lag, vh, band).toFixed(3));
      });
    }
    function queue() { if (!queued) { queued = true; requestAnimationFrame(paint); } }
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    // the cards above can grow without a scroll (reviews arriving, a pup opening), which moves the photos too
    if (window.ResizeObserver) new ResizeObserver(queue).observe(document.body);
    mediaWatch = queue;
    queue();
  }
  function mediaPupName(slug) {
    var p = catalog && catalog.items[slug];
    return slug === 'golden' ? 'goldie' : (p && p.name) || PUP_BREED[slug] || slug.replace(/-/g, ' ');
  }
  // keep: only forget any answer still on its way, and leave the photos showing (they're fading out with their pup)
  function loadMedia(p, keep) {
    var box = document.querySelector('[data-media]');
    if (!box) return;
    var ask = ++mediaAsk;
    if (keep) return;
    if (!p) { box.hidden = true; return; }
    box.hidden = true;
    // always asked fresh (not from the browser's own copy), so a photo just uploaded isn't hidden by an old answer
    fetch('/api/media?slug=' + encodeURIComponent(p.slug), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('media'); return r.json(); })
      .then(function (data) {
        if (ask !== mediaAsk) return;
        // the pup club board shows pup club pins only
        var pics = (data.photos || []).filter(function (ph) { return PIN_IMG[ph.slug]; });
        paintMedia(box, p, pics);
      })
      .catch(function () { if (ask === mediaAsk) box.hidden = true; });
  }
  function paintMedia(box, p, photos) {
    var grid = box.querySelector('[data-media-grid]');
    var title = box.querySelector('[data-media-title]');
    var more = box.querySelector('.media-more');
    if (more) more.remove();
    grid.textContent = '';
    if (!photos.length) { box.hidden = true; return; }
    title.textContent = 'photos of the ' + pupName(p);
    var pics = photos.map(function (ph) {
      var pin = mediaPupName(ph.slug);
      var alt = ph.from === 'shop' ? (ph.alt || 'a photo of the ' + pin + ' pin, from us')
        : 'a photo of the ' + pin + ' pin from ' + ph.name + '\'s review';
      var credit = ph.from === 'shop' ? 'from us.' : 'from ' + ph.name + '\'s review.';
      return { src: ph.src, w: ph.w, h: ph.h, slug: ph.slug, alt: alt, credit: credit, from: ph.from };
    });
    function tile(pic, i) {
      var b = el('button', 'media-tile');
      b.type = 'button';
      b.setAttribute('aria-label', 'open ' + pic.alt);
      var img = el('img', 'media-photo');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      if (pic.w && pic.h) { img.width = pic.w; img.height = pic.h; }
      img.src = pic.src;
      b.appendChild(img);
      b.addEventListener('click', function () { openPhotos(pics, i, '', b); });
      return b;
    }
    pics.slice(0, MEDIA_FIRST).forEach(function (pic, i) { grid.appendChild(tile(pic, i)); });
    if (pics.length > MEDIA_FIRST) {
      var all = el('button', 'link-btn media-more', 'show all ' + pics.length + ' photos.');
      all.type = 'button';
      all.addEventListener('click', function () {
        all.remove();
        pics.slice(MEDIA_FIRST).forEach(function (pic, k) { grid.appendChild(tile(pic, MEDIA_FIRST + k)); });
        var next = grid.children[MEDIA_FIRST];
        if (next) next.focus();
      });
      box.appendChild(all);
    }
    var was = box.hidden;
    box.hidden = false;
    watchMedia(box);
    // the photos fade in after their pup's card (styles.css fades what's inside, so the scroll fade still works)
    if (was) arrive(box);
    paintThumbs(box, pics);
    leadPhoto(p, pics);
  }

  // the card's big picture: our own photo of the real pin when there is one, with the drawing second, a small
  // picture in its corner to swap to. like a shop tag with a polaroid clipped on: the real thing first, the drawing
  // still there. the board keeps its drawings
  function leadPhoto(p, pics) {
    var art = document.querySelector('#pup-panel .pup-sheet .art');
    var photo = pics.filter(function (pic) { return pic.from === 'shop'; })[0];
    if (!art || !photo || art.getAttribute('data-slug') !== p.slug) return;
    var name = pupName(p);
    var views = [{ src: photo.src, alt: photo.alt, cls: 'art-photo', tell: 'show the photo of the ' + name + ' pin' },
      { src: PIN_IMG[p.slug], alt: 'a drawing of the ' + name + ' pin', cls: 'art-drawing', tell: 'show the drawing of the ' + name + ' pin' }];
    var on = 0;
    var big = el('img');
    var swap = el('button', 'art-swap');
    swap.type = 'button';
    var small = el('img');
    small.alt = '';
    swap.appendChild(small);
    function paint() {
      var a = views[on], b = views[1 - on];
      big.src = a.src;
      big.alt = a.alt;
      big.className = a.cls;
      small.src = b.src;
      small.className = b.cls;
      swap.setAttribute('aria-label', b.tell);
    }
    swap.addEventListener('click', function () { on = 1 - on; paint(); swap.focus(); });
    paint();
    art.textContent = '';
    art.classList.add('has-photo');
    art.appendChild(big);
    art.appendChild(swap);
  }

  // the first few of the open pup's photos, small, on its card under the price. tapping one opens it big, in the
  // same viewer as the photos section (so previous and next step through all of them). with more than four, a plus
  // button after them glides the page down to the photos section, like a "see more" sign pointing down the hall
  var THUMBS_FIRST = 4;
  function paintThumbs(box, pics) {
    var row = document.querySelector('#pup-panel [data-pup-thumbs]');
    if (!row) return;
    row.textContent = '';
    pics.slice(0, THUMBS_FIRST).forEach(function (pic, i) {
      var b = el('button', 'pup-thumb');
      b.type = 'button';
      b.setAttribute('aria-label', 'open ' + pic.alt);
      var img = el('img');
      img.alt = '';
      img.decoding = 'async';
      img.width = 56;
      img.height = 56;
      img.src = pic.src;
      b.appendChild(img);
      b.addEventListener('click', function () { openPhotos(pics, i, '', b); });
      row.appendChild(b);
    });
    if (pics.length > THUMBS_FIRST) {
      var more = el('button', 'pup-thumb pup-thumb-more');
      more.type = 'button';
      more.setAttribute('aria-label', 'see all ' + pics.length + ' photos of the ' + mediaPupName(pics[0].slug) + ' below');
      more.title = 'see all ' + pics.length + ' photos';
      more.appendChild(svg(['M12 5v14', 'M5 12h14']));
      more.addEventListener('click', function () {
        var y = Math.max(0, box.getBoundingClientRect().top + window.pageYOffset - 16);
        window.scrollTo({ top: y, behavior: calmMotion() ? 'auto' : 'smooth' });
        // keyboard and screen reader users land on the first photo there, without a second jump
        var first = box.querySelector('[data-media-grid] .media-tile');
        if (first) first.focus({ preventScroll: true });
      });
      row.appendChild(more);
    }
    row.hidden = false;
  }

  // Before a photo leaves the phone: shrink it (long side 1600px) and save it as a JPEG. Drawing it fresh like
  // this leaves behind the hidden notes a camera writes inside the file, like where the photo was taken.
  var PHOTO_SIDE = 1600;
  var PHOTO_GOAL = 600 * 1024;
  function openImage(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return viaImgTag(file); });
    }
    return viaImgTag(file);
  }
  function viaImgTag(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('photo')); };
      img.src = url;
    });
  }
  function canvasJpeg(c, quality) {
    return new Promise(function (resolve, reject) {
      c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('photo')); }, 'image/jpeg', quality);
    });
  }
  // Apple's HEIC photos: an iPhone turns them into JPEGs when a page asks, and Safari can open them, but most
  // other browsers can't. When a photo won't open, peek at its name and first few bytes (a HEIC file says "ftyp"
  // then a brand like "heic" near the start), so we can say why instead of a plain "couldn't open it"
  var HEIC_BRANDS = /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/;
  function looksHeic(file) {
    if (/\.(heic|heif)$/i.test(file.name || '') || /heic|heif/i.test(file.type || '')) return Promise.resolve(true);
    if (!file.slice) return Promise.resolve(false);
    return new Promise(function (resolve) {
      var r = new FileReader();
      r.onload = function () {
        var b = new Uint8Array(r.result || new ArrayBuffer(0));
        var text = String.fromCharCode.apply(null, Array.prototype.slice.call(b, 4, 12));
        resolve(text.slice(0, 4) === 'ftyp' && HEIC_BRANDS.test(text.slice(4)));
      };
      r.onerror = function () { resolve(false); };
      r.readAsArrayBuffer(file.slice(0, 12));
    });
  }
  function openPhoto(file) {
    return openImage(file).catch(function () {
      return looksHeic(file).then(function (heic) {
        var err = new Error('photo');
        if (heic) err.heic = true;
        throw err;
      });
    });
  }
  var HEIC_NOTE = 'that photo is in apple\'s heic format, which this browser can\'t open. try adding it from your iphone, or save it as a jpeg first.';
  function shrinkPhoto(file) {
    return openPhoto(file).then(function (pic) {
      var w = pic.naturalWidth || pic.width, h = pic.naturalHeight || pic.height;
      if (!w || !h) throw new Error('photo');
      var scale = Math.min(1, PHOTO_SIDE / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      var ctx = c.getContext('2d');
      // a see-through png would turn black as a jpeg, so lay it on white paper first
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(pic, 0, 0, c.width, c.height);
      if (pic.close) pic.close();
      return canvasJpeg(c, 0.82).then(function (b) { return b.size > PHOTO_GOAL ? canvasJpeg(c, 0.6) : b; });
    }).then(function (blob) {
      if (blob.size > PHOTO_GOAL * 1.15) throw new Error('photo');
      return new Promise(function (resolve, reject) {
        var r = new FileReader();
        r.onload = function () { resolve({ blob: blob, jpeg: String(r.result).replace(/^data:image\/jpeg;base64,/, '') }); };
        r.onerror = function () { reject(new Error('photo')); };
        r.readAsDataURL(blob);
      });
    });
  }

  // the photo part of a review form: the ones it has, a remove button on each, and "add photos."
  // start: [{ keep: id, src }] for photos the review already has
  // opts: { max, label } when it isn't a review's (the custom order page takes more)
  function photoPicker(id, start, opts) {
    var most = (opts && opts.max) || MAX_PHOTOS;
    var items = (start || []).slice();
    var working = 0;
    var field = el('div', 'field photo-pick');
    var lab = el('p', 'photo-pick-label', (opts && opts.label) || 'photos, if you like. up to ' + most + '.');
    lab.id = id + '-label';
    var grid = el('div', 'photo-pick-grid');
    grid.setAttribute('role', 'list');
    grid.setAttribute('aria-labelledby', lab.id);
    var input = el('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.id = id;
    input.className = 'sr-only';
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    var add = el('button', 'jka-btn jka-btn--quiet jka-btn--sm photo-add', 'add photos.');
    add.type = 'button';
    var note = el('p', 'review-note');
    note.setAttribute('role', 'status');
    field.appendChild(lab);
    field.appendChild(grid);
    field.appendChild(add);
    field.appendChild(input);
    field.appendChild(note);

    function paint() {
      grid.textContent = '';
      items.forEach(function (it, i) {
        var cell = el('div', 'photo-pick-item');
        cell.setAttribute('role', 'listitem');
        var img = el('img');
        img.alt = 'your photo ' + (i + 1);
        img.width = 72;
        img.height = 72;
        if (it.src) img.src = it.src;
        cell.appendChild(img);
        var x = el('button', 'photo-remove');
        x.type = 'button';
        x.setAttribute('aria-label', 'remove your photo ' + (i + 1));
        x.appendChild(svg(['M6 6l12 12', 'M18 6L6 18']));
        x.addEventListener('click', function () {
          var gone = items.splice(i, 1)[0];
          if (gone && gone.blobUrl) URL.revokeObjectURL(gone.blobUrl);
          note.textContent = '';
          paint();
          add.focus();
        });
        cell.appendChild(x);
        grid.appendChild(cell);
      });
      for (var k = 0; k < working; k++) grid.appendChild(el('div', 'photo-pick-item is-working', ''));
      add.hidden = items.length + working >= most;
      grid.hidden = !items.length && !working;
    }
    add.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      var room = most - items.length - working;
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      if (!files.length) return;
      note.textContent = files.length > room ? 'that\'s more than ' + most + ', so we kept the first ' + (room === 1 ? 'one.' : room + '.') : '';
      files.slice(0, room).forEach(function (file) {
        working++;
        shrinkPhoto(file).then(function (pic) {
          var url = URL.createObjectURL(pic.blob);
          items.push({ jpeg: pic.jpeg, src: url, blobUrl: url });
        }).catch(function (err) {
          note.textContent = err && err.heic ? HEIC_NOTE : 'we couldn\'t open one of those photos. try a different one.';
        }).then(function () { working--; paint(); });
      });
      paint();
    });
    paint();
    return {
      field: field,
      busy: function () { return working > 0; },
      focus: function () { add.focus(); },
      refresh: paint,
      value: function () { return items.map(function (it) { return it.keep ? { keep: it.keep } : { jpeg: it.jpeg }; }); }
    };
  }

  // a photo on your own review that we haven't approved yet: only you can see it, so ask with your ticket
  function ownPhoto(token, slug, id) {
    return fetch(photoUrl(id) + '&slug=' + encodeURIComponent(slug), { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { if (!r.ok) throw new Error('photo'); return r.blob(); })
      .then(function (b) { return URL.createObjectURL(b); });
  }
  function photoError(r) {
    if (r.status_code === 413) return 'those photos are too big together. try fewer.';
    if (r.error === 'photo') return 'one of the photos didn\'t come through. try a different one.';
    if (r.error === 'photos off') return 'we can\'t take photos just yet. try again without them.';
    return '';
  }
  var THANKS = 'thank you! your feedback means the world to us.';
  function reviewRequest(method, query, token, body) {
    var headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    return fetch('/api/reviews' + query, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.status_code = r.status; return j; }); });
  }

  function reviewBlock(p, starLine) {
    var block = el('section', 'card clean pup-reviews');
    block.setAttribute('aria-label', 'reviews of the ' + pupName(p) + ' pin');
    block.hidden = true;
    var list = el('div', 'review-list');
    var form = el('div', 'review-form');
    block.appendChild(el('h3', 'pup-reviews-title', 'reviews'));
    block.appendChild(list);
    block.appendChild(form);
    var photosOn = false;

    signInTicket().then(function (token) {
      return reviewRequest('GET', '?slug=' + encodeURIComponent(p.slug), token).then(function (data) {
        // no reviews service (or it is resting): leave the panel as it was
        if (data.status_code !== 200) return;
        photosOn = data.photos === true;
        paintSummary(data);
        paintList(data.reviews || []);
        // a pin that isn't out yet (coming soon, or on pre-order) can't have been worn yet, so no form for it
        var out = p.available !== false && !p.preorder;
        if (out) paintForm(token, data.mine); else form.textContent = '';
        block.hidden = !out && !data.count;
        // no reviews of this pin yet: a few real ones about our other pins, each saying which pin it's about.
        // they aren't this pin's: the stars above still say "no reviews yet." and its product card (for google,
        // server/pup-pages.js) only ever counts its own
        if (!data.count) return borrowReviews();
      });
    }).catch(function () {});

    var BORROW_MAX = 3;
    function borrowReviews() {
      return reviewRequest('GET', '?featured=1').then(function (got) {
        var others = ((got.status_code === 200 && got.reviews) || []).filter(function (r) { return r.slug !== p.slug && r.text; }).slice(0, BORROW_MAX);
        if (!others.length) return;
        var box = el('div', 'review-borrowed');
        box.appendChild(el('h4', 'review-borrowed-title', 'what people say about our other pins'));
        others.forEach(function (r) { box.appendChild(reviewItem(r, true, true)); });
        block.insertBefore(box, form);
        block.hidden = false;
      }).catch(function () {});
    }

    function paintSummary(data) {
      starLine.textContent = '';
      if (!data.count) { starLine.appendChild(el('span', 'muted', 'no reviews yet.')); }
      else {
        starLine.appendChild(starsEl(data.average));
        starLine.appendChild(el('span', 'muted', ' ' + data.average + ', ' + data.count + (data.count === 1 ? ' review.' : ' reviews.')));
      }
      starLine.hidden = false;
    }
    function paintList(items) {
      list.textContent = '';
      items.slice(0, 3).forEach(function (r) { list.appendChild(reviewItem(r, false)); });
      if (items.length > 3) {
        var more = el('button', 'link-btn', 'show all ' + items.length + ' reviews.');
        more.type = 'button';
        more.addEventListener('click', function () {
          more.remove();
          items.slice(3).forEach(function (r) { list.appendChild(reviewItem(r, false)); });
        });
        list.appendChild(more);
      }
    }
    function paintForm(token, mine) {
      form.textContent = '';
      if (!token) { paintGuestForm(); return; }
      var f = el('form');
      f.noValidate = true;
      var fs = el('fieldset', 'star-input');
      fs.appendChild(el('legend', null, mine ? 'your review' : 'leave a review'));
      var picked = mine ? mine.rating : 0;
      var labels = [];
      for (var i = 1; i <= 5; i++) {
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'rating';
        radio.value = String(i);
        radio.id = 'rating-' + p.slug + '-' + i;
        radio.className = 'sr-only';
        if (i === picked) radio.checked = true;
        var lab = el('label', null, '\u2605');
        lab.htmlFor = radio.id;
        lab.appendChild(el('span', 'sr-only', i === 1 ? '1 star' : i + ' stars'));
        fs.appendChild(radio);
        fs.appendChild(lab);
        labels.push(lab);
      }
      function light(n) { labels.forEach(function (l, k) { l.classList.toggle('on', k < n); }); }
      light(picked);
      fs.addEventListener('change', function (e) { picked = Number(e.target.value); light(picked); });
      f.appendChild(fs);
      var field = el('div', 'field');
      var tl = el('label', null, 'a few words, if you like.');
      tl.htmlFor = 'review-text-' + p.slug;
      var ta = el('textarea');
      ta.id = tl.htmlFor;
      ta.rows = 3;
      ta.maxLength = 600;
      ta.value = mine ? mine.text : '';
      field.appendChild(tl);
      field.appendChild(ta);
      f.appendChild(field);
      var had = (mine && mine.photos) || [];
      var picker = null;
      if (photosOn || had.length) {
        var start = had.map(function (ph) { return { keep: ph.id, src: '' }; });
        picker = photoPicker('review-photos-' + p.slug, start);
        f.appendChild(picker.field);
        // your own photos may still be waiting for us, so they come with your ticket
        start.forEach(function (it) {
          ownPhoto(token, p.slug, it.keep).then(function (url) {
            it.src = url;
            it.blobUrl = url;
            picker.refresh();
          }).catch(function () {});
        });
      }
      var note = el('p', 'review-note');
      note.setAttribute('role', 'status');
      if (mine) {
        note.textContent = mine.status === 'approved' ? 'your review is up. you can change it here.'
          : mine.status === 'hidden' ? 'we did not post this review. write to us at ' + CONTACT_EMAIL + ' if you would like to know why.'
          : 'your review is waiting for us to read it.';
      }
      var row = el('div', 'review-actions');
      var send = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', mine ? 'update your review.' : 'share your review.');
      send.type = 'submit';
      row.appendChild(send);
      if (mine) {
        var remove = el('button', 'link-btn', 'remove it.');
        remove.type = 'button';
        remove.addEventListener('click', function () {
          remove.disabled = true;
          reviewRequest('DELETE', '?slug=' + encodeURIComponent(p.slug), token).then(function (r) {
            if (r.status_code !== 200) { remove.disabled = false; note.textContent = 'we could not remove it just now. try again in a moment.'; return; }
            paintForm(token, null);
            form.querySelector('.review-note').textContent = 'your review is gone.';
          }).catch(function () { remove.disabled = false; });
        });
        row.appendChild(remove);
      }
      f.appendChild(row);
      f.appendChild(note);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!picked) { note.textContent = 'pick from one to five stars first.'; return; }
        if (picker && picker.busy()) { note.textContent = 'one moment, your photos are still getting ready.'; return; }
        send.disabled = true;
        send.textContent = 'one moment.';
        var sending = { slug: p.slug, rating: picked, text: ta.value };
        if (picker) sending.photos = picker.value();
        reviewRequest('POST', '', token, sending).then(function (r) {
          send.disabled = false;
          if (r.status_code === 200) {
            var thanks = function () { form.querySelector('.review-note').textContent = THANKS; };
            // ask again so the form shows the photos as we saved them
            reviewRequest('GET', '?slug=' + encodeURIComponent(p.slug), token).then(function (d) {
              paintForm(token, d.mine || { rating: picked, text: ta.value.trim(), status: 'pending' });
              thanks();
            }).catch(function () {
              paintForm(token, { rating: picked, text: ta.value.trim(), status: 'pending' });
              thanks();
            });
            return;
          }
          send.textContent = mine ? 'update your review.' : 'share your review.';
          note.textContent = photoError(r) || (r.error === 'confirm email' ? 'please confirm your email first. the link is in your inbox, or send a new one from your account page.'
            : r.status_code === 401 ? 'please sign in again, then try once more.'
            : 'we could not save your review. try again, or write to us at support@ourjkadventures.com.');
        }).catch(function () {
          send.disabled = false;
          send.textContent = mine ? 'update your review.' : 'share your review.';
          note.textContent = 'we could not save your review. try again, or write to us at support@ourjkadventures.com.';
        });
      });
      form.appendChild(f);
    }

    // the stars, as radio buttons that light up to the one picked. used by both forms
    function starPicker(legend, picked, onPick) {
      var fs = el('fieldset', 'star-input');
      fs.appendChild(el('legend', null, legend));
      var labels = [];
      for (var i = 1; i <= 5; i++) {
        var radio = el('input');
        radio.type = 'radio';
        radio.name = 'rating';
        radio.value = String(i);
        radio.id = 'rating-' + p.slug + '-' + i;
        radio.className = 'sr-only';
        if (i === picked) radio.checked = true;
        var lab = el('label', null, '\u2605');
        lab.htmlFor = radio.id;
        lab.appendChild(el('span', 'sr-only', i === 1 ? '1 star' : i + ' stars'));
        fs.appendChild(radio);
        fs.appendChild(lab);
        labels.push(lab);
      }
      function light(n) { labels.forEach(function (l, k) { l.classList.toggle('on', k < n); }); }
      light(picked);
      fs.addEventListener('change', function (e) { var n = Number(e.target.value); light(n); onPick(n); });
      return fs;
    }
    function textField(id, label, type, hint) {
      var field = el('div', 'field');
      var lab = el('label', null, label);
      lab.htmlFor = id;
      var input = el(type === 'textarea' ? 'textarea' : 'input');
      input.id = id;
      if (type === 'textarea') { input.rows = 3; input.maxLength = 600; } else { input.type = type; input.maxLength = type === 'email' ? 254 : 40; }
      field.appendChild(lab);
      field.appendChild(input);
      if (hint) {
        var h = el('span', 'hint', hint);
        h.id = id + '-hint';
        input.setAttribute('aria-describedby', h.id);
        field.appendChild(h);
      }
      return { field: field, input: input };
    }

    // no account: stars, words, a name and an email, and a tick box to make an account too. the server keeps the
    // email private and the review waits for us like any other (see server/reviews.js)
    function paintGuestForm() {
      var f = el('form', 'guest-review');
      f.noValidate = true;
      var picked = 0;
      f.appendChild(starPicker('leave a review', 0, function (n) { picked = n; }));
      var words = textField('review-text-' + p.slug, 'a few words, if you like.', 'textarea');
      var who = textField('review-name-' + p.slug, 'your name', 'text', 'we show your first name and last initial.');
      who.input.autocomplete = 'name';
      var mail = textField('review-email-' + p.slug, 'your email', 'email', 'never shown. it lets us reach you about your review.');
      mail.input.autocomplete = 'email';
      mail.input.setAttribute('inputmode', 'email');
      f.appendChild(words.field);
      var picker = photosOn ? photoPicker('review-photos-' + p.slug, []) : null;
      if (picker) f.appendChild(picker.field);
      f.appendChild(who.field);
      f.appendChild(mail.field);
      var tick = el('label', 'tick');
      var box = el('input');
      box.type = 'checkbox';
      box.id = 'review-account-' + p.slug;
      tick.appendChild(box);
      tick.appendChild(el('span', null, 'create an account with us too. it keeps your reviews and orders in one place.'));
      f.appendChild(tick);
      var note = el('p', 'review-note');
      note.setAttribute('role', 'status');
      var row = el('div', 'review-actions');
      var send = el('button', 'jka-btn jka-btn--quiet jka-btn--sm', 'share your review.');
      send.type = 'submit';
      row.appendChild(send);
      var signIn = el('a', 'caption', 'have an account? sign in.');
      signIn.href = 'sign-in.html?next=pup-club.html';
      row.appendChild(signIn);
      f.appendChild(row);
      f.appendChild(note);
      var offered = null;
      function wrong(input, words) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        note.textContent = words;
      }
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        [who.input, mail.input].forEach(function (i) { i.removeAttribute('aria-invalid'); });
        var name = who.input.value.trim();
        var email = mail.input.value.trim();
        if (!picked) { note.textContent = 'pick from one to five stars first.'; return; }
        if (!name) { wrong(who.input, 'please add your name.'); return; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { wrong(mail.input, 'that email doesn\'t look quite right.'); return; }
        var fix = email !== offered && suggestEmail(email);
        if (fix) {
          offered = email;
          note.textContent = 'did you mean ' + fix + '? ';
          var use = el('button', 'link-btn', 'yes, use that');
          use.type = 'button';
          use.addEventListener('click', function () { mail.input.value = fix; offered = fix; note.textContent = ''; });
          note.appendChild(use);
          note.appendChild(document.createTextNode(' or press share again to keep it.'));
          return;
        }
        if (picker && picker.busy()) { note.textContent = 'one moment, your photos are still getting ready.'; return; }
        send.disabled = true;
        send.textContent = 'one moment.';
        var sending = { slug: p.slug, rating: picked, text: words.input.value, name: name, email: email };
        if (picker) sending.photos = picker.value();
        reviewRequest('POST', '', null, sending).then(function (r) {
          send.disabled = false;
          send.textContent = 'share your review.';
          if (r.saved) {
            if (box.checked) {
              // the create page fills these in. kept for this tab only, and never in the page address
              try { sessionStorage.setItem('jka_signup', JSON.stringify({ firstName: name.split(' ')[0], email: email, from: 'review' })); } catch (err) {}
              location.href = 'create-account.html';
              return;
            }
            form.textContent = '';
            form.appendChild(el('p', 'review-note', THANKS));
            return;
          }
          if (r.error === 'already') note.textContent = 'we already have a review of this pin from that email. to change it, write to us at ' + CONTACT_EMAIL + '.';
          else if (r.error === 'limit') note.textContent = 'we have had a lot of reviews from this connection today. try again tomorrow.';
          else if (r.error === 'domain') wrong(mail.input, 'we couldn\'t find mail at "' + email.slice(email.lastIndexOf('@') + 1) + '". check the part after the @.');
          else if (r.error === 'email') wrong(mail.input, 'that email doesn\'t look quite right.');
          else if (r.error === 'name') wrong(who.input, 'please add your name.');
          else if (photoError(r)) note.textContent = photoError(r);
          else note.textContent = 'we could not save your review. try again, or write to us at ' + CONTACT_EMAIL + '.';
        }).catch(function () {
          send.disabled = false;
          send.textContent = 'share your review.';
          note.textContent = 'we could not save your review. try again, or write to us at ' + CONTACT_EMAIL + '.';
        });
      });
      form.appendChild(f);
    }
    return block;
  }

  // the home page: approved 4 and 5 star reviews with words. the section stays hidden until there is one.
  function initKindWords() {
    var section = document.getElementById('kind-words');
    var list = section && section.querySelector('[data-kind-words]');
    if (!list) return;
    reviewRequest('GET', '?featured=1').then(function (data) {
      var items = (data.status_code === 200 && data.reviews) || [];
      if (!items.length) return;
      items.forEach(function (r) {
        var card = reviewItem(r, true);
        card.classList.add('card', 'clean');
        list.appendChild(card);
      });
      section.hidden = false;
    }).catch(function () {});
  }

  // phones can't hover, so pressing and holding a pin does what hovering does: a shake and a woof.
  // letting go after a hold does not open the pin; a quick tap still does.
  function addHoldShake(b) {
    var timer = null;
    function stop() { clearTimeout(timer); timer = null; b.classList.remove('is-held'); }
    b.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'touch') return;
      b.removeAttribute('data-held');
      timer = setTimeout(function () { b.setAttribute('data-held', '1'); b.classList.add('is-held'); }, 300);
    });
    b.addEventListener('pointerup', stop);
    b.addEventListener('pointercancel', function () { stop(); b.removeAttribute('data-held'); });
    b.addEventListener('pointerleave', stop);
    b.addEventListener('contextmenu', function (e) { if (timer || b.classList.contains('is-held')) e.preventDefault(); });
  }

  // "$12" rather than "$12.00", for the short labels on the board and the shop's grid
  function shortMoney(cents) { return money(cents / 100, catalog.currency).replace(/\.00$/, ''); }
  // the prices of the sizes that can be had now, lowest first: "$12", "$12 or $15", or "$15" when the standard
  // size is sold out. a pre-order isn't held back by stock
  function pricesNow(p) {
    return p.sizes.filter(function (sz) { return sz.preorder || sz.stock > 0; })
      .map(function (sz) { return sz.price_cents; }).sort(function (a, b) { return a - b; })
      .filter(function (c, i, a) { return a.indexOf(c) === i; }).map(shortMoney).join(' or ');
  }
  // what the board says under a pup's name: its price, its price and "pre-order", "coming soon" or "sold out".
  // nothing while the shop is closed (or its list didn't load), when nothing can be bought anyway
  function pupStatus(p) {
    if (!catalog.open) return [];
    if (p.preorder) return p.sizes.length && pricesNow(p) ? [pricesNow(p), 'pre-order'] : ['coming soon'];
    if (p.available === false) return ['coming soon'];
    return pricesNow(p) ? [pricesNow(p)] : ['sold out'];
  }

  function buildPupBoard(grid, bySlug) {
    grid.textContent = '';
    var shown = 0;
    PUP_ORDER.forEach(function (s) {
      var p = bySlug[s];
      if (!p) return;
      // a real link to the pup's own page, so search engines can follow it (they don't press buttons) and a
      // ctrl-click or long press opens it in a new tab. a plain tap still opens the pup right here on the board
      var b = el('a', 'pup-pin');
      b.href = '/pup-club/' + s;
      b.setAttribute('data-breed', PUP_BREED[s] || p.name);
      b.setAttribute('data-slug', s);
      // under each pup, like the little card under a pin at a craft fair stall: its name and its price, or
      // "pre-order" or "coming soon". the same words make the link's label, for screen readers
      var status = pupStatus(p);
      b.setAttribute('aria-label', [pupName(p) + ' pin'].concat(p.new ? ['new'] : [], status).join(', '));
      var art = el('span', 'pup-pin-art');
      var img = el('img');
      img.src = PIN_IMG[s] || '';
      img.width = 900;
      img.height = 900;
      img.alt = '';
      img.draggable = false;
      art.appendChild(img);
      // marked new on /admin (only while it's in the shop): a small "new" bubble on the pin's corner. said in the
      // link's label above, so it's hidden from screen readers here
      if (p.new) {
        var fresh = el('span', 'pup-new', 'new');
        fresh.setAttribute('aria-hidden', 'true');
        art.appendChild(fresh);
      }
      b.appendChild(art);
      var label = el('span', 'pup-label');
      label.setAttribute('aria-hidden', 'true');
      label.appendChild(el('span', 'pup-label-name', pupName(p)));
      status.forEach(function (w) { label.appendChild(el('span', 'pup-label-note', w)); });
      b.appendChild(label);
      addHoldShake(b);
      b.addEventListener('click', function (e) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button > 0) return;
        e.preventDefault();
        if (b.getAttribute('data-held')) { b.removeAttribute('data-held'); return; }
        showPup(p, b);
      });
      grid.appendChild(b);
      shown++;
    });
    if (!shown) grid.appendChild(el('p', 'notice', 'the pack is out for a walk. check back soon.'));
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !e.defaultPrevented && !(v3d && v3d.root.classList.contains('open')) && !(pv && pv.root.classList.contains('open'))) closePup();
    });
  }

  // a pup's own page, /pup-club/corgi, opens that pup straight away. so does an older link like pup-club.html#corgi,
  // which then moves to the pup's own address
  function openPupFromAddress(grid) {
    var m = /^\/pup-club\/([a-z0-9-]+)$/.exec(location.pathname);
    var slug = m ? m[1] : decodeURIComponent((location.hash || '').slice(1));
    slug = RENAMED_PUPS[slug] || slug;
    var p = slug && catalog.items[slug];
    if (!p || p.kind !== 'pin') return;
    var btn = Array.prototype.find.call(grid.querySelectorAll('.pup-pin'), function (b) { return b.getAttribute('data-slug') === slug; });
    if (btn) showPup(p, btn);
  }

  /* ---------- the shop: featured carousel ---------- */
  // the framed board: a small copy, and the full-size one for sharp screens
  var BOARD_IMG = { 'bay-area-pin-board': 'assets/img/bay-area-board-brown-280.webp' };
  var BOARD_SRCSET = { 'bay-area-pin-board': 'assets/img/bay-area-board-brown-280.webp 280w, assets/img/bay-area-board-brown-1118.webp 1118w' };
  var SERIES_PAGE = { 'pup-club': '/pup-club', 'pup-club-stickers': '/pup-club-stickers', hometown: '/hometown-series', zodiac: '/chinese-zodiac' };
  // where a featured product's picture is, and which page it opens
  function featuredItem(p) {
    var img = p.kind === 'board' ? BOARD_IMG[p.slug] : PIN_IMG[p.slug];
    var href = p.kind === 'board' ? (BOARD_PAGE[p.slug] || '/pin-boards')
      : p.series === 'pup-club' ? '/pup-club/' + encodeURIComponent(p.slug) : (SERIES_PAGE[p.series] || '/shop');
    if (!img) return null;
    var name = p.kind === 'board' ? p.name : pupName(p);
    var price = priceRange(p);
    return { href: href, img: img, srcset: p.kind === 'board' ? BOARD_SRCSET[p.slug] : '', board: p.kind === 'board', name: name, price: price, label: name + (p.kind === 'pin' ? ' pin' : '') + (price ? ', ' + price : '') };
  }
  // the carousel is resting for now (the owner's call, 2026-12-16): its band stays in shop.html and this code stays
  // here, so switching this back to true brings it back just as it was
  var SHOW_FEATURED = false;
  function buildFeatured(band) {
    if (!SHOW_FEATURED) { band.hidden = true; return; }
    var ring = band.querySelector('[data-featured-ring]');
    var items = catalog.featured.map(function (slug) { return catalog.items[slug]; })
      .filter(Boolean).map(featuredItem).filter(Boolean);
    if (!ring || !items.length || !window.Featured) { band.hidden = true; return; }
    band.hidden = false;
    window.Featured.mount(ring, items);
  }

  // "most asked for": products not in the shop yet, by how many said "i'm interested". hidden until someone has
  var WANTED_MAX = 6;
  function buildWanted(box) {
    var list = box.querySelector('[data-wanted-list]');
    var rows = Object.keys(catalog.items).map(function (s) { return catalog.items[s]; })
      .filter(function (p) { return p.available === false && !p.preorder && p.interest > 0; })
      .sort(function (a, b) { return b.interest - a.interest; }).slice(0, WANTED_MAX);
    if (!list || !rows.length) { box.hidden = true; return; }
    list.textContent = '';
    rows.forEach(function (p) {
      var f = featuredItem(p);
      var li = el('li', 'wanted-row');
      var a = el('a', 'wanted-link');
      a.href = f ? f.href : '/shop';
      if (f && f.img) {
        var img = el('img');
        img.src = f.img;
        img.alt = '';
        img.width = 48;
        img.height = 48;
        img.loading = 'lazy';
        a.appendChild(img);
      }
      var words = el('span', 'set-btn-words');
      words.appendChild(el('span', 'set-btn-name', f ? f.name : p.name));
      words.appendChild(el('span', 'set-btn-note', interestedWords(p.interest)));
      a.appendChild(words);
      li.appendChild(a);
      list.appendChild(li);
    });
    box.hidden = false;
  }

  /* ---------- the stickers page: every pack, ready for the bag ---------- */
  // the mix & match pack first, then one pack per pup in the board's order. each card is the same buy area as a pin's
  // (price, stock, button), so stock, sold out and a closed shop all read the same way
  function stickerCard(p) {
    var card = el('article', 'card clean sticker-card');
    var art = el('div', 'sticker-art');
    var img = el('img');
    img.src = PIN_IMG[p.slug] || '';
    img.alt = p.picks ? 'a drawing of three of our pups together' : 'a drawing of the ' + pupName(catalog.items[p.pup] || p) + ' from our pup club';
    img.width = 900;
    img.height = 900;
    img.loading = 'lazy';
    art.appendChild(img);
    card.appendChild(art);
    // "3-pack" stays together on one line (a hyphen that doesn't break)
    card.appendChild(el('h2', 'sticker-name', p.name.replace('3-pack', '3\u2011pack')));
    card.appendChild(el('p', 'caption sticker-what', p.picks ? 'three stickers, any three pups you like.' : p.about || 'three stickers of the ' + pupName(catalog.items[p.pup] || p) + '.'));
    card.appendChild(buyArea(p, 'jka-btn jka-btn--sm'));
    return card;
  }
  function buildStickers(grid) {
    grid.textContent = '';
    var packs = Object.keys(catalog.items).map(function (s) { return catalog.items[s]; }).filter(function (p) { return p.kind === 'sticker'; });
    packs.sort(function (a, b) {
      var ia = a.picks ? -1 : PUP_ORDER.indexOf(a.pup), ib = b.picks ? -1 : PUP_ORDER.indexOf(b.pup);
      return ia - ib;
    });
    packs.forEach(function (p) { grid.appendChild(stickerCard(p)); });
    if (!packs.length) grid.appendChild(el('p', 'notice', 'the stickers are on their way. check back soon.'));
  }

  function loadShop() {
    var pupGrid = document.getElementById('pup-grid');
    var boardSlot = document.getElementById('board-slot');
    var boardBuy = document.getElementById('board-buy');
    var featured = document.querySelector('[data-featured]');
    var wanted = document.querySelector('[data-wanted]');
    var stickerGrid = document.getElementById('sticker-grid');
    if (!pupGrid && !boardSlot && !boardBuy && !featured && !wanted && !stickerGrid) return;
    function draw() {
      if (boardBuy) {
        boardBuy.textContent = '';
        var bb = catalog.items['bay-area-pin-board'];
        if (!bb) { boardBuy.appendChild(el('p', 'notice', 'the board is out for a walk. check back soon.')); }
        else {
          var area = buyArea(bb, 'jka-btn');
          area.insertBefore(el('p', 'body-lg muted', bb.description || ''), area.querySelector('.addons') || area.querySelector('.stock-line'));
          boardBuy.appendChild(area);
        }
      }
      if (pupGrid) { buildPupBoard(pupGrid, catalog.items); openPupFromAddress(pupGrid); }
      if (stickerGrid) buildStickers(stickerGrid);
      if (boardSlot) {
        boardSlot.textContent = '';
        var b = catalog.items['bay-area-pin-board'];
        if (b) boardSlot.appendChild(boardCard(b));
        else boardSlot.appendChild(el('p', 'notice', 'the board is out for a walk too. check back soon.'));
      }
    }
    loadCatalog().then(function () {
      if (featured) buildFeatured(featured);
      if (wanted) buildWanted(wanted);
      draw();
      paintPackFacts();
      if (boardBuy && catalog.items['bay-area-pin-board']) pixel('ViewContent', [{ key: 'bay-area-pin-board', qty: 1 }]);
    }).catch(function () {
      // the shop's live list (/api/catalog) didn't answer. still show the pups and the board from products.json,
      // with nothing for sale (no sizes, no prices, the shop counts as closed), so the page is never just an
      // error: an empty board reads as a dead page to people, and to google (a "soft 404")
      var msg = 'we could not reach the shop just now. try again in a moment, or write to us at ' + CONTACT_EMAIL + '.';
      function sorry() {
        if (pupGrid) { pupGrid.textContent = ''; pupGrid.appendChild(el('p', 'notice', msg)); }
        if (boardSlot) { boardSlot.textContent = ''; boardSlot.appendChild(el('p', 'notice', msg)); }
        if (boardBuy) { boardBuy.textContent = ''; boardBuy.appendChild(el('p', 'notice', msg)); }
        if (stickerGrid) { stickerGrid.textContent = ''; stickerGrid.appendChild(el('p', 'notice', msg)); }
      }
      fetch('/products.json').then(function (r) {
        if (!r.ok) throw new Error('products ' + r.status);
        return r.json();
      }).then(function (j) {
        catalog.open = false;
        catalog.items = {};
        catalog.byKey = {};
        (j.items || []).forEach(function (p) {
          var copy = {};
          Object.keys(p).forEach(function (k) { copy[k] = p[k]; });
          copy.sizes = [];
          catalog.items[p.slug] = copy;
        });
        draw();
        [pupGrid, boardSlot, boardBuy, stickerGrid].forEach(function (box) {
          if (box) box.appendChild(el('p', 'notice', 'we could not reach the shop just now, so nothing can go in the bag. try again in a moment.'));
        });
      }).catch(sorry);
    });
  }

  /* ---------- pin boards: the board on the living room wall ---------- */
  // it wiggles like a pup pin on hover, or on a long press on phones. a quick tap or click opens its page.
  function initRoom() {
    Array.prototype.forEach.call(document.querySelectorAll('.room-board'), function (board) {
      addHoldShake(board);
      board.addEventListener('click', function (e) {
        // letting go after a long press only wiggles; it doesn't leave the page
        if (board.getAttribute('data-held')) { e.preventDefault(); board.removeAttribute('data-held'); }
      });
    });
  }

  /* ---------- a board's own page: tap or click to look closer ---------- */
  // like a magnifying glass: zoomed in, the picture follows your mouse, or your finger as you drag
  // the board's picture on its own page: the map and frame shown are the ones picked beside it. choice ids are the
  // pictures' names: the "make it yours" choice picks the map (names, emojis, or the plain one), the frame its color
  function initBoardMock() {
    var mock = document.querySelector('[data-board-mock]');
    if (!mock) return;
    function show(addons) {
      var map = mock.querySelector('[data-map="' + (addons.custom || '') + '"]') ? addons.custom : 'blank';
      var frame = addons.frame || 'none';
      Array.prototype.forEach.call(mock.querySelectorAll('[data-map]'), function (im) { im.classList.toggle('is-on', im.getAttribute('data-map') === map); });
      Array.prototype.forEach.call(mock.querySelectorAll('[data-frame]'), function (im) {
        if (im !== mock) im.classList.toggle('is-on', im.getAttribute('data-frame') === frame);
      });
      mock.setAttribute('data-frame', frame);
    }
    document.addEventListener('jka:addons', function (e) {
      if (e.detail && e.detail.slug === mock.getAttribute('data-board-mock')) show(e.detail.addons || {});
    });
  }

  function initZoom() {
    var view = document.querySelector('[data-zoom]');
    if (!view) return;
    // the picture that grows: the board's layered mock-up, or a plain picture
    var img = view.querySelector('[data-zoom-target]') || view.querySelector('img');
    var hint = document.querySelector('[data-zoom-hint]');
    var zoomed = false, x = 50, y = 50, drag = null, moved = false;
    function place() { img.style.transformOrigin = x + '% ' + y + '%'; }
    function at(e) {
      var r = view.getBoundingClientRect();
      x = Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100));
      y = Math.max(0, Math.min(100, (e.clientY - r.top) / r.height * 100));
    }
    function set(on) {
      zoomed = on;
      view.classList.toggle('is-zoomed', on);
      view.setAttribute('aria-pressed', on ? 'true' : 'false');
      view.setAttribute('aria-label', on ? 'step back from the bay area pin board' : 'look closer at the bay area pin board');
      // phones and tablets have no mouse to hover with, so they get the words for fingers
      var fingers = window.matchMedia && window.matchMedia('(hover: none)').matches;
      if (hint) hint.textContent = on ? (fingers ? 'drag to look around. tap to step back.' : 'move around to look closer. click to step back.')
        : 'tap or click the board to look closer, and again to step back.';
      if (!on) { x = 50; y = 50; }
      place();
    }
    view.addEventListener('pointerdown', function (e) {
      drag = { touch: e.pointerType !== 'mouse', sx: e.clientX, sy: e.clientY, ox: x, oy: y };
      moved = false;
      if (zoomed && drag.touch) view.setPointerCapture(e.pointerId);
    });
    view.addEventListener('pointermove', function (e) {
      if (!zoomed) return;
      if (e.pointerType === 'mouse') { at(e); place(); return; }
      if (!drag) return;
      // a finger pushes the picture the way it moves, like sliding a photo on a table
      var r = view.getBoundingClientRect();
      var dx = (e.clientX - drag.sx) / r.width * 100, dy = (e.clientY - drag.sy) / r.height * 100;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      x = Math.max(0, Math.min(100, drag.ox - dx * 1.5));
      y = Math.max(0, Math.min(100, drag.oy - dy * 1.5));
      place();
    });
    view.addEventListener('pointerup', function () { setTimeout(function () { drag = null; }, 0); });
    view.addEventListener('pointercancel', function () { drag = null; });
    view.addEventListener('click', function (e) {
      if (moved) { moved = false; return; }
      if (!zoomed && e.detail) at(e);
      set(!zoomed);
    });
    // keyboard: enter or space zooms (the button does that), arrows look around, escape steps back
    view.addEventListener('keydown', function (e) {
      var step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
      if (zoomed && step) {
        e.preventDefault();
        x = Math.max(0, Math.min(100, x + step[0]));
        y = Math.max(0, Math.min(100, y + step[1]));
        place();
      } else if (zoomed && e.key === 'Escape') { set(false); }
    });
  }

  /* ---------- home: the reel ---------- */
  // The video is set on the <video> as data-mp4 / data-webm / data-poster. Until then (or if it can't play)
  // the felt behind it shows. Someone who asks for less motion, or to save data, gets a still frame and a
  // play button instead of autoplay. It loops while any of it is on screen and rests once it's scrolled
  // fully out of view, picking up again when it comes back (unless someone paused it themselves).
  // The two headlines over it take turns while it plays, so the pause button holds the words still too.
  var HEADLINE_MS = 15000;
  function turnHeadlines(reel, video) {
    var lines = Array.prototype.slice.call(reel.querySelectorAll('.reel-line'));
    var now = 0, timer = null;
    if (lines.length < 2) return;
    function next() {
      if (document.hidden) return;
      var going = lines[now];
      now = (now + 1) % lines.length;
      var coming = lines[now];
      // it left over the top last time: put it back underneath, unseen and at once, so it always comes up from below
      coming.style.transition = 'none';
      coming.classList.remove('is-leaving');
      void coming.offsetWidth;
      coming.style.transition = '';
      going.classList.remove('is-on');
      going.classList.add('is-leaving');
      coming.classList.add('is-on');
    }
    // "playing" can come again each time the video loops: keep the one timer
    video.addEventListener('playing', function () { if (!timer && !video.paused) timer = setInterval(next, HEADLINE_MS); });
    video.addEventListener('pause', function () { clearInterval(timer); timer = null; });
  }
  function initReel() {
    var reel = document.querySelector('.reel');
    var video = reel && reel.querySelector('.reel-video');
    if (!video) return;
    var mp4 = video.getAttribute('data-mp4'), webm = video.getAttribute('data-webm'), poster = video.getAttribute('data-poster');
    if (!mp4 && !webm) return;
    // phones held upright get a tall, cropped copy: fewer bytes, and sharper than the wide one stretched to fit
    var phone = window.matchMedia && (video.getAttribute('data-mp4-phone') || video.getAttribute('data-webm-phone')) ?
      window.matchMedia('(max-width: 760px) and (orientation: portrait)') : null;
    var toggle = reel.querySelector('.reel-toggle');
    var calm = (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
      (navigator.connection && navigator.connection.saveData);

    if (poster) { video.poster = poster; reel.classList.add('reel--ready'); }
    function addSources() {
      var small = phone && phone.matches;
      video.textContent = '';
      [[small ? video.getAttribute('data-webm-phone') : webm, 'video/webm'],
       [small ? video.getAttribute('data-mp4-phone') : mp4, 'video/mp4']].forEach(function (f) {
        if (!f[0]) return;
        var src = document.createElement('source');
        src.src = f[0];
        src.type = f[1];
        video.appendChild(src);
      });
    }
    addSources();
    turnHeadlines(reel, video);
    // turning the phone sideways swaps copies, picking up at the same moment
    if (phone) {
      var swap = function () {
        var at = video.currentTime, wasPlaying = !video.paused;
        addSources();
        video.addEventListener('loadedmetadata', function resume() {
          video.removeEventListener('loadedmetadata', resume);
          video.currentTime = at;
        });
        video.load();
        if (wasPlaying) video.play().catch(function () {});
      };
      if (phone.addEventListener) phone.addEventListener('change', swap); else if (phone.addListener) phone.addListener(swap);
    }
    function paint(paused) {
      reel.classList.toggle('reel--paused', paused);
      toggle.setAttribute('aria-label', paused ? 'play the video' : 'pause the video');
    }
    video.addEventListener('playing', function () { reel.classList.add('reel--playing'); paint(false); });
    video.addEventListener('pause', function () { paint(true); });
    // a missing or broken file: quietly keep the pins on felt
    video.addEventListener('error', function () { reel.classList.remove('reel--playing', 'reel--ready'); toggle.hidden = true; }, true);
    // wanted: should it play when it's on screen? off for less motion until someone presses play
    var wanted = !calm;
    toggle.addEventListener('click', function () {
      wanted = video.paused;
      if (wanted) { video.play().catch(function () {}); } else { video.pause(); }
    });
    if (window.IntersectionObserver) {
      new IntersectionObserver(function (entries) {
        if (!entries[entries.length - 1].isIntersecting) { if (!video.paused) video.pause(); }
        else if (wanted && video.paused) video.play().catch(function () {});
      }).observe(reel);
    }
    toggle.hidden = false;
    video.preload = calm ? 'metadata' : 'auto';
    video.load();
    if (calm) { paint(true); return; }
    video.autoplay = true;
    var tryPlay = video.play();
    if (tryPlay && tryPlay.catch) tryPlay.catch(function () { paint(true); });
  }

  // a small shop + bag pill that floats bottom right once the header has scrolled away,
  // or on the home page once you're halfway past the video
  function buildFloatShop() {
    var header = document.querySelector('.site-header');
    // not on the checkout page: the order summary is right there
    if (!header || onCheckout()) return;
    var bar = el('div', 'float-shop');
    var shop = el('a', 'float-shop-link', 'shop');
    shop.href = '/shop';
    var bag = el('button', 'cart-btn');
    bag.type = 'button';
    bag.setAttribute('data-cart', '');
    bag.setAttribute('aria-label', 'open your bag');
    bag.appendChild(svg(['M5 8h14l-1 12H6L5 8z', 'M9 8V6.5a3 3 0 0 1 6 0V8']));
    var count = el('span', 'cart-count', '0');
    count.setAttribute('data-cart-count', '');
    count.hidden = true;
    bag.appendChild(count);
    bar.appendChild(shop);
    bar.appendChild(bag);
    document.body.appendChild(bar);

    var reel = document.querySelector('.reel');
    var queued = false;
    function place() {
      queued = false;
      var edge = reel ? reel.getBoundingClientRect().top + reel.offsetHeight / 2 : header.getBoundingClientRect().bottom;
      bar.classList.toggle('show', edge < 0);
    }
    function queue() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(place);
    }
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    place();
  }

  /* ---------- december giving: 20% of every pup club pin sold goes to the peninsula humane society & spca ---------- */
  // like a sign in the shop window that goes up on the first day and comes down after the last. the dates are in
  // pacific time; change these two to run it again. everything marked data-giving (the home page card, the pup club
  // and stickers pages' card) and the line in the bag follow them
  var GIVING_FROM = '2026-12-01';
  var GIVING_UNTIL = '2026-12-31';
  var GIVING_WORDS = 'all through december, 20% of every pup club pin sold goes to the peninsula humane society & spca.';
  // on a pup club pin's own card, beside its button. never on a board
  var GIVING_PIN_WORDS = '20% of this pin goes to the peninsula humane society & spca.';
  function givingOn() {
    var today;
    try { today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date()); } catch (e) { return false; }
    return today >= GIVING_FROM && today <= GIVING_UNTIL;
  }
  function showGiving() {
    var on = givingOn();
    Array.prototype.forEach.call(document.querySelectorAll('[data-giving]'), function (n) { n.hidden = !on; });
    paintPackFacts();
  }
  // the slim card above the board and the sticker packs: the giving line with the shelter's logo,
  // then the shipping line (the stickers page has its own price). after december the shipping line stays on its own.
  // while a pup is open, or on its own page (/pup-club/corgi, whose heading is tucked away), the whole card steps aside
  function paintPackFacts() {
    var box = document.querySelector('[data-pack-facts]');
    if (!box) return;
    var words = box.getAttribute('data-pack-facts') === 'stickers' ? stickerShipWords() : shipWords();
    var ship = box.querySelector('[data-pack-ship]');
    ship.textContent = words;
    ship.hidden = !words;
    box.hidden = !!document.querySelector('[data-pup-heading].sr-only') || (!words && !givingOn() && !box.querySelector('.pack-note'));
  }

  /* ---------- the fade between the shop's pages (the category tabs) ---------- */
  // the shop's pages ask for it in their own head (<style>@view-transition</style>). leaving one for a page that
  // doesn't (checkout, home), the browser gives up on the fade and complains about it, so: going anywhere but another
  // shop page skips the fade, and its promises are caught, so nothing shows as an error
  var SHOP_PAGES = /^\/(shop|pup-club(\/[a-z0-9-]+)?|pup-club-stickers|pin-boards|bay-area-pin-board)$/;
  function quietFade(vt) {
    if (!vt) return;
    ['ready', 'finished', 'updateCallbackDone'].forEach(function (k) { if (vt[k] && vt[k].catch) vt[k].catch(function () {}); });
  }
  window.addEventListener('pageswap', function (e) {
    quietFade(e.viewTransition);
    var to = e.activation && e.activation.entry && e.activation.entry.url;
    var path = '';
    try { path = to ? new URL(to).pathname : ''; } catch (err) {}
    if (e.viewTransition && !SHOP_PAGES.test(path)) e.viewTransition.skipTransition();
  });
  window.addEventListener('pagereveal', function (e) { quietFade(e.viewTransition); });

  /* ---------- the phone header: logo, "menu" and the bag on one row ---------- */
  // on a wide screen the links sit in a row as before. on a phone (styles.css, .has-menu) they fold away behind a
  // "menu" button, like a shop's opening-hours sign that flips down, so the logo, menu and bag fit on one short row
  // and the page starts higher up. the button and the panel are added here, so without scripts nothing changes
  function initMenu() {
    var header = document.querySelector('.site-header');
    var nav = header && header.querySelector('.nav');
    if (!nav || header.querySelector('.menu-btn')) return;
    var links = Array.prototype.filter.call(nav.children, function (n) { return n.tagName === 'A'; });
    if (!links.length) return;
    var btn = el('button', 'menu-btn');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'site-menu');
    btn.appendChild(svg(['M4 7h16', 'M4 12h16', 'M4 17h16']));
    btn.appendChild(el('span', null, 'menu'));
    var panel = el('nav', 'menu-panel');
    panel.id = 'site-menu';
    panel.setAttribute('aria-label', 'menu');
    panel.hidden = true;
    links.forEach(function (a) {
      var copy = a.cloneNode(true);
      panel.appendChild(copy);
    });
    nav.insertBefore(btn, nav.querySelector('[data-cart]') || null);
    header.appendChild(panel);
    header.classList.add('has-menu');
    function open(on) {
      panel.hidden = !on;
      btn.setAttribute('aria-expanded', on ? 'true' : 'false');
      header.classList.toggle('menu-open', on);
    }
    btn.addEventListener('click', function () {
      var on = panel.hidden;
      open(on);
      // opened: the first link takes the focus, so tab walks down the menu next (escape comes back here)
      if (on) { var first = panel.querySelector('a'); if (first) first.focus(); }
    });
    // tabbing on past the last link puts the menu away
    panel.addEventListener('focusout', function (e) {
      if (e.relatedTarget && !panel.contains(e.relatedTarget) && e.relatedTarget !== btn) open(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); open(false); btn.focus(); }
    });
    document.addEventListener('click', function (e) {
      if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) open(false);
    });
    // turned to a wide screen with it open: put it away
    if (window.matchMedia) {
      var wide = window.matchMedia('(min-width: 641px)');
      var shut = function () { if (wide.matches) open(false); };
      if (wide.addEventListener) wide.addEventListener('change', shut); else if (wide.addListener) wide.addListener(shut);
    }
  }

  /* ---------- start ---------- */
  function init() {
    buildFloatShop();
    initMenu();
    countEls = Array.prototype.slice.call(document.querySelectorAll('[data-cart-count]'));
    // square sends people back to thank-you.html after paying: empty the bag
    if (/thank-you(\.html)?$/.test(location.pathname)) { save('jka_cart', null); save('jka_pay_attempt', null); }
    // back from square with a pre-order in the order (?preorder=2026-12-15): say when it ships
    var pre = /[?&]preorder=(\d{4}-\d{2}-\d{2})(&|$)/.exec(location.search);
    var preNote = document.querySelector('[data-preorder-thanks]');
    if (pre && preNote) {
      preNote.textContent = 'your order has a pre-order in it, so it all ships together around ' + prettyDate(pre[1]) + ', once the pins arrive.';
      preNote.hidden = false;
    }
    // a promo code said we hand this one over ourselves (?pickup=1): nothing is in the mail
    if (preNote && /[?&]pickup=1(&|$)/.test(location.search)) {
      preNote.textContent = (pre ? 'your order has a pre-order in it, so it will all be ready around ' + prettyDate(pre[1]) + '. ' : '') +
        'we\'ll write to you to sort out when you can pick it up, or when we can drop it off.';
      preNote.hidden = false;
    }
    loadCart();
    buildDrawer();
    Array.prototype.forEach.call(document.querySelectorAll('[data-cart]'), function (b) {
      b.addEventListener('click', openBag);
    });
    paintCount();
    paintAccountLink();
    initReel();
    showGiving();
    initKindWords();
    loadShop();
    initEmailPage();
    initPinRequest();
    initCustomOrder();
    initRoom();
    initBoardMock();
    initZoom();
    // the cookie note and the meta pixel: its own file, so a page works the same with or without it
    try { import('/assets/pixel.js').catch(function () {}); } catch (e) {}
  }
  // /admin shrinks the owner's product photos the same way as review photos (site/assets/admin.js)
  // the checkout page (site/assets/checkout.js) shares the bag, the catalog and the words for them
  window.JKA = {
    shrinkPhoto: shrinkPhoto,
    catalog: catalog, loadCatalog: loadCatalog, cart: function () { return cart; }, buyable: buyable,
    lineName: lineName, lineKey: lineKey, lineChoice: lineChoice, lineCents: lineCents, lineExtras: lineExtras,
    lineBuyable: lineBuyable, itemPic: function (slug) { loadBagPhotos(); return bagPic(slug); },
    money: money, el: el, svg: svg, save: save, read: read, suggestEmail: suggestEmail, signInTicket: signInTicket,
    shipChoice: shipChoice, shipCents: shipCents, shipName: shipName, shipPhrase: shipPhrase, shipStamped: shipStamped, stampedWords: STAMPED_WORDS, bagKinds: bagKinds, boardShipWords: boardShipWords, hasPreorder: hasPreorder, preorderTogether: preorderTogether,
    prettyDate: prettyDate, openBag: openBag, pixel: pixel, contactEmail: CONTACT_EMAIL
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
