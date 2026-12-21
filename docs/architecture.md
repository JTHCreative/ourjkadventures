# Architecture

## In one picture
The site is a shop window. Square is the register. A small Cloudflare program is the clerk who walks
between them and holds the register key, so the window never does. Firebase is the coat check: it
holds customers' passwords and hands out tickets, and the clerk checks tickets before opening a
customer's folder in Firestore (the filing cabinet).

```
browser ──► Cloudflare Worker ──► static files in site/ (HTML, CSS, JS, images, GLBs)
   │           │
   │           ├─► /api/catalog  ──► products.json + Square links (Firestore) + Square prices and stock
   │           ├─► /api/checkout ──► Square Checkout API ──► Square-hosted payment page
   │           │                                                  │
   │           │                    thank-you.html ◄── redirect after paying
   │           ├─► /api/account  ──► checks the Firebase ticket ──► Firestore (service account)
   │           └─► /api/admin    ──► checks the ticket + ADMIN_EMAILS ──► shop switch, Square links, reviews
   │
   └─► Firebase Authentication (sign in, sign up, reset, verify email) ──► ticket (ID token)
```

## Now
- **Hosting:** a Cloudflare Worker with static assets, free plan, configured in `wrangler.jsonc` and
  built from `main` on every push. `site/_worker.js` is the worker; `site/.assetsignore` keeps it from
  being published as a file. Code it imports from `server/` is bundled in by wrangler. Runtime settings
  live in the Worker's **Variables and Secrets**; `keep_vars` stops deploys wiping them.
  (The docs used to say Cloudflare Pages and `functions/`; that is not what runs.)
- **Pages:** 17 hand-written HTML files in `site/`. Each repeats the same `<head>`, header, nav and footer. Change one, change all.
- **`site/assets/app.js`** (vanilla JS, one IIFE):
  - loads `/api/catalog`, builds the pup board and the board card. A pin with two linked sizes gets a
    standard / large choice; each size shows its price and, while the shop is open, "N in stock."
  - the bag lives in `localStorage` (`jka_cart`, `{key: qty}`), where a key is `aussie` (standard) or
    `aussie:large`. Max 20 per line, and never more than is on the shelf
  - "check out" POSTs `{items:[{key, qty}]}` to `/api/checkout` and redirects to the returned Square URL.
    A 409 (not enough on the shelf) trims the bag to the counts the server sends back
  - `thank-you.html` clears the bag on load
  - "See in 3D" lazy-loads `@google/model-viewer@3.5.0` from jsDelivr on first click
- **`site/_worker.js`** (Pages advanced mode, so `functions/` is ignored while this file exists):
  - refuses everything while the shop is closed (403); rejects unknown keys and bad quantities (400)
  - checks the shelf fresh (`BatchRetrieveInventoryCounts`, not the one-minute catalog) and refuses more
    than is there (409, with the real counts). Square's "sold out" tick counts as none
  - creates a Square payment link: `POST /v2/online-checkout/payment-links` with line items that point at
    the Square variation (`catalog_object_id` + quantity, no name or price, so Square charges its own
    price and lowers its own stock), sales tax from each item's own tax in Square (`pricing_options.auto_apply_taxes`, the booth's tax), a shipping line for the
    shipping choice (an untaxed `order.service_charges` entry, since Square refuses `shipping_fee` while its
    address form is off) the customer picked in the bag (the browser sends only its id, `ground`, `priority` or
    `express`; the price comes from `shipping` in `products.json`; none sent means the first; ground is free, with no shipping line and a
    `payment_note` instead, when the pins come to $33 or more and there's no board in the order),
    the address on the order as a shipment with `ask_for_shipping_address` off, `redirect_url` = `/thank-you.html`,
    and Apple Pay on (`accepted_payment_methods.apple_pay`)
  - uses `connect.squareupsandbox.com` when `SQUARE_ENV=sandbox`
  - Square API version is pinned in `SQUARE_VERSION` in `server/square.js`
- **Header:** every page uses the same slim header (logo left, links right; stacked and centered on phones). Inner pages use the full-color logo `logo.svg`.
- **Home page:** the same header, made see-through (`.site-header--over`, light logo `logo-white.svg`), sits on top of a full-width video "reel" with the headline on top (`.reel` in `index.html`), then a
  two-column story section, the three sets and the pin board. The video is set with `data-mp4`,
  `data-webm` and `data-poster` on the `<video>`; `initReel()` in `app.js` adds the sources, autoplays
  muted and looped, and shows a pause button. Reduced motion or save-data means no autoplay. Until a
  video is set, or if it fails, pins on felt show instead. Files go in `site/assets/video/`
  (Cloudflare's limit is 25 MiB per file). Today's reel is hero loop v4 (44 seconds, 1080p):
  `reel-v4.webm` (VP9, ~4.7 MB) and `reel-v4.mp4` (H.264, ~5.5 MB), both 1280 wide with no sound,
  plus `reel-v4-poster.jpg` (the first frame). Upright phones (`max-width: 760px` and portrait) get
  `reel-v4-phone.webm` (~2.7 MB) and `reel-v4-phone.mp4` (~3.3 MB) instead, set with
  `data-webm-phone` / `data-mp4-phone`. These are the tall middle strip the phone would show anyway,
  so they are smaller and sharper there. Turning the phone swaps copies at the same moment.
  Made with ffmpeg, `-an` (no sound) on all of them:
  - wide: `-vf scale=1280:-2`; phone: `-vf crop=608:1080,scale=540:960`
  - webm: two-pass `-c:v libvpx-vp9`, `-b:v 850k` wide, `-b:v 500k` phone
  - mp4: two-pass `-c:v libx264 -preset slower -profile:v high -pix_fmt yuv420p -movflags +faststart`,
    `-b:v 1000k -maxrate 2000k -bufsize 2000k` wide, `-b:v 600k -maxrate 1200k -bufsize 1200k` phone
  `_headers` lets browsers keep `/assets/video/*` for a week, so a new video needs new file names
  (for example `reel-v5.*`) or returning visitors may see the old one for up to a week. Keep
  full-size originals out of the repo (they stay in Drive or git history).
- **Shop switch** (`server/shop.js`): Firestore `settings/shop` `{ open, updatedAt, updatedBy }`, flipped
  on `/admin`. Read through the REST API with the service account and remembered for 60 seconds per
  worker copy (10 seconds after a failed read). A missing document, anything but `open: true`, or an
  unreachable Firestore means closed: every button reads "coming soon", no stock counts are shown, and
  `/api/checkout` refuses all orders.
- **Products, prices and stock** (`server/catalog.js`, `server/square.js`): `products.json` lists what the
  site shows (slug, name, kind, description, `sizes`: `["standard", "large"]` for the aussie and pomeranian,
  `["standard"]` for every other pin and the board), `series` for pins (`pup-club`, `hometown`, `zodiac`; `/admin` groups the Square links by it)
  plus shipping. Firestore `settings/square_production` (or `settings/square_sandbox`) maps each
  key (`aussie`, `aussie:large`) to a Square item variation ID, chosen on `/admin`. `GET /api/catalog`
  joins them with Square (`BatchRetrieveCatalogObjects`, `BatchRetrieveInventoryCounts` at
  `SQUARE_LOCATION_ID`), keeps the result 60 seconds, and returns per size `{ key, price_cents, stock }`
  with no Square IDs. Unlinked sizes, items deleted or archived in Square, items not at our location and
  items without a fixed price are left out, so the product shows as sold out. If Square or Firestore is
  unreachable, everything shows as sold out and the catalog retries after 10 seconds.
- **Owner's page** (`site/admin.html` + `site/assets/admin.js`, served at `/admin`; `server/admin.js`):
  every `/api/admin/*` call verifies the Firebase ticket (RS256, Google's securetoken keys cached by
  their `max-age`, `aud`/`iss` for `jk-adventures-website`, not expired) and then requires
  `email_verified === true` and an email in `ADMIN_EMAILS`. 401 without a valid ticket, 403 for anyone
  else. Endpoints: `GET /api/admin`, `GET|POST /api/admin/shop`, `GET|POST /api/admin/products` (links;
  each Square item may back only one website key), `GET|POST /api/admin/reviews` (`approved` or
  `hidden`). Not linked from any nav; `POST /api/account` returns `admin: true` so the account page can
  show a "shop settings" card. The page loads Firebase through `account.js`, like the other account
  pages. `noindex`, `no-store`.
- **Accounts** (phase 3):
  - `site/assets/account.js` (ES module) loads Firebase Auth 12.19.0 from gstatic.com and runs
    `sign-in.html`, `create-account.html`, `reset-password.html`, `account.html`, `account-details.html`
    and `orders.html` (picked by `<body data-account-page>`). Email/password and Google (popup).
    Email changes use Firebase's `verifyBeforeUpdateEmail`: the switch happens only when the link sent
    to the new address is clicked. Google sign-ins can't change email here.
  - Other pages don't load Firebase. The header reads a `jka_user` hint in localStorage (first name,
    or absent when signed out). At checkout, `app.js` imports `account.js` only if that hint exists,
    and sends the ticket as `Authorization: Bearer`.
  - Code cards (`server/codes.js`, `register.html`): a card with an 8-character code goes out with every pin.
    `/api/codes/register` adds the pin to the signed-in person's collection and one to their Collector's Path,
    once per card. The owner makes and downloads batches on `/admin`. See `collectors-path-spec.md`.
  - `server/firebase.js` checks tickets against Google's published keys and calls Firestore and the
    Auth admin API with the service account. Built-in crypto only, no npm libraries.
  - `server/account.js`: `POST /api/account` creates `users/{uid}` on first visit and returns the
    person's own details (and copies a changed email in); `PATCH` changes `firstName`, `lastName`,
    `phone` only; `DELETE` removes the order notes, the document and the login (needs a sign-in in the
    last 5 minutes). `GET /api/account/orders` lists order history.
  - Order history (`server/orders.js`): when a signed-in buyer starts checkout, the worker writes a
    note `users/{uid}/orders/{squareOrderId}`. The orders page asks Square for those orders
    (`BatchRetrieveOrders`) and shows only ones with this uid in `metadata` and a payment (tenders).
    Orders placed signed out, at the booth, or before accounts existed don't appear.
  - `firestore.rules` blocks all browser access.
- **Reviews** (`server/reviews.js`, `/api/reviews`): signed-in people with a confirmed email rate a pin
  1 to 5 stars with an optional note (600 characters). One review per person per pin, stored as
  `reviews/{slug}_{uid}` with `status` `pending`, `approved` or `hidden`. New and edited reviews are
  `pending` until the owner approves or hides them on `/admin` (`setup/reviews.md`). The public
  reads approved reviews only through the worker, which keeps them in memory for 10 minutes so busy
  pages don't run up Firestore reads; responses also tell browsers they may reuse them for 5 minutes.
  `GET ?slug=` gives one pin's approved reviews and average (all ratings count), plus the reader's own
  review when a ticket is sent. `GET ?featured=1` gives up to 6 approved 4 and 5 star reviews with
  words for the home page's "kind words." section, which stays hidden while there are none. Names
  shown are first name and last initial; the uid never leaves the server. Account deletion removes
  that person's reviews. The sign-in page honors `?next=<page>.html` (own pages only) so "sign in to
  leave a review" returns to the pup club.
  - **Guest reviews:** `POST /api/reviews` without a ticket takes `{ slug, rating, text, name, email }` and stores
    `reviews/{slug}_g{who}` (`who` = HMAC of the email, `guest: true`, the email kept server-side). One per email per
    pin ("already" otherwise; a guest can't edit, they write to us), at most 5 a day per connection
    (`review_ips/{h}`), email format plus the DNS check from `notify.js`. Shown as "first l." like accounts. The
    "create an account with us too" tick box saves `{ firstName, email }` in sessionStorage and opens
    `create-account.html`, which fills them in. `POST /api/account` (every sign-in and account page visit) runs
    `claimGuestReviews`: with a confirmed email, guest reviews under that address become `reviews/{slug}_{uid}`
    (an existing account review of the same pin wins). The account page reloads the user and refreshes the ticket
    once the email is confirmed, so this happens on the first visit after the confirm link.
  - Checkout adds `metadata.uid` to the Square order and pre-fills the buyer's email.
- **"i'm interested"** (`server/interest.js`, `/api/interest`): each product has an available switch on `/admin`
  (`settings/available_<square mode>`, missing means available). A product switched off is off sale whatever
  Square says: `/api/catalog` gives it no sizes and leaves it out of `byKey`, so checkout refuses it, and it
  carries `available: false` and `interest: <tally>`. Its buy area becomes "not in the shop yet." with the
  count ("N are interested.") and an "i'm interested!" button, open or closed. Once tapped, a line under the
  button says "thank you! be notified when it's available:" with the email box (just "thank you!" when email
  isn't set up). `POST /api/interest { slug }` counts one vote per
  browser ticket (`jka_voter`, an HttpOnly cookie on `/api/interest`) and at most 10 per pin per day per IP
  address. Ticket and IP are stored only as HMACs (the IP mixed with the day), keyed from the Firebase
  service account. The vote record, the tally (`interest_<mode>/{slug}`) and the per-IP count go in one
  Firestore `:commit` with a "must not exist yet" check on the vote, so a double tap can't count twice.
  The button is an on/off toggle (`aria-pressed`): tapping it again sends `DELETE /api/interest { slug }`,
  which removes that ticket's vote and takes one off the tally and off the door count it was added to
  (the vote remembers which, as `ipDoc`), in one commit with a "must exist" check, so the tally can't go
  below zero and tapping on and off doesn't use up the daily limit.
  The shop page's "most asked for" card lists the top six not-available products with votes, and hides
  when there are none. `/admin` shows every tally, including for products that have since arrived.
- **"email me when it's here"** (`server/notify.js`, `server/email.js`, `/api/notify`): sends through Resend
  (`RESEND_API_KEY`; `/api/catalog` says `email: true` only when it's set, and the shop hides the form
  otherwise). The email box under a tapped "i'm interested!" posts `{ slug, email }`. The browser first
  offers "did you mean ...@gmail.com?" when the domain is one letter off a common one. The server checks
  the format and asks Cloudflare's public DNS (`cloudflare-dns.com/dns-query`, JSON) whether the domain has MX
  records (or an A record; a null MX `0 .` or NXDOMAIN fails, a failed lookup lets it through), then stores
  `notify_<mode>/{slug}_{who}` (`who` = HMAC of the address). Nothing is sent at sign-up; there is no confirm
  email. Limits: 5 sign-ups a day per connection, sign-ups only for products that are not available.
  On `/admin`, "email when it's here" lists who is waiting; "send" (only when the product is available and
  the shop is open) batch-sends "it's here" to everyone waiting, up to 100 a press and today's
  allowance, with an `Idempotency-Key`, then deletes those entries. The "it's here!" email is designed html (table layout, inline styles, the site's colors written out): the logo,
  "it's here!", the product's picture, a "go see the <name>" button, a thank you, and the stop link in small
  print, plus a plain-text version. Pictures are PNG copies in `site/assets/img/email/` (Gmail and others don't
  show SVG or WebP), linked by address rather than attached; a product without one is sent without its picture.
  `/admin` previews the real email in a sandboxed iframe. Every "it's here" email has a stop link
  (`email.html?stop=<who>.<hmac>`, no stored token needed) and `List-Unsubscribe` headers for mail apps'
  one-click button (`POST /api/notify/stop?code=`). Stop removes the address from every list. The site
  counts its own sends per day in `email_days/{YYYY-MM-DD}` and stops at `EMAIL_DAILY_LIMIT` (default 100,
  Resend's free plan). Owner setup: `setup/email.md`.
- **Pin boards:** `pin-boards.html` opens with a gallery wall in a living room (`.room` in the page;
  `room-living.webp` and `room-living-900.webp`). `.room-wall` holds six `.room-slot` spots, three across and two
  rows over the sofa, placed in percentages so they line up at any width; phones see the middle of the room,
  closer. The Bay Area board (`bay-area-board-brown-280.webp`, 280 wide, in its brown frame; `-1118` for sharp screens) hangs in the first spot; the other five are
  empty. To hang a new board, put its `<a class="room-board">` in the next empty spot. Each board's `data-name` shows in a
  bubble under it on hover, focus or a long press, like the pups' "woof!" (below, not above, so it isn't cut
  off at the top of the photo). The page has no separate buy card: buying happens on the board's own page. Hover, focus or a long
  press wiggles it like a pup pin (`initRoom()` reuses `addHoldShake` and `pup-wiggle`); a tap or click opens
  `bay-area-pin-board.html`. That page shows the board as chosen (the map, plain, with names or names and emojis, under the frame picked: `site/assets/img/board/`, `initBoardMock()`) with a magnifier
  (`initZoom()`: click or tap to zoom 2.4× where you pointed; the mouse or a dragging finger moves around;
  arrow keys and Escape work too) next to the description, price, stock and add-to-bag (`#board-buy`).
  Made from the owner's PNGs with Pillow, WebP quality 78 to 88; the originals live in git history.
- **Fonts:** Google Fonts (EB Garamond).

### Known gaps
- Shipping is three fixed choices (ground $4.99, priority $13, express $36), not live carrier rates. See
  `docs/decisions.md`.
- No Square webhook yet, so order history reads Square on demand.
- The contact email can wrap mid-word at narrow widths.

## Target
- **Astro**, static output, deployed by Cloudflare Pages from GitHub on every push. One shared layout
  for head/header/footer. Small interactive pieces (bag, pup board, account page) as islands. React
  only where it clearly helps.
- **Pages Functions in `functions/`** instead of `_worker.js` once deploys come from Git (Git builds
  compile `functions/`; drag-and-drop uploads don't).
  - `functions/api/checkout.ts`
  - `functions/api/catalog.ts` (phase 2)
  - `functions/api/square-webhook.ts` (phase 2)
  - `functions/api/account/*.ts` (phases 3 and 4)
- **Square as the source of truth for prices and stock** (phase 2, built except the webhook). Square
  items are linked to site keys on `/admin` rather than by SKU, so the owner keeps the Square names and
  SKUs already in Square. Site-only content (story text, breed, image, 3D model) stays in the repo, keyed
  by slug. A Square webhook will tell us when an order is paid.
- **Firebase Authentication** (email/password and Google) plus **Firestore** for accounts and the
  Collector's Path (phases 3 and 4). See `collectors-path-spec.md`.

## Secrets and settings (Cloudflare → Workers & Pages → ourjkadventures → Settings → Variables and Secrets)
| Name | Kind | Phase |
|---|---|---|
| `SQUARE_ACCESS_TOKEN` | secret; needs `ITEMS_READ` and `INVENTORY_READ` from phase 2 | 0 |
| `SQUARE_LOCATION_ID` | plain | 0 |
| `SQUARE_ENV` | plain, `sandbox` or `production` | 0 |
| `SUPPORT_EMAIL` | plain, optional | 0 |
| `SQUARE_WEBHOOK_SIGNATURE_KEY` | secret | 2 |
| `SQUARE_WEBHOOK_URL` | plain, the exact URL registered in Square (used in signature check) | 2 |
| `FIREBASE_PROJECT_ID` | plain, `jk-adventures-website` | 3 |
| `FIREBASE_SERVICE_ACCOUNT` | secret, JSON of the service account key | 3 |
| `ADMIN_EMAILS` | plain, comma separated; who may use `/admin` (`ourjkadventures@gmail.com`) | 3 |

Browser-side Firebase config (apiKey, authDomain, projectId, appId) is **not** secret and can live in code.
