# Decisions

Newest at the bottom. Each entry: what we chose, what we didn't, and why.

## 2026-10 Left Wix
Wix's premium plan cost too much for the shop's size. The site was already custom HTML/JS calling Wix
Stores, so only the shop layer had to change. Images and 3D models were moved into the repo.

## 2026-10 Cloudflare Pages for hosting, not GitHub Pages
Cloudflare Pages is free, the domain is already on Cloudflare, and it runs server code (checkout,
webhooks, accounts). GitHub Pages is static only, and its terms say it isn't for running an
e-commerce site. GitHub still holds the code.

## 2026-10 Square for payments and the booth
One system for the website and the craft-fair card reader, so stock and sales live in one place.
Checkout uses Square's hosted payment page, so card details never touch our code. Considered: Stripe
(simpler online, but separate from the booth), Square Online's own site builder (would have lost
the custom design and 3D viewer).

## 2026-10 Prices checked on the server
The browser only sends slugs and quantities. The server looks up prices. Prevents edited prices.

## 2026-10 Astro planned over a plain React app
Most of the site is content that should load fast and be readable by search engines. Astro outputs
static pages with shared layouts and allows small interactive islands (React where useful). A
React-only single-page app would be slower to first paint and weaker for SEO.

## 2026-10 Firebase for accounts (planned)
Firebase Authentication handles email/password and Google sign-in, password storage and reset
emails. Firestore stores accounts and the Collector's Path. Free Spark plan, no card needed. Our
server verifies Firebase tokens and is the only writer of loyalty data.

## 2026-10-25 One code, one charge
Every Collector's Path charge comes from claiming a pin's registration code, and a code can be claimed
once. Signed-in web buyers get their code claimed automatically when the order is packed (the owner
scans a serial on the outside of the package, which the server maps to the hidden code). Everyone else
redeems the code themselves. This closes the double-counting gap without special cases per channel.

## 2026-10-25 Rewards, wholesale, stickers
The 3 and 6 rewards happen only on someone's first lap; the free pin at 10 repeats. Wholesale buyers
never claim codes because they resell; the end customer redeems. Wholesale is marked with a Square
customer group. The outside sticker is a QR code that links to the pin's page and carries the serial
for the packing tool.

## 2026-10-26 The shop stays closed until the owner opens it (replaced 2026-10-31, see below)
`products.json` has a `shop_open` master switch, set to `false`. While it is false every button reads
"coming soon" and is disabled, the bag shows a calm note instead of "check out", and `/api/checkout`
refuses every order (403), even if someone crafts the request by hand. Anything other than
`"shop_open": true` counts as closed, so a missing or mistyped switch fails safe. Every item is also
marked `sold_out: true` as a second lock. The owner flips the switch when Square stock is ready.

## 2026-10-29 Reviews: accounts only, approved first, never filtered by stars
Owner's choices: reviews come from signed-in accounts with a confirmed email (not only verified
buyers, since the shop isn't open yet and booth buyers have no online order), every review waits for
the owner's approval, and the home page features approved 4 and 5 star reviews that have words.
Approval screens for spam, rudeness and private details, never for low ratings: the FTC's consumer
review rule treats suppressing honest negative reviews as deceptive, so every approved rating counts
toward a pin's average and shows on its panel. Approval happens in the Firebase console for now
(no admin page yet). The worker caches approved reviews for 10 minutes because each Firestore query
is billed per document read. Same pattern as accounts: the browser never touches Firestore.

## 2026-10-26 Accounts: the browser never touches Firestore
The browser loads only Firebase's sign-in library (pinned, from Google's own CDN at gstatic.com). It
never reads Firestore. It sends its sign-in ticket to our server at `/api/account`, which checks the
ticket and returns that person's own details. So `firestore.rules` can block every browser outright.
This narrows the earlier spec, which let a signed-in browser read its own `users/{uid}` document.
Why: a smaller page (no Firestore library), one door to lock instead of two, and the rules can't be
gotten subtly wrong. The server checks tickets and talks to Firestore with built-in crypto only, no
npm libraries. Its code lives in `server/` (bundled into the worker by wrangler, never published).
Deleting an account needs a sign-in from the last 5 minutes. Built on the current static site,
before the Astro port, so accounts arrive sooner. Google Analytics from the Firebase snippet was
left out: no tracking without a decision and a cookie notice.

## 2026-10-26 Order history from notes, not a webhook
Square doesn't know which website account placed an order. At checkout, the worker writes a small note
(`users/{uid}/orders/{orderId}`) for signed-in buyers, and the orders page asks Square for those orders,
showing only paid ones whose `metadata.uid` matches. Considered: a Square webhook that records paid
orders (phase 2 plans one). The note approach needs no Square setup and shows Square's current status
each time. Trade-off: orders placed signed out or at the booth don't appear. When the phase 2 webhook
lands it can fill gaps if needed.

## 2026-10-26 Account details
First and last name and phone live in Firestore only; phone is optional and only for reaching someone
about an order. Email lives in Firebase Authentication. Changing it sends a link to the new address and
switches only when that is clicked, so a typo can't lock anyone out; the old address gets Firebase's
"your email was changed" notice. Google sign-ins don't get an email change, since Google owns that email.

## 2026-10-31 An owner's page at /admin, behind the same sign-in as customers
Owner asked to run the shop without editing files. `/admin` uses the existing Firebase sign-in (the
owner's account is a normal account), and the server decides who the owner is: a confirmed email listed
in the `ADMIN_EMAILS` Cloudflare variable. We didn't use a Firebase custom claim (phase 4's planned
`admin` claim) because setting one needs a script and a console trip, and a Cloudflare variable is one
field the owner can change. We didn't give /admin its own separate sign-in either, since the owner asked
for one account. The page only displays; every action goes through `/api/admin`, which re-checks the
ticket and the list on each request, so finding the URL gets nobody anywhere. It isn't in any menu: the
owner's account page shows a "shop settings" card when `/api/account` says `admin: true`. Firebase stays
on the account pages only, as before. Review approval moved from the Firebase console to this page,
still for spam, rudeness and private details, never for low ratings. A hidden review's writer is told
it wasn't posted rather than left "waiting" forever.

## 2026-10-31 The shop's open sign moves from products.json to Firestore
Replaces the 2026-10-26 `shop_open` switch in `products.json`. Now `settings/shop { open }` in Firestore,
flipped on `/admin`, read only by the server with the service account. Fails safe the same way: no
document, anything but `true`, or Firestore unreachable means closed. Cached a minute per worker copy
(retry after 10 seconds when a read fails), so a change reaches every visitor within about a minute
without a Firestore read per page view. While closed, every product reads "coming soon" (the owner said
"sold out"; the existing "coming soon" wording was kept because it is calmer and was the earlier choice)
and no stock counts show.

## 2026-10-31 Square is the shelf: prices and stock from Square, linked on /admin
Owner's choice: once the shop is open, the site tracks Square's stock, shows "sold out" at 0 and the count
otherwise. Prices come from Square too, so `price_cents` and `sold_out` left `products.json`; it now says
only what the site shows and which sizes a product can come in. Square only had four items (standard and
large aussie and pomeranian), named in Square's own style, so instead of matching by SKU or name (the
earlier plan was SKU = slug and a sync script) the owner picks the Square item for each website product
and size from a dropdown on `/admin`. Links are stored per Square environment (`settings/square_sandbox`,
`settings/square_production`), so practice links never touch the real shop. One Square item can back
only one website key, or its stock would be shown twice.

Sizes: the owner chose one card per dog with a standard / large choice, not separate large products, so
the pup board stays one dog per spot. A size shows only when it is linked. Names and descriptions: the
owner chose to keep the site's own lowercase wording and take only price and stock from Square, because
Square's text is title case with a sales tone. Square's names still appear on Square's payment page.

The stock count is shown as a plain fact, "48 in stock.", the same words at any number, never "only 3
left" (brand voice: no urgency). Checkout now sends `catalog_object_id` instead of a typed name and price,
which is what makes Square lower the count on a web sale (before this, web sales never touched Square
stock), and it checks the shelf fresh rather than trusting the one-minute catalog. Square's "sold out"
tick wins over any count. Tax still comes from `TAX_PERCENT`, not Square's per-item tax, to avoid
charging it twice. (Changed 2026-11-09: tax now comes from Square's per-item tax, see "One sales tax for the
booth and the website" below.) If Square can't be reached, everything shows as sold out.

## 2026-10-31 Large pins only for the aussie and the pomeranian
Owner: only the aussie and pomeranian come in a large size, a limited edition. Every other pup is standard
only, so `products.json` lists `["standard", "large"]` for those two and `["standard"]` for the rest, and
`/admin` no longer offers large rows nobody will fill. The site doesn't call the large pins "limited" to
customers: that reads as urgency, which the brand voice avoids. On `/admin`, the product groups fold open
and shut, each heading showing how many of its products are linked.

## 2026-11 The reel door is plain JavaScript, stacked by z-index
The spec says to use whatever the site already uses, and the site is plain HTML/JS with no build step,
so the reel door is one file (`assets/reel-door.js`) that any page can switch on with
`<div data-reel-door>`. Its motion runs off one number (the ring angle) in plain variables and writes
each reel's position straight to its style, so nothing is rebuilt per frame. Reels are layered by
z-index (closest to the front on top), not real 3D depth, because two cards in shared 3D space slice
through each other as they pass. When the Astro port happens, this file can be an island as-is.
Instagram's own embed was kept only as a fallback: it can't be styled, and its iframe swallows drags.

## 2026-11 Reel door on the About page, full screen in the page, not the browser's
The owner moved the reel door from the home page to the About page and asked for smaller reels, full
screen on tap, and no arrows on phones. Full screen is a cover over the page (a modal `<dialog>`, with a
close button at the top and Escape to close), not the browser's own fullscreen mode, because iPhones don't
allow that for anything but a bare video, and the cover keeps our caption and buttons. The spec's minimum
reel width (160px) gave way to "front reel and both neighbours always fit": reels are now 120 to 200px wide.

## 2026-11 Instagram reels: key in Workers KV, sign-in finished on /admin
The Instagram key lives in Workers KV, not a Cloudflare secret, because the worker has to replace it every
week and a worker can't change its own secrets. KV is free at this size (see `setup/instagram.md`). The
sign-in comes back to `/api/admin/instagram/callback`, which can't carry the owner's ticket (it's a plain
redirect from Instagram), so it does nothing but forward the one-time code to `/admin`. The signed-in owner's
page then sends it to `/api/admin/instagram/finish`, which checks the ticket and `ADMIN_EMAILS` like every
other owner request, plus a one-time "state" tied to the owner who pressed connect. The KV binding stays a
comment in `wrangler.jsonc` until the owner creates the namespace, because a made-up ID breaks deploys.
With only two reels the ring shows each twice: a two-reel ring puts one directly behind the other and the
turn swings them off the screen. One reel shows on its own with no controls.

## 2026-11 Instagram: Unified Login, not Instagram Login (supersedes the weekly renewal above)
When the owner created the Meta app, the dashboard only offered "API setup with Unified login" (and the
Facebook-login setup, which needs a Facebook Page). Meta's docs call Unified Login the recommended setup and
the only one getting new features. It signs in through Facebook Login for Business with a configuration
(`INSTAGRAM_CONFIG_ID`), exchanges the code at `graph.facebook.com` with the *Meta* app ID and secret, and
gives a key that belongs to the business portfolio and, by default, doesn't expire. So the weekly renewal
job and its cron trigger were removed. The website finds the Instagram account through
`/me/assigned_instagram_accounts` and reads `/{instagram id}/media`. If Meta stops accepting the key (error
190), it is marked once and not retried, the last saved reels keep showing, and `/admin` asks to connect
again. Meta requires `instagram_manage_messages` in every Unified Login configuration; the website never
uses it, and the key never leaves the worker.

## 2026-11 Instagram account ID kept in wrangler.jsonc
With Unified Login, Meta's key for our app covered `instagram_basic` for "all" accounts, so neither
`/me/assigned_instagram_accounts` (empty) nor `debug_token` (no target IDs) named @ourjkadventures, and the
business portfolio's account lists need `business_management`. Rather than ask for that much broader
permission, the account's ID (shown on Meta's sign-in screen, not secret) is a plain variable,
`INSTAGRAM_ACCOUNT_ID`, in `wrangler.jsonc`. Connecting checks the key can read that account and stores the ID
Meta returns. The other lookups stay as fallbacks.

## 2026-11 Instagram: a system-user key from our own business settings
The Unified Login sign-in connected on Meta's side, but its key could not open @ourjkadventures: the
assigned-accounts list was empty, `debug_token` showed `instagram_basic` for "all" with no account IDs, the
portfolio's account lists needed `business_management`, and reading the account by ID gave "(#10)
Application does not have permission for this action". Meta's Facebook Login for Business docs explain why:
business integration system user keys are for Tech Providers, and the app's business portfolio must be
"separate from the business portfolio owned by your business client". Ours are the same portfolio.
So the website now uses a system user key made in our own Business settings (Employee role, only the
Instagram account and the app assigned, only `instagram_basic`, never expires), kept as the Cloudflare
secret `INSTAGRAM_ACCESS_TOKEN`. When that secret is set, `/admin` shows a live check instead of the connect
button. The sign-in code stays for now but isn't needed. A failed fetch is re-tried after 30 minutes, not
on every visit, and `/admin` shows Meta's reason.

## 2026-11 Instagram through the Facebook Page, asked for by ID
A system user key reaches an Instagram account through its linked Facebook Page, so the owner created the
J+K Adventures Page and linked @ourjkadventures to it. Even with the `website` system user assigned (Content
on the Instagram account) and a key holding `instagram_basic`, `pages_show_list` and `pages_read_engagement`,
Meta left the Page out of `/me/accounts`. So the Page's ID (not secret) is `INSTAGRAM_PAGE_ID` in
`wrangler.jsonc`, and the website asks `/{page id}?fields=instagram_business_account` directly.
`INSTAGRAM_ACCOUNT_ID` was removed: `1323062497557751` turned out to be the portfolio's label for the account
(no `media` field), not the Instagram account.

## 2026-11 Instagram clean-up: one way in
With the system-user key working through the Facebook Page, the Unified Login sign-in (`/admin` connect
button, start/finish/disconnect routes, `/api/admin/instagram/callback`, the key swap and the key in KV) and
the lookups that never found our account (assigned accounts, `debug_token` targets, the portfolio's account
lists, `INSTAGRAM_ACCOUNT_ID`) were removed. The website finds @ourjkadventures by asking for
`INSTAGRAM_PAGE_ID`, with the key's own Page list as a fallback. KV now holds only the saved reels. Earlier
entries describe the attempts that led here.

## 2026-11 Reels with licensed music open in Instagram's own player
Meta leaves `media_url` (the video file) out for any reel with licensed or library music, so there's nothing for
us to mute or play. The owner chose: those reels show their cover with a play mark in the ring, and full screen
loads Instagram's embed (`https://www.instagram.com/reel/<code>/embed/`, built only from a real instagram.com
reel or post link) in an iframe. It loads only when opened, and is removed on close, so the ring stays draggable
and Instagram's content (and cookies) stay off the page until asked for. No embed script, just the iframe. The
privacy page says so. Reels with original sound keep playing in our own player. Going forward, original sound
is the way to have a reel play in the site's own design.

## 2026-11 Licensed-music reels: ask, then open on Instagram (replaces the embedded player)
Instagram's embedded player showed only "Watch on Instagram" for reels with licensed music: it won't play them on
other sites either. So the iframe was removed. Those reels keep their cover and play mark in the ring; a tap on the
front one (never a swipe) asks "watch on instagram?" with "watch on instagram" (opens the reel in a new tab) and
"stay here" (focused, so a stray Enter stays). The link is only ever built from a real instagram.com reel or post
link. Nothing loads from Instagram on our pages, so the privacy page's sentence about Instagram's player was taken
out again.


## 2026-11 3D pin models are slimmed before they go on the site
The models are plain shapes (no pictures wrapped on them), and each was 2.7 to 5.4 MB, sent to the browser at
full size. Each one now goes through two steps with gltf-transform (a free command-line tool, used only on our
side, nothing new loads in the browser):

```
npx @gltf-transform/cli@4.1.1 quantize --pattern "NORMAL" in.glb tmp.glb
npx @gltf-transform/cli@4.1.1 weld tmp.glb out.glb
```

`quantize --pattern "NORMAL"` stores the lighting directions with less precision; `weld` merges duplicate points.
Together they took the ten models from 38.9 MB to 17.1 MB, and side-by-side renders differ in under 1% of pixels.
Rounding the positions too (plain `quantize`) was tried and rejected: the enamel layers sit so close together
that the pins came out shifted or scrambled. Stronger compression (meshopt or Draco) was skipped because the
browser would need a decoder from Google's servers. When models are redone, bump `?v=` in `MODEL_3D` in
`app.js`, since `/assets/3d/` is cached as never changing.


## 2026-11 The shop's featured carousel: the owner picks, the server checks stock
The shop page opens with a carousel of up to eight products the owner picks on `/admin`. The picks live in
Firestore at `settings/featured_production` (or `settings/featured_sandbox` while testing, so practising never
changes the real shop), stored as one line, `"corgi,aussie"`, because our Firestore helper has no lists and
slugs never hold commas. Rules:

- **Only in stock.** `/api/admin/featured` refuses a new pick unless Square shows stock right now. A pick that
  sells out later may stay picked: `/api/catalog` leaves it out of the carousel until it is restocked, so the
  owner doesn't have to come back and re-pick it. If Square can't be read, nothing is saved.
- **Shown while the shop is closed too.** It is a window display: only slugs go to the browser, never stock
  numbers, and each product's own page still says "coming soon".
- **Motion.** It turns slowly (one turn in 40 s), rests while a mouse is over it or a pin has keyboard focus,
  and has a pause button (moving content needs one). A drag or flick spins it faster and it drifts back to
  cruise. Under `prefers-reduced-motion` it starts paused and only moves when dragged or stepped, with no
  coasting. One or two picks are repeated round the ring (six spots) so it still turns; the repeats are
  skipped by the keyboard and screen readers. (First version stood one or two picks still, side by side,
  which read as a banner rather than a carousel.)
- Its own file, `assets/featured.js`, like the reel door, rather than growing `app.js`.


## 2026-11 "i'm interested": one vote each, without asking people to sign in
Products the owner switches to not available on `/admin` show an "i'm interested" button, and the counts are
public. The owner asked whether votes could be held to one per person by IP address. An IP address alone
doesn't work well: a household, an office, or a craft fair's wifi all share one, so "one vote per IP" would
let only one person at a booth vote. And a phone moving between wifi and mobile data gets a new one. So two
checks together:

- **A ticket per browser.** The first tap sets `jka_voter`, a random id in an HttpOnly cookie that's only sent
  to `/api/interest`. One vote per pin per ticket, enforced by a vote record the server creates with a
  "must not exist yet" condition, in the same Firestore commit as the tally. Clearing cookies or a private
  window gets a new ticket, which is where the second check comes in.
- **A daily cap per connection.** At most 10 votes per pin per day from one IP address. That's enough for a
  family or a booth crowd, and it stops one person from clearing cookies 200 times. Taps over the cap are
  told calmly that they weren't added.
- **Nothing stored as it is.** Both the ticket and the IP are scrambled with an HMAC keyed from the Firebase
  service account, and the IP is mixed with the day, so records can't be matched across days or turned back
  into an address. Explained on the privacy page.
- **Considered and left out:** requiring sign-in (one vote per account is airtight, but most people won't make
  an account to say "i'd like a corgi pin"), and Cloudflare Turnstile, a bot check (a new third-party script;
  worth adding if the counts ever look gamed). The counts are a guide for what to make next, not money, so
  "good enough to be honest" beats "impossible to cheat".
- **Practice stays separate.** Switches and tallies follow the Square mode, like the featured picks, so taps
  in the sandbox never touch the real counts.
- **Not a reservation.** Nothing is held or charged. It's a show of hands. A product switched off is off sale
  even if it's linked and in stock, so a pin can be stocked in Square before it's announced.
- **Taking it back (added the same day).** The owner asked for a second tap to undo the vote. It removes that
  browser's vote and takes one off the tally and off the day's door count it was added to, all in one step.
  Only the ticket that cast a vote can take it back, so nobody can lower someone else's count.


## 2026-11 "email me when it's here": Resend, confirm first, the owner presses send
The site had no way to send email (Cloudflare Email Routing only receives). The owner chose **Resend's free
plan** (3,000 a month, 100 a day) over Cloudflare Email Sending (beta, and needs the $5/month Workers Paid
plan to email customers). Gmail was ruled out: about 500 a day, hard to reach from a Worker, and bulk mail
from a personal account lands in spam. `server/email.js` is the only file that knows about Resend, so
switching later means changing that one file.

- **No confirm email (changed the same day).** The first version sent "is this you?" with a link to click
  first. The owner found that one step too many, so an address now goes on the list at once and nothing is
  sent until the pin arrives. A website can't prove an address belongs to the person typing it without sending
  something, so instead it checks what it can on the spot: it looks like an email, the browser offers
  "did you mean ...@gmail.com?" for common slips, and the server asks Cloudflare's public DNS whether the domain
  takes mail (if DNS can't be asked, the sign-up goes through). What's left: someone could put down a friend's
  address. The friend gets one "it's here" email, which says "if you didn't ask for this" beside the stop
  link. Catching typos upfront also keeps the bounce rate low, which keeps the Resend account in good standing.
- **Anyone, not just accounts.** No sign-in needed, since most people won't make an account for this.
- **The owner presses send.** Flipping a product's switch never emails anyone, so testing a switch can't
  reach real people. Send is refused unless the product is available and the shop is open, so "it's in the
  shop now" is true when it lands. Each person gets one email per product, then comes off that list.
- **Our own daily count.** The site counts what it sends and stops at 100 a day, so a long list goes out over
  several days (press send again) instead of failing partway. A batch send carries an idempotency key, so
  pressing twice after a hiccup can't double-send.
- **Keeping it from being misused.** 5 sign-ups a day per connection, sign-ups only for products that aren't
  available, and nothing sent at sign-up, so the form can't be used to send email to anyone.
- **Stopping.** Every "it's here" email has a stop link and `List-Unsubscribe` headers for mail apps' own
  button. The stop link is signed (HMAC), so it needs nothing stored, and it removes the address from every
  list. Addresses are kept only while someone is waiting, and are explained on the privacy page.
- **The email itself (changed the same day).** The owner wanted the logo, the pin's picture, and wording that's
  casual and excited, since it's good news. It's now "it's here!" with the pin's picture and a "go see the
  corgi" button, exclamation marks allowed here (noted in `brand-voice.md`), still lowercase and no urgency.
  Pictures are PNG copies (`site/assets/img/email/`, made by `scripts/email-pictures.py`) because Gmail and
  others don't show SVG or WebP, linked by web address rather than attached: Resend doesn't allow attachments
  in a batch, and attachments make an email heavier and more likely to be filtered.


## 2026-11 Guest reviews
The owner wanted people without an account to leave reviews too. A guest gives a name and an email, and the
review waits for approval on `/admin` like every other, so nothing goes up unread.

- **One per email per pin, no editing.** Without a sign-in there's no way to prove a later edit comes from the
  same person, so a guest review can't be changed or removed from the page. They write to support@, and
  making an account (below) gives them the usual edit and remove.
- **The email is private.** It's kept with the review, never shown, and used only to reach them about it and to
  move it into their account later. Same on-the-spot checks as the "email me" list (typo hint, the domain
  must take mail), at most 5 guest reviews a day from one connection, and no email is sent.
- **"create an account with us too".** Ticking it saves the review, then opens the create-account page with the
  name and email filled in (handed over in sessionStorage, which stays in that tab and out of the address
  bar and history). Firebase sends its usual confirm link.
- **Joining the account only with a confirmed email.** Guest reviews move into an account the first time it
  signs in with that email confirmed. Before confirming, anyone could type someone else's address into the
  create form, so an unconfirmed account takes nothing. If the account already reviewed that pin, the account's
  review stays and the guest copy is dropped.
- **Names as typed.** Guests' names show as first name and last initial, with their capitals as typed, the same
  as account names.


## 2026-11 A homier voice, and exclamation marks in friendly text
The owner rewrote the about page as their own story ("we're justin and kitty, the j and k behind j+k
adventures!") and asked for the whole brand voice to move the same way: casual, homey and conversational,
not cold and poetic. The old voice leaned on short, moody lines ("inside. out.", "a little flag that says,
this one is mine."), which read well but kept people at a distance. The about page now holds only the new
story, and the pull quote is gone.

- **Exclamation marks** are now allowed where a person would use one: story paragraphs, personal notes,
  thank-yous and small details. They stay out of big headings and page titles, are never stacked, and are
  never used for sales pressure. The no-discount and no-urgency rules are unchanged.
- **Existing copy elsewhere** was not rewritten in this change. Pages get the new voice as they are touched.


## 2026-11 Pin models made from the artwork SVG
The owner sent new german shepherd art as a PNG and an SVG, with the gold drawn in red: red fills (the rim, eye rings,
mouth line) and red outlines (around ears, face, mask and nose). `scripts/svg-to-pin.py` turns that SVG into a model
built like the existing ones: gold back plate and plating, one glossy enamel layer per coloured shape in drawing
order, raised gold lines, a taller gold rim, and the post and rubber clutch copied from the corgi model. The pin is
38.33 mm tall like every other one.

- **Red means gold.** It's the owner's convention for marking metal in the artwork, so any SVG drawn the same way
  can become a model without hand work.
- **Small steps between layers.** Each enamel sits 0.008 mm above the one before, so overlapping colours (the nose
  shine on the nose) don't flicker in the viewer. 0.003 mm was tried first and speckled from a distance.
- **The tools (shapely, mapbox-earcut, svgelements) run only on our side**, like gltf-transform. Nothing new loads
  on the site. After the usual two slimming steps the new model is 874 KB, down from 2.2 MB.
- `?v=` in `MODEL_3D` went to 3 so browsers fetch the new file.
- **Update, same month:** new art with thinner plating (dark mouth and nose with gold outlines, gold arcs over
  the eyes). The script now also reads outline-only shapes (`fill: none`): they add gold but no enamel, and a red
  line on an open curve follows the curve instead of closing into a loop. The model is 975 KB; `?v=` went to 4.
- **Goldie, same month:** a new goldie model from new art (open mouth, brown eyes, red outlines for the gold). The
  art draws the eyes as circles and ellipses, so the script now reads `<circle>` and `<ellipse>` as well as paths,
  with their transforms. The model is 674 KB, down from 1.8 MB; `?v=` went to 5.
- **Rottweiler, same month:** its first 3D model, made the same way from the owner's new art, 510 KB, and a new
  picture to match. A new model needs no `?v=` change (no browser has an old copy); the picture's went to 4.
- **Doodle, same month:** its first 3D model, 575 KB, from the owner's doodle SVG. The first copy of that SVG had a
  white square behind the whole drawing with the dog cut out, so the script now skips any shape reaching all four
  edges of the drawing.
- **Goldie again, same month:** new goldie art (dark eyes, floppy ears with gold lines along them), so a new model,
  501 KB, and picture. Both `?v=` numbers went to 6, since browsers have the earlier goldie files saved.
- **Goldie, the fluffy one:** this SVG draws the rim as a solid gold silhouette at the back with the colours laid
  over it, which first came out as one gold slab (the rim is the tallest metal). The script now trims the rim by
  whatever enamel is drawn on top of it, and gold left inside that doesn't reach the edge becomes ordinary lines.
  The four earlier pins build byte for byte the same; the doodle shifts by a hairline at its rim's inner edge, so its
  model wasn't rebuilt. The new goldie model is 747 KB; both `?v=` numbers went to 7.

## 2026-11 Every pin model built the same way
The older models (made before `scripts/svg-to-pin.py`) didn't have the same raised heights as the new ones, so the
owner sent each pin's SVG to rebuild them all with the script: aussie, beagle, corgi, husky, pit bull, pomeranian,
pug, shiba, the doodle again, and the dachshund's first model (its "See in 3D" is on now). The german shepherd,
goldie and rottweiler were already built this way. Model `?v=` went to 8.

- **Each pin keeps its metal.** Aussie, beagle, husky, pit bull and pug were silver-plated, the rest gold. The script
  takes `silver` as a fourth word (`... out.glb silver`) for the same silver finish the old silver models had. The
  dachshund is gold, the owner's choice.
- **The rim can be any colour in the file.** These SVGs name the rim `border_with_plating` (and some have a twin,
  `border`; the pit bull's says `border_with_platng`), drawn red, gold, grey or brown. A shape with either name is the rim, whatever its colour, and hidden
  layers (`display: none`) are skipped. The dachshund's file has no red besides the rim, so it has no inner metal
  lines, only the rim.
- **The borrowed parts live in their own file.** The post, rubber clutch and metal finishes came from `corgi.glb`,
  which is now rebuilt too, so they're kept in `scripts/pin-back.glb` (taken from the original corgi model).
  Earlier pins build with the same shapes; the files just stop carrying data nothing used.
- **Rottweiler again, 2026-12:** new rottweiler art (finer gold lines in the eyes), so a new model, 726 KB, still
  gold, and a new picture. Model `?v=` went to 9 and the pictures' to 8.
- **German shepherd again, 2026-12:** new art sent as an Illustrator `.ai` file. A modern `.ai` is a PDF inside, so
  `pdftocairo -svg art.ai out.svg` turns it into an SVG; its colours come out as `rgb(..%)` and its shapes are often
  drawn at 0,0 and moved into place with a `transform`, so the colours were turned into hex by hand and the script now
  applies a `transform` on any shape, not just circles and ellipses (the rottweiler's SVG builds the same). The file
  also had a dark rectangle at the bottom of the drawing, fully covered by the face. New model 999 KB, still gold,
  and a new picture, under the same `?v=` as the rottweiler.
- **Pit bull again, 2026-12:** new pit bull art (a brown nose, a dark smile and plain dark eyes with a silver
  outline), so a new model, 648 KB, still silver, and a new picture. Model `?v=` went to 10 and the pictures' to 9.


## 2026-11 Reels on backing cards
The owner updated the reel door spec (`docs/reel-door-spec.md`): each reel now hangs on a card like the pin
backing cards (parchment, 3px ink border, a hang slot, the video in an inset window, the handle and caption
printed underneath, like/comment/share circles on the video) with a warm shadow that grows as a card lifts or
swaps. The motion, controls and Instagram parts didn't change.

- **Laid out at its printed size, then scaled.** The card is built at the spec's 212 x 436 px, with every
  measurement straight from the spec, and `reel-door.js` scales the whole card to the stage (and up to fill the
  screen in full-screen view). That keeps the card's proportions exact at any width. The cost: on a 360px phone the
  card is about 160px wide, so its printed text is drawn smaller than 14px there, the same as a real card in a photo.
- **Like, comment and share are printed on, not buttons.** We can't like or comment from our site, so they're
  decoration; a tap on them opens the reel like the rest of the picture. Play and sound stay real buttons.
- **The shadow is worked out each frame** (`cardShadow` in `reel-door.js`, tested), from a light up and to the
  left, so it falls slightly right, grows with lift and swap, and fades toward the back.


## 2026-11 Full-screen reels: the counts and the caption beside the card
The owner asked for the full-screen reel to use the empty space either side of the card: the like, comment and share
counts in a column to the left of the card (not printed on the video), and a window left of that with who posted it
and the whole caption (instead of one cut-off line under the window). The reel-number pill is gone everywhere.

- **Only counts that are public on Instagram.** Meta leaves `like_count` out when we hide the like count on a post,
  so then no likes show. Instagram's "hide like count" hides shares too, so we drop shares with it. Comments show
  unless commenting is off. Stand-in reels have no counts, so the column hides.
- **Shares need one more permission.** Likes and comments are plain fields, but shares are an "insight", which needs
  `instagram_manage_insights` on the key. Without it, the first ask fails and we skip the rest, so the reels never
  break over it (`docs/setup/instagram.md`, step 4).
- **"Real time" means within 10 minutes.** Like a shop window updated a few times an hour rather than a live feed:
  visitors still never reach Meta directly, the saved copy just refreshes every 10 minutes now instead of 30. That's
  about 6 media calls and a few dozen share asks an hour, well inside Meta's limits.
- **Whole captions.** The saved copy keeps up to 2,200 characters (Instagram's own limit), up from 300.
- **Moved to the right, card centred (owner's drawing, same day).** The counts sit top right of the card and the
  caption window bottom right; an empty column on the left keeps the card in the middle of the screen. Play and sound moved off the video into that left column, across from
  the counts (owner's drawing, 2026-11-05), so nothing covers the picture.
- **Phones.** There's no room beside the card under 980px wide, so the counts sit in a row under the card and the
  caption window under that; the screen scrolls to them.

## 2026-11 Review photos in Cloudflare R2
The owner wanted reviewers to add up to 4 photos that others can see. Firestore can't hold pictures (a record
tops out at 1 MB, and the site reads every approved review at once), so the photos need file storage.
- **R2, not Workers KV or Firebase Storage.** KV was already set up but is built for small notes: 1 GB free
  and 1,000 saves a day. Firebase Storage now needs Firebase's pay-as-you-go plan. R2 is Cloudflare's file
  storage, free to 10 GB with no charge for showing photos to visitors, and sits with the Worker already
  running the site. The owner chose R2 so photos never have to move as the shop grows. It needs a card on
  file with Cloudflare and one binding in `wrangler.jsonc` (`REVIEW_PHOTOS`, bucket `review-photos`).
- **Private until approved.** The bucket has no public access. The Worker hands a photo out only when its
  review is approved, to the writer (with their sign-in ticket), or to the owner on `/admin`. Photo names are
  long random numbers, never the account id. Approving or hiding covers the whole review, photos and all.
- **Shrunk and cleaned before they leave the phone.** The page redraws each photo at 1600px on its longest side
  as a JPEG, which leaves out the camera's hidden notes (EXIF: location, time, phone model) and keeps uploads
  around 300 KB. The server accepts JPEGs only, checks the file is sound and at most 700 KB and 4000px, and strips
  any camera notes again in case a page skipped that step. Only JPEGs are ever served, with `nosniff`.
- **Guests too.** Guests can attach photos (the owner's choice). Their 5-a-day limit per connection also
  caps photos at 20 a day per connection. They can't see waiting photos again, having no sign-in.
- **Kept tidy.** Editing keeps the photos asked for and deletes the rest. Removing a review or an account
  deletes its photos, and a guest review dropped when joining an account takes its photos with it.
- **Thank-you line.** After a review is shared it reads just "thank you! your feedback means the world to us."
  (the owner's wording). Signed-in writers still see "your review is waiting for us to read it." on later visits.

## Sitemap, robots.txt and page titles for search (2026-11-05)
The site had no sitemap, and most page titles were just the page name ("shop. j+k adventures").
- **What's in the sitemap.** The ten pages a person might search for. Account, sign-in, admin, email and
  thank-you pages say `noindex` and are left out (thank-you was missing its `noindex`; added). Addresses
  have no `.html` because Cloudflare redirects `/about.html` to `/about`, and Google wants the final address.
- **No `priority` or `changefreq`.** Google ignores both. `lastmod` is kept, set to the day the page really
  changed, because Google does use it when it's honest.
- **Image entries.** Each pin and board picture is listed under its page so it can show in Google Images.
- **robots.txt blocks only `/api/` and `/admin`.** Noindex pages are not blocked: a crawler has to open a page
  to read its `noindex`, so blocking them could leave them in results.
- **Titles say what's there, still lowercase.** e.g. "pup club dog breed enamel pins. j+k adventures", kept
  under 60 characters so Google doesn't cut them off. Descriptions are 70 to 160 characters and leave out
  prices, since prices live in Square and would go stale. Each public page names its own address with
  `rel="canonical"`. A test checks all of this so it doesn't drift.
- **Structured data.** The home page says who we are (Organization and WebSite: name, logo, email,
  Instagram). Product structured data (price and stock in the search listing) is not added yet: the price
  has to come from Square, so it must be written by the Worker, and Google wants one page per product for it.
  See the roadmap.

## One page per pup club pin, with Google product data (2026-11-05)
Google treats `pup-club.html#corgi` as the same page as `pup-club.html`, so no pin could show up in search
on its own or with its price. Each pup now has its own address, `/pup-club/corgi`. Owner's calls, 2026-11-05:
- **The board with the pup opened, not a separate page per pin.** `/pup-club/corgi` is the pup club board
  with the corgi open and its own heading above it. The pup's words are in its card on the board; the pack's
  intro line under the heading hides while a pup is open, so the words aren't said twice (owner's call). Google
  runs the page's script, so it still reads them, and they're in the description and product data too. One template (`pup-club.html`) that the Worker
  fills in, like a form letter, so there's only one way to show a pup to keep in step. Tapping another pup
  changes the address (replace, not a new history step) and the heading; closing it goes back to `/pup-club`.
  Old `pup-club.html#corgi` links still work and move to the new address.
- **Words.** Each pup's few sentences were already on the board (`PUP_ABOUT` in `app.js`); they move to
  `products.json` (`about`, with `breed`) so the Worker and the board read the same words. The 16 search
  descriptions (`summary`) were drafted in our voice for the owner to review.
- **Titles** are worked out from the breed: "corgi dog enamel pin. j+k adventures", "goldie golden retriever
  enamel pin. j+k adventures". All under 60 characters (the test checks).
- **Product data is written by the Worker on each visit**, from the same catalog as `/api/catalog`, so the
  price is always Square's and never in the repo. Plain text replacement instead of HTMLRewriter: the page
  is our own file, and this way the tests run it in node and check every spot is still there.
- **Fails closed: no offer unless the pin can be bought.** Shop closed, product switched off, not linked, or
  Square or Firestore not answering: no offer (later: the card is left out unless it has reviews, see
  "Search, part two") (owner chose this
  over "price, out of stock" while closed). Open and linked but none on the shelf: the price, marked out of stock.
  Pins in two sizes (aussie, pomeranian) list one offer per size.
- **`<base href="/">` on `pup-club.html`.** Its links and pictures are written as `assets/...` and `shop.html`;
  without it `/pup-club/corgi` would look for them in `/pup-club/assets/`.
- **Not yet:** shipping and return details in the card (Google recommends them; we need the owner's shipping
  area and return policy first), and pages of their own for other sets once they're on sale.

## Search, part two: real links, review stars, clean addresses, breadcrumbs, link previews (2026-11-05)
- **The board's pups are links.** Each pup on the board was a button. Search engines follow links but never
  press buttons, so nothing on the site led Google to `/pup-club/corgi`. Each pup is now a link to its page; a
  plain tap still opens it in place (the click is caught), a ctrl-click or long press opens a new tab. The open
  pup is marked `aria-current="page"` instead of `aria-pressed` (a link can't be "pressed").
- **Reviews and stars on the product card.** Google only accepts a product card with a price, reviews or a
  star average. The price is left out while a pin can't be bought (fails closed), which left every card invalid
  while the shop was closed. The card now carries the pin's approved reviews (up to five of the newest with
  words) and their average, read the same way as `/api/reviews`. With no price and no reviews, the card is left
  out entirely, so Search Console doesn't list errors. Product reviews on our own product page are allowed by
  Google's rules (it's star ratings for a business as a whole that it won't show).
- **Plain addresses in links.** Cloudflare sends `/shop.html` on to `/shop`, so each of the ~220 links between
  pages went through a forward first. They're now written as `/shop`, `/about`, `/` and so on. Account pages'
  `?next=` still names `.html` pages (it's checked against that shape), and the email stop link keeps
  `email.html` because emails already sent use it. A test keeps `.html` links out of the pages.
- **Breadcrumbs.** Shop pages say where they sit (home › shop › pin boards › bay area pin board) as
  BreadcrumbList data, so Google can show that trail in a listing instead of the bare address. Pup pages get
  theirs from the Worker, in the same block as the product card.
- **Link previews (Open Graph).** Every public page names a title, description and a 1200 x 630 JPEG for shared
  links. JPEG and flat backgrounds because some apps don't show WebP or see-through pictures. Made by
  `scripts/share-pictures.py`. Each shows the product itself, never a room (owner's call): the board alone for
  the pin board pages, a row of pups for the pup club, each pup alone for its own page, and the board with four
  pups for the home page and the shop's other pages. The pin boards wall on `pin-boards.html` is unchanged.

## Coming-soon pages get real words; a friendly 404 (2026-11-05)
- **The hometown series and chinese zodiac pages say more than one line.** Google gives one-line pages little
  weight. The owner chose a short paragraph over hiding the pages: hometown is about pride in the places that
  made you (where you grew up, where you fell in love, where your story got written), the zodiac is about your
  animal as the first chapter of your story and something beautiful about you. Neither promises a date, a
  number of pins or particular towns, so they stay true until the pins exist.
- **`site/404.html` for any address we don't have**, shown by the worker (`server/not-found.js`). It still
  answers "not found" so search engines drop dead links, says `noindex`, and uses `<base href="/">` so it works
  at any depth. Not Cloudflare's `not_found_handling: "404-page"` setting: with it on, Cloudflare answers a
  browser's visit (a "navigation" request) to `/pup-club/corgi` with "not found" before the worker runs, which
  breaks every pup page. The hosting setup is unchanged.

## Links are at least 18px (2026-11-05)
The owner found the small links (like "← all of the shop") hard to read for people with weaker eyesight. EB
Garamond is small for its size: 16px of it looks about like 14px of an everyday font. So no link is smaller
than the body text, 18px. Back links and the sign-in page links are 19px. Text-style buttons (`.linklike`,
`.link-btn`, such as "remove" in the bag) are 18px, and a link inside small print (`.caption`, `.body-sm`) grows
to 18px while the words around it stay put. The pill buttons (17px, bold, large) and the Instagram handle printed
on the About page's reel cards (part of the card's design) were left as they are.

## No reading text under 16px (2026-11-05)
After the links, the owner found the small print hard to read too (for example "tap for a closer look." under
the living room on the pin boards page, 14px). The smallest text style, `.caption`, went from 14px to 16px, and
every other 14px and 15px style with words in it went to 16px: form hints, the "coming soon" tags, the shop's
set notes, prices in the featured ring, review names and notes, "See in 3D", "or with your email", the About
page's reel captions and counts, and the owner page's tallies. Only the number badges inside fixed circles (the
bag count, the owner page's order numbers) stay smaller, since bigger numbers wouldn't fit their circles.

## Google may read the public lists under /api/ (2026-11-06)
Google's live test called `/pup-club` a "soft 404" (a page that loads but looks empty or broken). The board
fills itself from `/api/catalog`, and `robots.txt` blocked everything under `/api/`, so Google saw only "we could
not reach the shop just now." Two fixes:
- **`robots.txt` allows `/api/catalog`, `/api/reviews` and `/api/reels`**, the public lists the pages draw from.
  Google follows the longest matching rule, so the rest of `/api/` (checkout, accounts, admin, votes, emails)
  stays blocked. A test checks both sides.
- **A backup for the board.** If `/api/catalog` doesn't answer, the pup board, the pin boards wall and the board's
  own page are drawn from `products.json` with no sizes or prices and the shop counted as closed, so every button
  reads "coming soon", greyed out, with a note under the board. Nothing can be bought without Square (the shop
  still fails closed), and the page is never just an error.

## Pre-order: a third state between "not available" and "in the shop" (2026-11-08)
The owner wanted a way to say "this pin is being made" that sits between "not in the shop yet" (the
"i'm interested" vote, used to decide what to make) and "in the shop" (in stock or sold out). A second switch,
**pre-order**, sits beside "available" on `/admin` and is saved in `settings/preorder_<square mode>`.
- **No paying ahead.** (Changed 2026-11-09: pre-orders can be bought now, see "Pre-orders can be bought now" below.) A pin on pre-order shows "being made now. coming soon." and the "email me when it's here"
  box, nothing to buy. Taking money for pins that don't exist yet would mean skipping the stock check at checkout,
  splitting orders and promising ship dates; the email list gets people the pin without any of that. If paying
  ahead is wanted later, it's a separate decision.
- **No vote.** Once a pin is being made, there's nothing left to vote on, so the "i'm interested" button and the
  public count go away (the server refuses votes too). The tally stays on `/admin`, and anyone already on the
  email list stays on it.
- **Pre-order wins.** With pre-order on, the pin is off sale whatever the available switch says. The two are kept
  apart rather than as one three-way setting so turning pre-order off puts the pin back exactly where it was:
  in the shop if available was on, back to "i'm interested" if it was off. When the pins arrive: pre-order off,
  available on, then send "it's here" from `/admin` as before.

## The poodle became the doodle (2026-11-08)
The owner swapped the poodle pin for a doodle, with new artwork and no 3D model yet. Its slug changed too
(`poodle` to `doodle`), so the address, the bag key and the owner page all say doodle. Old `/pup-club/poodle`
links move to `/pup-club/doodle` with a permanent (301) redirect, and old `pup-club.html#poodle` links open the
doodle (`RENAMED_PUPS` in `_worker.js` and `app.js`). Everything stored in Firestore under the old slug stays
with the poodle: the Square link (the owner relinks the doodle on `/admin`), its available switch, its
"i'm interested" tally, its email list and its reviews. Until it's relinked, the doodle shows as sold out, so the
shop still fails closed.

Later the same day: the doodle got its 3D model and the owner's final picture (black outline, replacing the first
one; picture `?v=` went to 5). A `poodle` in a bag saved before the change now becomes a `doodle` instead of
showing as an unknown item, and the owner's relinking steps are in `docs/setup/square.md`.

## Shipping: three fixed choices, not live carrier rates (2026-11-08)
The owner wanted customers to pick how fast their order ships and pay for that, instead of one flat $5.
- **Fixed prices, not live rates.** Square's payment links take exactly one shipping fee, decided before
  Square's page opens, and can't look up carrier rates. Live rates would mean a rate service (Shippo, EasyPost
  or similar), an address form before checkout, parcel weights for every product, and a way to catch customers
  who change the address on Square's page after quoting. For light, similar-sized pins, three fixed choices get
  most of the benefit with none of that.
- **The prices:** ground $7 (2 to 5 days), priority $13 (1 to 3 days), express $36 (1 to 2 days), all USPS.
  Priority and Express roughly cover a flat rate envelope at USPS's commercial price (holiday prices through
  January 17, 2027: $11.97 and $33.46). Ground is set a little under the cross-country cost (about $9 plus the
  mailer), so a $12 pin doesn't carry $10 shipping; nearby orders cost less than $7 to send.
- **Prices stay on the server.** They live in `products.json` (`shipping`). The browser sends only `ground`,
  `priority` or `express`; anything else is refused, and no choice at all (a bag opened before this) means
  ground.
- **Later:** revisit live rates if the Bay Area board (bigger and heavier) goes on sale, or if shipping
  abroad starts.

## Free ground shipping on $40 of pins (2026-11-08)
The owner asked for free ground shipping once an order reaches $40. Flagged first against the "no discounts"
rule, and the owner confirmed it.
- **Why it isn't a discount:** no pin's price moves, and it's a standing house policy, always on, not a promotion
  window, so it never teaches anyone to wait. It's how we price shipping, not what a pin is worth. It doesn't
  open the door to promo codes, percent-off or sale prices; those are still never.
- **Pins only.** Only pins count toward the $40, at Square's prices, worked out on the server. A board (planned at
  $80) would clear $40 by itself and costs $20 to $60 to ship by size (dimensional weight), so it doesn't count,
  and an order with a board in it pays for ground until the board gets its own shipping prices.
- **Ground only.** Priority and express always cost what they cost.
- **Said once, calmly.** The bag says "ground shipping is free when your pins come to $40 or more." (or "is on
  us" once it is). No "add $8 more" countdown, which would be the sales nudge the voice rules avoid.
- **On Square:** a free order has no shipping line (rather than a $0 one), and the payment carries a note,
  "free ground shipping (2 to 5 days)", so the owner knows how to send it.

## Photos under the pup board (2026-11-08)
The owner asked for a photos section on the pup club page, under the board and its side cards, running the full
width, with every review photo plus photos the owner uploads per product. It sits after `.pup-stage` (the board
and side cards' row), so the board's sticky behaviour is untouched: it still holds still while the pin card and
reviews scroll past and lets go at the bottom of the reviews, and the photos start under that.
- **Which photos:** only the open pup's. With no pup open the section stays hidden (the owner's call, the same
  day: at first it showed the whole pack's photos too). The owner's photos come first, newest first, then review photos, newest review first.
  The first 12 show, then "show all N photos." Tapping one opens the same big view as review photos.
- **Review photos are only listed, never copied.** They stay where they are and keep their rule: shown only once
  the review is approved. Hide a review and its photos leave the section too.
- **Owner photos reuse the review-photos R2 bucket** (under `media/`, reviews are under `reviews/`), so there's no
  new service or setting. They're listed in Firestore `media/{photo id}` (server only, like everything else) and
  are public as soon as they're uploaded. Shrunk to a 1600px JPEG in the browser and cleaned again on the server,
  the same as review photos. Up to 24 per product (raised to 50 on 2026-11-09, see below). Each can have a few words, read aloud to people who can't see it.
- Any product can have photos (the upload list has them all), but the pup board only shows pup club pins'.
- **Refreshed every minute, not every 10 (2026-11-09).** Each Cloudflare location keeps its own copy of the owner's
  photo list, and an upload only refreshes the one where it landed. With a 10 minute copy plus 5 minutes in the
  browser, the owner's first uploads showed for us but not for them. Now the copy lasts a minute and the page always
  asks fresh. It's still one small database read a minute per location at most.
- **Up to 50 photos per product, not 24 (2026-11-09).** The owner asked for more room. Storage isn't the limit:
  the site keeps each photo under 700 KB (about 110 KB is typical), so 50 for all 17 products is roughly 100 MB to
  600 MB, well inside R2's free 10 GB. The limit only keeps one product's photos from getting unwieldy.
- **The fade follows the scroll, frame by frame (2026-11-09).** At first the section faded in or out by itself once
  it crossed a line. The owner wanted it tied to the scroll, so stopping halfway leaves it half faded, and wanted it
  fully visible once its top is about 12% of the window above the bottom edge (where it sat in their screenshot).
  So anything in the bottom 12% of the window is part way faded, gone at the edge: the card by its top edge, each
  photo by its own, a little later the further right it sits. It's worked out once per screen frame, only while
  the section is showing, from where things would sit before their slide, so the slide never feeds back into it.

## U.S.-only shipping and gift notes (2026-11-09)
The owner asked to ship only to U.S. states for now, with the buyer's address checked to be a U.S. one, and for a
gift option with a note we write by hand on a card, tied to its order, buyer email and address.
- **The address is asked for on our site, not on Square's page.** Square's payment link has no setting to limit
  which countries its address form takes. So the bag asks (a second step after "check out"), the server checks
  it (`server/ship-to.js`), and checkout puts it on the Square order as a shipment, with
  `ask_for_shipping_address` off so Square's page can't change it. Like handing the post office a label you've
  already checked, instead of a blank one.
- **What counts as a U.S. state:** the 50 states and D.C. Not Puerto Rico or the other territories, and not APO/FPO
  military addresses. Easy to add later in `STATES` if the owner wants them.
- **The zip has to belong to the state**, by its first three digits (USPS's prefixes). This catches typos, and a
  foreign postcode that happens to be five digits (Paris is 75001, which is Texas). Prefixes shared by towns on a
  state line are listed under both states, so a real address isn't turned away.
- **Not a full address check.** We don't look addresses up with USPS (a paid or rate-limited service). The state and
  zip are checked; the street is taken as written.
- **The gift note** (up to 100 letters, lowered from 200 the same day at the owner's ask, so it fits a small card in the owner's handwriting; a blank card is fine) goes on the order's shipment as its shipping note,
  on the payment note with the ship-to address, as `gift: yes` in the order's metadata, and in Firestore
  `gifts/<square order id>` for the "gift cards to write" card on `/admin`. That card shows only orders Square says
  were paid; unpaid ones (a checkout left half way) are removed after two days. Pressing "card written" removes it.
  Kept on our side because the owner writes from it; the address and email are already in Square anyway.
- The buyer's email from the address step rides on the order's shipment (the recipient). At first it was also
  pre-filled on Square's page (`pre_populated_data.buyer_email`), but Square refuses both together ("Only one of
  [fulfillment, buyer_email] fields should be set", found in the live logs on 2026-11-09), so the pre-fill is gone.

## Pre-orders can be bought now (2026-11-09)
The owner asked for pre-order to go live: people pay now and are told it ships in about 4 weeks. This replaces the
"no paying ahead" point in the pre-order entry above (2026-11-08). That entry named three costs; here's how each is
handled:
- **The stock check is skipped for pre-order pins.** They're being made, so Square's count says nothing about how
  many can be sold. A pre-order is limited only by 20 per order, like every pin. There's no cap on the total yet;
  if the owner wants one (say, the size of the production run), it's a small addition. Square will count the
  item's stock below zero as pre-orders sell, which is a handy tally of how many were pre-ordered.
- **Orders are not split.** A bag with a pre-order and an in-stock pin ships all at once when the pre-order pins are
  made, for one shipping charge. The bag says so before checkout, and so do the Square order (a note on each
  pre-order line, the shipping note, the payment note, and the shipment's expected ship date) and the thank-you
  page. Splitting would mean two packages for one shipping price, or charging shipping twice.
- **The ship date is a plain estimate:** "about 4 weeks", from `preorder_weeks` in `products.json`, never a promised
  date and never urgency. Change the number there if a run takes longer.
- Only while the shop is open and the pin is linked to a Square item that isn't ticked "sold out" (Square's own
  page may refuse that one). Otherwise it's "being made now. coming soon." with the email box, as before.
- Still no "i'm interested" votes on a pre-order, and the "email me when it's here" list stays as it was for
  anyone already on it.
- Google sees these pins as `PreOrder` in the product card on each pup's page.

## Order emails: Square's receipt, our "on its way" email (2026-11-09)
The owner asked for branded emails after a purchase and when it ships, and whether Square or the website should
send them.
- **After paying: Square's receipt, branded in Square's settings** (logo, colour, contact, a line of text). Square
  sends it anyway and, as far as we know, it can't be switched off for online payments, so a second "receipt" from
  us would mean two emails. Our own "thanks for your order" note comes later, and needs the Square webhook to know
  the moment an order is paid (roadmap, phase 2).
- **When it ships: our own email, from `/admin`** ("orders to ship", `server/shipped.js`). This is where the
  branding and the tracking link matter most, and it needs nothing new from Square. Square's own shipped email
  comes from its dashboard and we couldn't confirm it works for orders made through payment links, or that it
  always includes the tracking number.
- **The list is read from Square each time** (paid, open orders with a shipment not yet completed), so there's
  nothing of ours to keep in step.
- **Email first, then Square.** The email's idempotency key is the order and tracking number, so pressing again
  after a hiccup (say Square didn't answer) can't send it twice: Resend keeps the key for a day. A corrected
  tracking number is a new key, so the fixed email goes out.
- **Square moves a shipment one step at a time** (proposed, reserved, prepared, completed), so we step it through
  rather than jumping straight to completed, each step with the version Square gave back.
- **Words:** "your order is on its way" (or "your gift is on its way"), our names for the pins with their pictures,
  a "track your package" button to USPS, the address, signed by justin and kitty. A gift never greets the buyer by
  the name on the package (that's the person getting it) and says the note is in and the receipt is out.
- USPS only, like the rest of shipping. Not live tracking on our site: the button goes to USPS.

## No coupon box or rewards on Square's checkout page (2026-11-09)
The Square account's checkout settings had coupons switched on. The website's checkout never asked for them, but
"no discounts, ever" shouldn't rest on a default. Every checkout now sends `enable_coupon: false` and
`enable_loyalty: false` (Square loyalty rewards are redeemed as money off), so Square's page shows neither,
whatever the account's settings say. Tipping is left at Square's default for payment links, which is off.

## Shipping is a line on the order, not Square's shipping fee (2026-11-09)
The second thing Square refused at checkout, from the live logs: "AskForShippingAddress cannot be set to 'false'
if ShippingFee is present." Square's `shipping_fee` option only works with its own address form on, and the form
stays off so the U.S.-only address can't be changed on Square's page. So the shipping price is now an untaxed
service charge on the order itself (`order.service_charges`, named like "ground shipping (2 to 5 days)"). Square
shows it as its own line on its page and the receipt. Free ground still sends no line, just the payment note.
The fake Square in `tests/helpers.mjs` refuses `shipping_fee` with the form off, as the real one does.

## One sales tax for the booth and the website (2026-11-09)
The booth charged Square's per-item tax ("Millbrae Sales Tax", 9.375%), while web checkout added its own line from
`TAX_PERCENT` in Cloudflare, a rate typed in a second place. That meant two taxes with different names in Square's
sales tax report, a rate that could drift from the booth's, and no tax at all online if `TAX_PERCENT` was never
set. Checkout now asks Square to apply each item's own tax (`pricing_options.auto_apply_taxes`), so both are the
same tax, kept in one place. Checked against the real account with `CalculateOrder`: two large aussies, $30.00,
got Millbrae Sales Tax $2.81, and the $13.00 shipping line stayed untaxed. `TAX_PERCENT` is no longer read, so
leaving it set can't add tax twice. Whether shipping should be taxed, and whether other states' buyers should pay
their own state's tax, are questions for the owner's accountant.

## Pre-order dates, and pre-orders ignore Square's "sold out" tick (2026-11-09)
- **The bug:** the live pre-order pins (corgi, german shepherd, husky, shiba) showed only the email box. Their Square
  items have the "sold out" tick on, which is right for pins still being made, and the first version skipped any
  pre-order ticked sold out in case Square's payment page refused it. A pre-order is by definition not on the shelf,
  so that rule defeated the feature. Pre-orders now sell whatever the tick says (still only while linked and the
  shop is open). Square's Orders API priced such an item without objection; the payment page itself is the one step
  that couldn't be tried from here.
- **A date per product** instead of one "about 4 weeks" for all: set from a gear ("pre-order settings") beside each
  product's switches on `/admin`, saved in `settings/preorder_dates_<mode>` as "YYYY-MM-DD", kept while pre-order is
  off so it comes back with it. The owner can't save a passed date or one more than two years out. Once a date
  passes, the shop quietly falls back to "about 4 weeks" rather than promise a day that's gone; `/admin` says so.
- **Words:** "pre-order. expected in stock and shipping around december 15." "Around", because it's an estimate,
  not a promise, and never urgency. The year shows only when it isn't this year.
- **A bag ships with its last pre-order:** the latest date among its pre-orders, an undated one counting as about
  4 weeks from today. That date goes on the Square shipment (`expected_shipped_at`), the notes and the thank-you page.
- Orders already paid keep the date they were given if the owner later moves it.

## /admin shows one section at a time (2026-11-09)
The "jump to" menu (2026-11-09, earlier the same day) sat above every card in two columns. The owner asked for each
section to take the full width and for the menu to open one at a time. The menu is now a row of buttons, one per card
(built from the card titles, so new cards join on their own); the chosen card shows alone and the rest are hidden.
Folding each card is gone, since only one shows at a time. The open card is kept in the address (`#admin-...-title`)
and in that browser, so a reload or a shared link comes back to it. The menu stays at the top while scrolling on
screens 720px and wider.

## Pre-order needs a date (2026-11-09)
The owner asked to drop "in about 4 weeks" and always say "expected in stock and shipping around <date>", and then
that pre-order can't be on without a date at all. (A stand-in date 4 weeks out was tried for an hour, before this
was merged, and dropped.)
- **Switching pre-order on asks for the date** in the "pre-order settings" dialog, and both are saved together. The
  server refuses `preorder: true` without a valid date (today to two years out), so the rule holds even outside
  `/admin`. The gear changes the date; it can't be emptied. Switching pre-order off needs nothing.
- **A pin on pre-order whose date is missing or has passed isn't for sale**: it shows "being made now. coming soon."
  with the email box, like a pre-order before 2026-11-09, until the owner sets a new date. `/admin` says so under
  the pin. This covers pins switched on before dates existed, and a run that's late: the shop never shows a day
  that's gone, and never guesses one.
- `preorder_weeks` is gone from `products.json` and the code. Buyers only ever see a date.
- Orders already paid keep the date they were given.

## The bag: more room for the list, a slim strip for the total (2026-11-09)
The owner asked for more of the bag to show the items and less to the checkout part, with the total and the button
always in sight. The subtotal, the shipping choice, the free-shipping line and the pre-order note now sit under the
items and scroll with them. The strip at the bottom keeps only the total ("plus tax"; it includes the chosen
shipping and follows a change at once) and one button: "check out", "continue to payment" on the address step, or a
"coming soon" button that can't be pressed while the shop is closed. On a 360 × 740 phone the strip is 82px and
the list gets about 570px, room for five pins.

## Coming back from Square's page (2026-11-09)
The owner saw the bag's button stuck on "one moment." after a gift checkout. Square's records showed that checkout
(and two later ones) had reached Square's payment page fine: the stuck button was the page as the browser kept it,
restored as-is by the back button. Now the button says "taking you to square." once the link is made, a "go to the
payment page" link appears if Square hasn't opened after 8 seconds, and a page restored by the back button repaints
the bag (address and gift note kept, `sessionStorage`) so it's ready to try again.

## /admin in the middle half of the page (2026-11-09)
The owner asked for the menu and the sections to sit in the middle 50% of the screen, with 25% margins on both
sides. From 1100px wide, `.admin` is half the page's width with no side padding of its own, so the cards land at
exactly 25% to 75%. Below 1100px half would be too narrow to use (550px or less), so it keeps a 720px column, and on
a phone the usual 16px gutters.

## "i'm interested" and "email when it's here" are one section on /admin (2026-11-09)
The owner asked to combine the two. They were about the same products from two sides: the tally of taps, and the
list of people who left an email after tapping. Now "interest and emails" has one row per product with either, most
asked for first: the tally (only when there is one), whether it's in the shop, on pre-order or not yet, then its
email list with the send button (or what to switch on first), who's waiting with the copy button, and the email
preview. Today's email count sits at the top. Both are still loaded separately (the products list and the email
lists), and whichever arrives repaints the section, so nothing waits on the other. The server side is unchanged.

## Gift cards live inside "orders to ship" (2026-11-09)
The owner asked to combine "orders to ship" and "gift cards to write" on `/admin`. Every gift card belongs to an
order waiting to ship, so it's now shown inside that order: a dashed "card to write" box with the note and a "card
written" button, just above the tracking box. Marking an order shipped also clears its card on the server (the card
is in the box by then), so a card can't linger. A gift order that left the to-ship list another way, such as being
marked shipped in Square's dashboard, with its card not ticked off, shows at the bottom under "cards still to write"
so no card is missed. The gift records (Firestore `gifts/*`, `/api/admin/gifts`) are unchanged.

## Orders fold open, and the gift list keeps nothing personal (2026-11-09)
- **Folding orders:** "orders to ship" was tightly packed. Each order is now a fold (number, day, item count, gift or
  pre-order on the closed line) that opens to labelled parts in packing order: order (number, day, Square's id),
  what's in it (and the shipping and any pre-order date), buyer (on a gift, the name is the person it's going to;
  the email is always the buyer's), ships to (with "copy the address"), gift card, and ship it (tracking number,
  "mark shipped", the email preview). Open folds stay open when the list repaints.
- **Personal details:** the owner asked for order information to be encrypted in Firestore. The orders themselves
  were never in Firestore: "orders to ship" reads Square each time. The one copy we kept was `gifts/*` (the buyer's
  email, the name and address, the note). Rather than encrypt it, we stopped keeping it: the note now rides on the
  Square order (metadata `gift_note`), and `gifts/<order id>` holds only `createdAt`, as a "this order has a card to
  write" flag. `/admin` reads the note, name, email and address from Square, like the orders. Nothing to decrypt
  means no key to keep safe or lose, and nothing readable if the Firestore console is ever opened by someone else.
  Older records are trimmed to just their date the next time the list loads, and older orders' notes are read
  from their shipping note. The privacy page says so.
- Still in Firestore in plain form: the "email me when it's here" list (emails) and guest review emails. Those
  could be encrypted with a key kept in Cloudflare if the owner wants; not done yet.

## More emails: thank-you, new pre-order date, owner alerts, account emails (2026-11-09)
The owner asked for a thank-you after payment, an email when a pre-order's date moves, alerts for themselves, and the
account emails to look and sound like the rest.
- **One letterhead** (`server/email-look.js`) used by every email, including the two that already existed. Changing
  the look in one place changes all of them, so they can't drift apart.
- **Thank-you after payment comes from Square's webhook** (`/api/square-webhook`). The checkout page is Square's, so
  the payment is the only reliable "it's paid" moment. Every message is checked against Square's signature, and the
  order is read fresh from Square, never trusted from the message. One thank-you per order: a Firestore note
  (`order_mail_<mode>/{order id}`) plus Resend's idempotency key, because Square often rings twice (payment
  created, then updated) and retries anything that isn't answered 200. Square's receipt still goes out too; ours
  has no prices beyond the total and says the receipt has the details.
- **A moved pre-order date is flagged, not sent automatically.** Changing a date on `/admin` doesn't email anyone by
  itself: a slip of the date picker shouldn't reach paying customers. Orders to ship shows "new date to email", the
  owner reads the email and presses the button, then the new date goes onto the Square order, which clears the flag.
  Square stays the record: nothing extra is stored. Which lines are pre-orders comes from the "pre-order." note
  checkout writes on them. A pin that arrived (pre-order switched off) no longer holds an order up.
- **Owner alerts go to `ADMIN_EMAILS`**, the same people who may open `/admin`, rather than a new setting. Review
  alerts stop at 10 a day so a burst can't use up the day's emails; Square's own app already tells the owner about
  new orders, so there's no "new order" alert, only "a gift card to write".
- **Account emails are sent by us, with Firebase's link.** Firebase's console templates can't show a logo or button,
  and lock some messages. The server asks Firebase for the link (`accounts:sendOobCode` with `returnOobLink`, the
  service account already has the identitytoolkit scope) and sends it through Resend. If that fails or email isn't
  set up, the browser falls back to Firebase sending its own, so a link always goes out. Reset answers the same
  whether or not an account exists. Limits: 3 of a kind a day to one address, 10 reset requests a day per connection.
  Firebase still sends "your email was changed" to the old address; its template is drafted in `setup/firebase.md`.


## One address: www moves to ourjkadventures.com (2026-11-09)
Signing up for "email me when it's here" from `www.ourjkadventures.com/pup-club/doodle` failed with "we could not
do that just now". The POSTs that change things ("i'm interested", the email list, the account emails) only accept
requests from our own pages, and that check compared the exact address, so `www.` and the plain address counted as
two different sites. Cloudflare logged nothing, because a refusal isn't an error.
- **The check treats both as one site** (`server/same-site.js`, used by `interest.js`, `notify.js`, `account-emails.js`).
  Other websites are still refused.
- **Page visits to www move to the plain address** (a 301 in `_worker.js`), the one the sitemap, canonical links and
  emails already use. Sign-ins, saved bags and the "i'm interested" ticket are kept per address by the browser, so one
  address means nobody loses them by arriving through the other door. Only GET and HEAD move: a POST already on its
  way from an old www page is let through.
- **Never `/api/` (found the same day):** Cloudflare serves plain pages (`admin.html`, `about.html`, `shop.html`) straight
  from the files without running the worker, so those pages still open at www. Their data requests do reach the worker,
  and redirecting a GET there to the other address is one a browser refuses to follow (CORS): `/admin` said "we could
  not reach the server" and the about page's reels hid themselves. `/api/` is now answered at whichever address asked.
  Moving every www page visit needs Cloudflare's own redirect rule (`setup/cloudflare.md`, "www").

## "i'm interested" starts fresh once "it's here" goes out (2026-11-09)
After "it's here" was sent, the pin kept its tally and every browser still showed "you're interested.", but no one was
on the email list any more, so a pin switched off again looked like it had fans waiting who would never hear. The
owner chose a fresh start: once everyone waiting has the email (not while the day's limit leaves some waiting), the
pin's round ends. The tally goes to 0, its votes are deleted, and a round number on the tally goes up. Browsers
remember a tap as `slug@round`, so a tap from an earlier round no longer counts and the button reads "i'm interested!"
again. The last round's count is kept as `asked`, so `/admin` still says how many asked for it before it arrived.

## Refund email from the same doorbell (2026-11-09)
The owner wanted buyers told when a refund starts. Refunds are done in Square (dashboard or app), so the payment
webhook also listens for `refund.created` / `refund.updated` and sends "your refund is on its way" in the shared
letterhead (`server/refunds.js`). The refund is read fresh from Square (`GET /v2/refunds/{id}`), then its order, so the
amount and buyer never come from the message. Once per refund (Firestore `refund_mail_<mode>/{refund id}` and Resend's
idempotency key); turned-down refunds and booth sales send nothing. Square's own refund receipt still goes out; ours
says when the money should arrive ("within 5 to 10 business days, depending on your bank") and that they can reply.

## Apple Pay on Square's checkout page, no certificate (2026-11-09)
The owner asked for Apple Pay. Our "check out" button sends buyers to Square's own checkout page (a payment link),
so the payment link now asks for Apple Pay (`checkout_options.accepted_payment_methods.apple_pay`). Square's page sits
on Square's web address, which Square has already registered with Apple, so the website needs no domain-verification
file and no Apple certificate. The CSR (certificate signing request) Square offers is for Square's In-App Payments SDK
inside a native iPhone app, which we don't have; it isn't used. Building our own card form on our pages (Square's Web
Payments SDK) would need a domain file and a lot more code and testing, for the same Apple Pay button, so we didn't.
Google Pay, Cash App Pay and Afterpay are separate switches beside it and stay off until the owner asks.

## Order history on /admin, read from Square (2026-11-09)
The owner asked for an order history under "orders to ship", with the parts folding shut. Square already keeps every
order, so the history asks Square (`POST /v2/orders/search`: shipments marked completed, newest first, 20 a page with
Square's own cursor for "show older orders") instead of copying orders into Firestore. Like looking things up in the
post office's own logbook rather than keeping a second notebook that could drift. Firestore cost: one read of the
square links document per page opened (to name the pins our way), nothing written. It's read only when the fold is
opened, so the page costs nothing extra while it's shut. "to ship", "cards still to write" and "order history" are
`<details>` folds; which are open is kept in that browser (`jka_admin_order_groups`).

## "clear the count" for "i'm interested" (2026-11-09)
The doodle showed "1 person is interested" with no one on its email list, and the owner wanted it gone. A tally can only
fall when the same browser taps again, so `/admin` now has "clear the count" on each row with a tally
(`DELETE /api/admin/interest`). It reuses the fresh-start step from "it's here" (`closeRound`): count to 0, votes
deleted, round up by one so old taps are forgotten, but it doesn't record the count as "asked before it arrived". The
email list is left alone. Asks first; can't be undone.

## Pin requests: a suggestion jar on our own site (2026-11-09)
The owner asked for a way for buyers to ask for breeds we don't make, from the pup club board, leading to a pin request
page with a pin set drop-down. Like a suggestion jar on the craft fair table: anyone can drop a slip in, only the owner
reads them. The card sits under the board only while no pup is open (a pup's own page starts with it hidden). The page
posts to our own worker (`/api/pin-request`, `server/pin-requests.js`), not a form service, so there's no new company
seeing people's words and no new cost; it reuses Firestore, the owner alerts and the email checks we already have.
Name and email are optional, so asking costs nothing, and nothing is ever emailed to the person: a request is not a
promise. Spam guards without a puzzle to solve: requests only from our own pages, at most 5 a day per connection
(scrambled with the day, like the votes), and a hidden box robots fill in. The owner's alert stops at 10 a day so a
burst can't use up the day's emails. Requests aren't tied to "i'm interested": those tallies are for products that
exist in `products.json`, while a request is free text about one that doesn't yet. The drop-down offers the three pin
sets; boards weren't asked for.

## Our own checkout page, with Square's card form inside it (2026-11-09)
The owner asked for a checkout page on our site, laid out like a typical one (contact, delivery, shipping method,
payment, a tip, the order summary beside it), instead of handing buyers to Square's hosted page.
- **How:** Square's Web Payments SDK puts Square's own card box (and Apple Pay / Google Pay) inside `/checkout`. The
  card number goes straight to Square, which hands the page a one-time token; `/api/checkout/pay` makes the Square
  order (the same order as before: items, shipment, gift note, untaxed shipping line, Square's own tax) and charges
  the token for the order's own total. Like a bank's card terminal on our counter. The SDK is Square's, the company
  that already takes our payments, so no new company is involved; it loads only on the checkout page.
- **Prices stay on the server.** The order summary is `/api/checkout/quote`, which asks Square to work the order out
  (`orders/calculate`) without making it, so the tax shown is the tax charged.
- **The tip:** "no tip" is picked to start with; 5, 10 or 15 percent of the items (worked out on the server from
  Square's prices) or their own amount, up to $100. It goes on the payment as Square's `tip_money`, on top of the
  order. It adds, never subtracts, so it isn't a discount. The owner's words (2026-11-09): "support our
  adventure!" over "support us on our adventure to expand our collection and spread happiness and kindness one pin
  at a time." The heading keeps its exclamation mark, an exception to the headings rule, like "i'm interested!".
- **Left out on purpose:** the example's "discount code or gift card" box (no discounts, ever), the "email me with
  news and offers" tick (there's no newsletter, and it would be opt-out by default), PayPal and Shop Pay (Square
  doesn't offer them; Shop Pay is Shopify's), phone number and company name (not needed to ship a pin).
- **Apple Pay and Google Pay sit in the payment section**, not at the top as "express checkout": with our U.S.-only
  rule the address has to be checked first, and taking it from the wallet would skip that check. They use the
  address typed on the page.
- **One press, one charge:** the page sends an id for each "pay" press, kept while retrying after a dropped
  connection and replaced after a declined card; the server turns it into Square's idempotency keys, so a double
  press or a retry can't make a second order or charge twice.
- **Fallback:** without `SQUARE_APPLICATION_ID` the page collects the address the same way, then goes to Square's
  hosted page (`/api/checkout`, unchanged). The bag no longer has its own address step; the checkout page has it.
- Apple Pay on our own domain needs Apple's domain verification file (`setup/square.md`); until then the button is
  just not shown.

## A pin opens on the size that can be bought (2026-11-09)
Asked for by the owners: a pin with two sizes always opened on standard, so when standard was sold out and large wasn't,
the card read like the whole pin was sold out and a buyer could miss the large one. The size picked to start with is
now the first one that can be bought (`startSize` in `app.js`); when both can, it's still standard. When neither can,
standard, as before. The buyer can still pick the other size to see it's sold out.

## Google Pay and Apple Pay fill the payment in; the pay button charges it (2026-11-10)
The owners asked that a wallet tap not pay straight away. Tapping Google Pay or Apple Pay now opens the wallet's
sheet and keeps Square's one-time token on the page ("google pay (visa ending 1111) is ready. press pay below to
finish."), with "pay by card instead" beside it. The charge happens only when "pay $X with google pay" is pressed.
The wallet showed one total, so changing the bag, shipping or tip after the tap drops the token and asks for the
wallet again rather than charging a different amount than it showed. A token is used once: after any answer from
the server it's dropped too (a dropped connection keeps it, and the same pay press can't charge twice).
The tip section now sits above payment, so picking a tip comes before tapping a wallet and doesn't ask for it again.

## Two guards on paying: the total they saw, and a pay press that already went through (2026-11-10)
- **The total they saw:** the checkout page sends the total on screen (`expected_total_cents`). If Square's total
  for the order has changed since (a price changed mid-checkout), nothing is charged and the page shows the new
  total to confirm. The server still sets every price; this only stops a charge the buyer didn't see. An older page
  that doesn't send it is charged as before.
- **A tab closed mid-payment:** each pay press is remembered in the browser for half an hour (`jka_pay_attempt`),
  and the server notes each paid one in Firestore `checkout_attempts_<mode>/<press id>`: the Square order and the
  thank-you page, nothing about the buyer. Opening checkout again asks `/api/checkout/status` and, if it went
  through, goes to the thank-you page (which empties the bag). The same press can't charge twice either: the server
  checks its note before charging. Chosen over matching recent orders by email and items, which could block an
  honest second order and slows every payment. Covers the same browser only; a retry on another device isn't caught.

## Refunded orders on /admin (2026-11-10)
An order refunded before it shipped stayed in "orders to ship" (its shipment was still waiting), so it could be packed
by mistake, and the order history only listed shipped orders. Now an order refunded in full (refunds that Square
didn't turn down add up to its total or more; a refund can include the tip) leaves "to ship" and shows in "order
history" as "refunded · not shipped", or "refunded" if it had shipped. One partly refunded says "partly refunded" in
either list and stays in "to ship" until it goes out. Read from Square each time, as before: nothing new is kept.

## "Remove from history" hides an order on /admin; it stays in Square (2026-11-10)
The owner asked to delete orders from the order history (test orders, refunded ones). Square won't delete a paid
order: it's part of the sales and tax records. So "remove from history" hides it on `/admin` only, with an undo, and
"show removed orders" at the bottom of the history lists them with "put back in history". Firestore
`hidden_orders_<mode>/<square order id>` keeps only `createdAt`. Square's own reports still count the order; only a
sandbox order stays out of the real account entirely.

## "How did you hear about us?" at checkout, tagged on the Square order (2026-11-18)
The owner wants to look back at where buyers come from, to see which marketing works. The checkout page asks "how
did you hear about us?" with a required drop-down (friends & family, word of mouth, craft fairs (added 2026-12-13), peninsula humane society & spca, etsy, google,
instagram, facebook; the list is
`server/heard-from.js`, which the page reads through `/api/catalog`). The server refuses an order without one of
those answers. The answer goes on the Square order in two places: the order's metadata `heard_from` (the id, exact,
for counting with code; Square's dashboard doesn't show metadata) and the start of the payment note ("found us:
google"), which the dashboard shows on each payment. Not kept in Firestore: the Square order is the one record.
Chosen over Square customer groups, which would mean creating or matching a customer profile for every buyer.
Shown in lowercase on the site, like all customer copy. Only website orders carry it; booth sales don't ask.
The owner reads them on `/admin` in "where buyers come from" (`server/heard-report.js`): read from Square each time,
like the order history, so there is no second copy to drift. Money is what the buyer paid in all, less refunds, so it
matches Square's own totals for those orders; one refunded in full is left out. A CSV download (one row per order)
is there for anything the card doesn't show, rather than building more charts.

## The Meta Pixel, behind a cookie note (2026-11-20)
The owner wants to run Instagram and Facebook ads and show pins again to people who've visited. This is the
"decision and a cookie notice" the 2026-10 accounts entry said tracking would need. What was chosen:
- **Ask first.** Nothing loads from Meta and the server tells Meta nothing until "sure" on a small note at the bottom
  of the page (`site/assets/pixel.js`). The answer is kept in the browser (`jka_cookie_choice`), "cookie choices" in
  every footer changes it, and a "no" clears Meta's cookies and reloads. A browser's Global Privacy Control signal
  counts as "no" without asking (California treats it as an opt-out, and we're a California shop). Stricter than
  U.S. law asks for a shop our size, but it matches how the rest of the site treats people's details.
- **Both the Pixel and the Conversions API** (`server/meta.js`), with one `event_id` per event so Meta counts once.
  Purchase is sent by the server from `/api/checkout/pay` the moment the card is charged, not from the Square
  webhook: at pay time the server still has the buyer's connection, browser and consent, and a closed tab can't lose
  it. The thank-you page fires the browser's twin from a note in sessionStorage.
- **Little goes to Meta.** Page addresses, our product keys, order value, the connection's address and browser name,
  Meta's own cookie values, and with an order the buyer's email as a SHA-256 hash. No name, address or gift note.
  The Pixel's "automatic" reading of buttons and page details is switched off (`autoConfig`).
- **Never on `/admin`, sign-in or account pages**: some of those addresses carry one-time codes.
- **Prices stay the server's.** The browser's values are only for Meta's report; the server looks its own up.
- **The pixel's number in one file** (`site/assets/pixel-id.js`), read by the browser and bundled into the worker.
  Not through `/api/catalog`, so PageView doesn't wait on Square. The key is the Cloudflare secret `META_CAPI_TOKEN`.
- Purchase's value is the order's total without the tip. PageView isn't passed on by the server (it would mean a
  worker call per page view for little gain). The privacy page's "we do not run advertising trackers" line is gone,
  replaced by a section that says all this.

## The Meta Pixel is on unless turned off (2026-11-21)
The owner asked for the Pixel to run by default with a way to turn it off, in place of asking first: with ask-first,
only people who pressed "sure" were counted, and most visitors never answer a cookie note. Now the Pixel and the
server's events run for everyone except a visitor who pressed "turn it off" (the note on a first visit, or "cookie
choices" in any footer) or whose browser sends Global Privacy Control, which still counts as off without asking.
The note is a notice now: "okay" or "turn it off". Its words are short and don't mention ads, at the owner's
request; the privacy page it links to says plainly that this is Meta and what for. This is the usual U.S. way
(notice and opt-out), and we only ship to the U.S. Worth knowing: the EU and UK ask for a yes first, so if the shop
ever sells or advertises there, go back to ask-first for those visitors. Still never on `/admin`, sign-in or account
pages.

## Code cards: the only way to earn a charge (2026-11-28)
The owner asked for the Collector's Path to run on code cards: a card with its own code goes out with every pin,
and registering it puts the pin in the buyer's collection and adds one to their path. This replaces the
2026-10-25 plan (a hidden code plus a serial sticker the owner scanned while packing web orders).
- **The card is the only way, on every channel.** Nothing is counted from an order, so a pin can't count twice and
  there's no packing tool, serial sticker or booth mode to build or to remember to use. The cost: someone who buys
  on our own site types a code like everyone else.
- **A card only goes out with a pin.** A card handed out alone would be a charge for no purchase, which
  `pricing-and-loyalty.md` rules out. Keep cards out of sight on a booth table: a visible code can be photographed.
- **8 characters, the first three for the pin** (AUS, COR, GOL ..., `code` in `products.json`), so the page can say
  "an aussie pin!" as it's typed. The other five are random from 28 characters: no vowels (a printed card can't
  spell a word by accident) and no 0, 1 or L (they look like other characters). About 17 million per pin. With 500
  aussie cards out, a random guess hits about 1 time in 34,000, and an account gets 10 wrong guesses an hour.
- **The QR code opens `/register?code=...`** with the code in the box, and the code is printed too. The page takes
  it out of the address straight away, and the Meta Pixel never loads there.
- **Codes are stored as they are, not hashed** (the old spec said hashed). The owner needs to download a batch
  again if the printer loses the file, and with five random characters a hash could be undone by trying them all,
  so it would only have looked safer. Firestore is server only either way.
- **One lock per card.** Registering is a single all-or-nothing write that makes `code_claims/<code>`; Firestore
  refuses to make it twice, so two people pressing at the same moment can't both win.
- **Confirmed email first**, as accounts always planned: an unconfirmed address could be anyone's. Google sign-ins
  are confirmed already, so that's the quickest way through at a craft fair.
- **The collection and the count are separate.** Registered pins are kept for good (`users/<uid>/collection`); the
  count toward 10 starts over after a free pin.
- **Not one list per Square mode**, unlike the shop's other lists: cards are printed, real things and have nothing
  to do with Square. A card made while practising is real too; cancel it on `/admin` if it shouldn't work.
- **Deleting an account** takes its pins with it, and the cards stay used.
- **No QR pictures from us yet.** The download has the link each QR code should open; card printers and tools like
  Canva turn a column of links into QR codes. Making the pictures ourselves would mean a new library, so it waits
  until the owner asks.

## My collection: a pin board you arrange yourself (2026-11-28)
The owner asked for a "my collection" page where each registered pin appears on a virtual pin board the collector
builds by moving and turning pins, with the Collector's Path as part of the same page.
- **A tray, then the board.** A new pin waits under the board and a tap puts it up, so nothing lands on top of an
  arrangement someone made. Taking a pin down only moves it back to the tray: a pin never leaves a collection.
- **Places are kept as shares of a square board**, not pixels, so one arrangement fits a phone and a desk.
- **Three ways to do everything**: drag (mouse or finger), buttons under the board, and the keyboard. The round
  handle turns freely and settles dead straight when it's nearly straight.
- **No new library.** Dragging is the browser's own pointer events, about 250 lines in `assets/collection.js`.
- **The server only moves pins that are already yours.** The board's save can't add a pin, remove one or touch the
  count: those only ever change when a code card is registered.
- **Dark felt**, like the pup club board, so the pins look the way they do in the shop.
- **The path's words name the rewards** (a first look at new pins, a little extra with an order, a pin on us with
  an order) with no dates and nothing that runs out. Until stage 3 they aren't automatic.
- Not done: sharing a board with other people, more than one board, or board backgrounds. Worth asking the owner.

## The rewards at 3, 6 and 10 (2026-11-28)
- **Worked out from the count, every time.** An account's rewards are re-derived whenever a card is registered or
  the collection is opened, like checking a punch card against its own punches. Nothing can drift, and a hiccup
  mid-registration puts itself right on the next visit.
- **The pin on us is a line with no price, not a discount.** It goes on the Square order as its own typed line
  ("collector's path pin: corgi pin", $0) beside the paid lines. No Square discount is used and no pin's price is
  ever marked down, so "no discounts, ever" holds in Square's reports too. The cost: Square can't lower the stock
  count for a typed line, so the line's note asks the owner to take one off by hand.
- **Picked at checkout, not in the bag.** The checkout page already knows who is signed in; the bag doesn't load
  the sign-in code. One drop-down, shown only to a collector with ten.
- **Only on our own card form.** Square's hosted page (the fallback) takes the money later, on Square's site, and
  we'd have no sure moment to count the pin as used. It refuses an order that asks for one.
- **Used only once the order is paid, and one pay press at a time.** A small hold note in the account stops two
  tabs both getting one; a declined card lets go of it. If the count can't be written after a payment, the
  collector keeps their pin: a mistake in their favour, never against them.
- **The count stops at ten, and the pin on us is used once (owner, 2026-11-28).** First built as "ten come off
  and extras carry over"; the owner asked to keep it at a maximum of 10 with no reset until they've thought
  through how a second time round should work. So a pin registered after ten joins the collection but not the
  count, and using the pin on us marks it used and leaves the count at 10.
- **A free pin never earns a step.** Its card comes from a "pins on us" batch: it joins the collection, the count
  doesn't move.
- **The 6-pin extra waits for a signed-in order.** It's flagged on the Square order through the account id the
  checkout already puts there. A collector who checks out signed out isn't recognised, by design: we never match
  people up by email behind their back.
- **Collectors first is a switch per pin (owner, 2026-11-28).** On, the pin is for sale only to accounts with a
  first look; everyone else sees it, with its price, and "with our collectors first. it'll be in the shop for
  everyone soon." Like opening the booth half an hour early for the regulars. The owner turns it off by hand:
  no timer, so there's no countdown on the page and nothing to forget about in code. The server refuses the
  order from anyone else; the page only decides what to offer. The page asks who's looking only when such a pin
  exists and the visitor is signed in, so ordinary visits don't load the sign-in code. Pins only, and no price
  goes to search engines while it's on.
- **Stock for a pin on us stays manual (owner, 2026-11-28).**

## Large pins are numbered out of 50 (2026-11-28)
The owner asked for the code cards of the large pins to also say which pin out of 50 each one is. Standard pins
aren't numbered.
- **The number lives on the card's record, not in the code.** Codes stay 8 characters, so nothing changes for
  typing or for cards already printed, and a number can't be guessed from a code or the other way round.
- **Numbers are handed out in order, by themselves.** A batch takes the lowest numbers that have no working card.
  No box to type a starting number into, so there's nothing to get wrong; the batch says which numbers it got.
- **One working card per number.** A small note per number that Firestore refuses to make twice. A lost card is
  cancelled, which frees its number, and the next card made picks it up.
- **Which sizes are numbered, and out of how many, is in `products.json`** (`"numbered": { "large": 50 }`), so a
  new numbered pin needs no code change.
- **Cards for pins on us are numbered too** when the pin is: every large pin has a number, however it was given.

## A batch of code cards can be removed (2026-11-28)
The owner asked for a way to delete a set of codes: a batch made by mistake, or for practice, stayed in the list
for good. "remove this batch" deletes every card in it that nobody has registered, so those codes stop working and
their numbers (on numbered pins) are free again. A registered card is never deleted, whatever is pressed: the pin
is in someone's collection and their step is counted, and taking that back would break a promise. So a batch with
registered cards shrinks to just those. Really deleted, not hidden: a removed code typed in later is simply "we
couldn't find that code". There's no undo, so the button asks first and says how many cards will stop working.

## Groups for the admin menu (2026-11-28)
The admin menu had grown to thirteen pages in one bar. The owner asked to sort them into groups they make
themselves, each with a name and an icon from a set of 20, by dragging pages in, with the groups bar above the
pages bar.
- **A groups bar above the pages bar.** "all" first, then the owner's groups. Picking one shows only its pages;
  the bar isn't there at all until a group exists. Like folders on a phone's home screen.
- **Made and changed in rearrange mode** (the arrows icon that was already there): "+ new group", tap a group to
  rename it or change its icon, "remove this group". One place to learn, and nothing changes by accident in
  everyday use.
- **Drag a page onto a group, or use the drop-down.** Dragging with a finger is fiddly and a keyboard can't drag,
  so picking a page also offers "put it in: ...". Dropping a page on "all" takes it out of its group.
- **A page is in one group at most**, and ungrouped pages still show under "all". Up to 8 groups.
- **Icons are Lucide's** (ISC licence), 20 of them copied into `site/assets/admin-menu.js` as plain drawings.
  Nothing is loaded from Lucide when the page runs, so it's no new dependency to keep up with.
- **Kept with the owner's account** (`admin_menus/<uid>` in Firestore, `/api/admin/menu`), at the owner's ask, so a
  phone and a laptop show the same groups. Each owner email has its own. A copy in the browser
  (`jka_admin_menu_groups`) draws the bar at once while the server answers, and the account's copy wins when it
  arrives. Which group is open, and the order of the pages, are still per browser.
- Whatever is read back, from the browser or the server, is checked before use (`cleanGroups`, and `tidyGroups`
  on the server before it's saved): names are only ever shown as
  text, and an icon is only ever one of ours.

## The cards in a batch, as a table that keeps itself up to date (2026-11-28)
The owner was opening the downloaded spreadsheet to see which codes exist, and asked for the table on the site,
showing whether each code has been registered as it happens.
- **Each batch opens into a table** ("see the cards"): code, pin, size and status first, the way the spreadsheet
  has them, then the pin's number for large pins, the day it was registered and by which email.
- **Up to date without pressing anything, cheaply.** Reading every card every few seconds would use up Firestore's
  free daily reads within hours for a 200-card batch. So an open table asks only for the batch's tally (one small
  read every 8 seconds, like glancing at a turnstile's counter) and reads the cards again only when that number
  has moved. It stops asking when the table is closed or the tab is in the background. A registration shows
  within about 8 seconds.
- **Not a live connection.** Firestore can push changes to a browser, but our rules let no browser read it, and
  that's worth more than shaving a few seconds off.
- The download stays: it's still what goes to the card printer.

## No separate cards for pins on us (2026-11-28)
The owner asked whether the "these go with pins on us" tick box on a batch was needed. It isn't, for now. It made
cards that join a collection without adding a step, so that a free pin never earns one. But a pin on us only goes
to someone already at 10, and the count stops at 10, so an ordinary card does the same thing by itself. The tick
box is gone from `/admin`; one kind of card, nothing to remember when packing. The server still understands a card
marked this way. **If the path ever starts again after ten, come back to this:** an ordinary card packed with a
free pin would then count toward the next round, which `pricing-and-loyalty.md` says it shouldn't.

## The owner can un-register a card (2026-11-28)
Asked for by the owner, as a button on the cards table: a card registered by mistake, by the wrong person, or
during testing had no way back.
- **It undoes the registration fully.** The pin leaves that account's collection and pin board, the card is "not
  registered" again and works for whoever has it.
- **The count is recounted, not just lowered by one.** While the path stops at ten and never starts again, someone's
  count is simply how many counting pins they have, up to ten. Recounting from the pins they still have can't go
  wrong the way "take one off" can (someone with eleven pins is still at ten after losing one).
- **Rewards already given aren't taken back.** A first look and a little extra stay; a pin on us already sent stays
  sent. One that was only waiting stops waiting if they fall below ten.
- **Owner only, and it asks first**, naming the code and the account. Nothing is emailed to the collector: if it's
  their pin and they'll notice, the owner should tell them.
- **If the path ever starts again after ten, recounting has to change** with it: the count would no longer equal
  the number of pins.

## "Shipped": which cards are out in the world (2026-11-29)
The owner asked for a way to mark, in the cards table, that a code has been given to a buyer and is waiting to be
registered. Until now a card was either "not registered" or "registered", so a card in the drawer and a card in a
buyer's hands looked the same.
- **A tick box per card**, set by the owner when the card goes out with a pin. Like ticking a name off a guest
  list: a note for the owner, nothing more. The card works exactly the same ticked or not, so forgetting to tick
  one harms nobody.
- **Three states to read at a glance:** not registered (still here), shipped and not registered (out, waiting),
  registered. A registered card shows "yes" under shipped, since it plainly went out.
- **Not tied to "orders to ship".** Cards also go out at fairs, where there's no order, and the site doesn't know
  which card went in which parcel. Ticking by hand is the honest version; linking a card to an order would mean
  scanning or typing codes while packing, which the owner chose not to do (2026-11-28).
- **Removing a batch says so** when some of its cards are marked shipped: those are the ones a buyer would be
  holding when they stop working.
- Also this day: the "my collection" card came off the account page, since the collector's path row there now has
  its own "see my collection" button.

## The owner can choose a card's code (2026-11-29)
The owner asked for the large aussie's card 9 of 50 to have the code AUS9RRRB. Codes are drawn at random, and the
owner's data can't be changed from outside the site, so the table got a "change code" button instead: it does this
one and any later ones, with no developer needed.
- **Same rules as a drawn code.** Eight characters, the pin's own three letters first (so the register page still
  says "an aussie pin!"), then five from the usual set: no vowels, no 0, 1 or L. A code someone made up that breaks
  those would be easy to mistype from a printed card.
- **The card stays the same card**: pin, size, batch, number and shipped note carry over. Only the label changes.
- **Not once it's registered.** The code is by then in someone's collection under its old name.
- **A chosen code is easier to guess than a drawn one** if it follows a pattern (AUS22222, say). Fine for the odd
  card; not a way to make whole batches.

## Pins on the board shine, in their own metal (2026-11-29)
The owner asked for the virtual pins to catch the light now and then, silver or gold to match each pin's plating,
and for a large pin to show which of the 50 it is when pointed at.
- **A sweep of light, cut to the pin's shape.** The pin's own picture is used as a stencil for the light, so
  nothing glints outside its outline and no new pictures are needed. Plain CSS, no library.
- **Occasional, and out of step.** Each pin sweeps once every 6 to 11 seconds on its own clock, so a full board
  twinkles instead of flashing all at once. Nothing moves for anyone who has asked their device for less motion.
- **Plating is a fact about the pin**, kept in `products.json` (`"plating": "gold"`), and read from each pin's 3D
  model: its metal parts are named `gold_...` or `silver_...`. A test checks the two agree, so a new model with a
  different metal can't slip by. Silver is assumed for a pin with neither (the three with no model yet).
- **The number tag** ("7 of 50") pops up under a numbered pin on hover, and also when it's picked or reached by
  keyboard, since a phone has no hover. It sits under the pin because the turn handle sits above.


## The bay area board goes on sale, with add-ons priced in Square (2026-12-07)
The owner asked for the board to be for sale at $70, with a frame (white, black or brown, $35) and names ($15) or
names and emojis ($30, drawn from a photo of up to three people or pets).
- **Add-on prices are Square modifiers, not numbers in the repo.** Prices only ever come from Square, so the frame
  and names are modifier sets on the board's Square item, read by name. Like the buttons for extras on a coffee
  shop's till: the till knows what oat milk costs, the menu board just lists it. The order points at the modifier,
  so Square prices it, taxes it, and shows it on the order and the receipt. `products.json` only says which choices
  there are and what to call them (`addons`).
- **A choice missing from Square isn't offered.** The shop fails closed, here as everywhere.
- **Names ride on the order line's note**, up to 80 letters, checked on the server. A names choice can't be bought
  without names.
- **The emoji photo comes later, by email.** The page says we'll email for it; the payment note reminds the owner.
  No upload on the checkout page: it would mean storing people's family photos for a step that is easier to do by
  hand, one order at a time.
- **In the bag, a board with choices is a line of its own**, its choices and names written after the key
  ("bay-area-pin-board|custom.names,frame.brown|justin"). Two boards with different names are two lines, both
  counted against the board's one stock count.
- **Never a discount**: the add-ons only add.

## The hometown series and chinese zodiac step off the home and shop pages (2026-12-07)
They're not ready, so the owner asked to hide them for now. The home page shows the pup club and the pin boards
side by side, and the shop's pins card is just the pup club. Their own pages still exist at their addresses (and in
the sitemap), and the pin request page still lists them as sets, so nothing breaks; bring the cards back when one
is ready.

## Boards ship free; shipping is for the pins (2026-12-07)
The owner said the board's $70 already includes the $10 Printful charges to ship it, and Printful sends it straight
to the buyer. So a board's shipping is in its price, not on top.
- **Only boards in the order: no shipping line, and no speed to pick.** The speed choices are ours (USPS, from the
  booth); Printful sends the board its own way, so offering "express" for it would be a promise we can't keep.
- **A board and pins: the pins pay their own shipping**, as if the board weren't there, and $40 of pins still gets
  free ground. This replaces the earlier rule that a board in the order always paid for ground and kept the pins
  from free ground (2026-11-08), which was a stand-in until the board had real shipping costs.
- **The buyer is told the board ships on its own**, so two parcels arriving apart is no surprise.
- Not a discount: the board's price is what it is, and its shipping is part of it.

## Emoji photos can be added on the board's page (2026-12-07)
The owner asked for buyers to upload their photos for the emojis on the site, instead of only by email (this changes
the "the emoji photo comes later, by email" point from earlier today).
- **Optional, with email as the backup** (the owner's choice). Nobody is stuck if a photo won't go up or they don't
  have one ready; we email them as before.
- **Up to three per board, the same care as review photos**: shrunk to a JPEG on the buyer's device (where it was
  taken and the camera's other notes left out), checked and cleaned again on the server, kept in the private R2
  bucket under `emoji/`. Only the owner sees them, on `/admin`.
- **Sent as soon as they're picked, clipped to the order at checkout.** Like a photo handed over the counter in an
  envelope with a long random number: the bag keeps only the numbers, and the server checks each is one of ours and
  not on another order. The Square order lists them in its metadata, so `/admin` shows them with the order.
- **Kept until the owner deletes them** (their choice, over "30 days after shipping" or "deleted at shipping"), with
  a "delete these photos" button per order. Photos no order took are cleared after two days, a few at a time on
  later uploads and when `/admin` opens its orders: no scheduled job needed.
- **A few uploads a day per connection (15)**, only while the shop is open, so the bucket can't be used as free
  storage. The privacy page says what's kept and for how long.

## "It's here" keeps the address, marked emailed (2026-12-10)
The owner asked to keep the "email me when it's here" addresses after the email goes out, to have a record of
everyone who was interested. Before, sending "it's here" threw each slip away.
- **Kept, stamped with when it was sent** (`sentAt` on `notify_<mode>/*`). Like keeping the sign-up sheet at the
  counter and ticking each name once they've been called, instead of tearing the sheet up. `/admin` shows them as
  "emailed dec 9" beside the ones still waiting, and "copy the addresses" copies everyone.
- **Never emailed twice for the same arrival.** Send only goes to slips without `sentAt`; undoing a remove keeps it.
- **Asking again starts a new wait.** If a pin goes away and someone signs up for it again, their slip goes back to
  waiting, so the next "it's here" reaches them.
- **The stop link still removes the address from every list**, emailed or not: they asked us to forget them.
- **Only used for "it's here"**, as the privacy page now says. Using these addresses for anything else (a newsletter,
  say) would need the privacy page changed first, and is the owner's call.

## The Collector's Path becomes a map, and the milestones say "something special" (2026-12-10)
The owner wanted the path on my collection to feel like a journey, and isn't sure yet what to offer at 3, 6 and 10.
- **A map, not a list.** A pen-drawn map in a little window (ink lines, no colour, no words on it), with a dotted
  path and ten stops. Each registered pin lands on the next stop, like a stamp in the next box of a passport; the
  milestones get a gold marker with a crown. It can be dragged and zoomed like a map on a phone. Mocked up first
  (`docs/mockups/collectors-path-map.html`) and shaped with the owner over several rounds.
- **The order is the order registered**, counting only pins that earned a step (a pin on us and pins past ten are
  left off), so the stops always match the count the server keeps.
- **Words only, for now.** Every customer-facing mention of what 3, 6 and 10 bring now says "something special.
  we're still working out what it'll be." (my collection, and the line after registering a pin). The rewards
  themselves keep running as before (a first look, the extra at 6, a pin on us at 10 at checkout), so nobody loses
  what they've earned; the owner chose this over switching them off. Turning them off, or naming new ones, is a
  later change.
- **No new colours, fonts or files from elsewhere.** The map is drawn in the site's own tokens, inline in
  `path-map.js`.

## Ground $6, free from $35 of pins (2026-12-13)
The owner asked for ground shipping at $6 (was $7) and free ground once the pins come to $35 (was $40). Both live in
`products.json` (`cents` and `free_over_cents` on ground), so the bag, checkout and the server all follow from that
one line. The rest of the 2026-11-08 shipping rules stand: pins only count toward it, at Square's prices; boards
still ship in their own price; priority and express still cost. Still a standing shipping policy, not a discount.

## The owner picks the home page's reviews (2026-12-13)
The owner noticed the oldest review drop off "kind words." once a seventh came in, and asked to choose which ones
show instead.
- **A tick per approved review on `/admin`, up to six** (the section's three-by-two grid). Once any are ticked, the
  home page shows only those; with none ticked it falls back to the six newest 4 and 5 star reviews with words, so
  the section is never empty by accident.
- **Words required.** A stars-only review has nothing to show in a card.
- **An edit drops the tick.** The owner picked those words; changed words go back for approval and need picking again.
- **Fine under the FTC's review rule**: every approved review still shows on its pin and counts in its average.
  The home page is a selection and doesn't claim to be all of them.

## Clean lines, no hand-drawn wobble (2026-12-14)
The owner asked to drop the hand-drawn look. Cards and tags used an SVG "roughen" filter (`#jka-rough`,
`#jka-rough-fine`, in every page) that bent their edges. It's gone, from the styles and the pages. Every `.card` now
has the clean look most cards already had through `.card clean`: a thin soft edge, a light shadow, rounded corners.

## A "new" bubble on the pup club board, set by hand (2026-12-15)
The owner wanted the pup club board to show at a glance which pins are new. Chosen: a small honey "new" bubble on
the corner of a pin, only on pins the owner switches to "new" on `/admin` (`settings/new_<square mode>`,
`POST /api/admin/new`, pins only). It shows only while the pin is in the shop (available, or on pre-order with its
date): the catalog sends `new: true` then. Screen readers hear "goldie pin, new, $12". Every other pin has no mark.
Considered and dropped after mockups (`docs/mockups/pup-board-status.html`): badges for pre-order, sold out,
collectors first and not in the shop yet, with a key above the board, and faded pins for ones not in the shop yet.
The owner preferred a calmer board with one mark, and the pin's own panel already says the rest in words. A switch
rather than a "new until" date: the owner chose to turn it off by hand. No glow, pulse or countdown (no urgency).

## Visitor counts drawn on /admin, read from Cloudflare (2026-12-15)
The owner wanted the Web Analytics numbers on the analytics page instead of only a link.
- **Cloudflare's dashboard can't be embedded** (it refuses to sit inside another site), so the server asks Cloudflare's
  GraphQL Analytics API for totals and `/admin` draws them in our own look (`server/visitors.js`).
- **A read-only key** (`CF_ANALYTICS_TOKEN`, Account Analytics: Read, a Cloudflare secret): it can't change anything.
  Owner only, like every `/api/admin` route. Only totals come back: no visitor is ever identified.
- **7 and 30 days**, bots left out, answers kept ten minutes so `/admin` doesn't ask Cloudflare on every look.
  Longer periods can be added if wanted; Cloudflare limits how far one question can reach.
- **The site is picked by our address** (`requestHost`), or by Web Analytics' site tag when `CF_WEB_ANALYTICS_SITE_TAG`
  is set. Free, no new service, nothing added to the public pages.

## Finding and choosing a pin (2026-12-16)
The owner asked to make it easier to find, choose and buy a pin. Phase 1 of four:
- **Labels on the pup club board.** Name and price (or "pre-order", "coming soon", "sold out") under each pup, the
  board's frame, 4x4 layout and order unchanged. At 375px each square is about 74px wide; at 16px the labels fit by
  wrapping long names ("german / shepherd") to two lines, so the board grows taller but keeps its grid. Prices show
  only the sizes in stock (the pomeranian reads $15 while its standard size is sold out). No "collectors first" label
  (the owner's choice for now); such a pin shows its price. Nothing but the name while the shop is closed.
- **A pin grid at the top of the shop**, every pup club pin in the board's order (the owner asked for all of them, not
  only those in stock). Two-size pins start with no size picked: the buyer picks first.
- **The pin page fits "add to bag" on a laptop screen (1280x800).** The big heading is hidden from view but kept for
  search engines and screen readers, and the pup's story moved below the button. The december giving band became one
  line ("20% of this pin goes to ..."), under the button.
- **The bag opens after "add to bag"** and shows how far the pins are from free ground shipping. This replaces the
  earlier rule of saying the free shipping line once with no "add $X more" countdown (2026-11): the owner chose to show
  it. Kept calm: "$11 more in pins and ground shipping is free.", a thin gray bar, no timer or flashing. Up to three
  in-stock pins not in the bag are suggested with a quick add.
- **Escape closes only the bag**, not the pup card under it (it used to close both).

## Shop categories as tabs, one page each (2026-12-16)
The owner asked for a category switch at the top of the shop and its pages: "pup club pins", "pup club stickers" and
"pin boards", joined in one rounded bar, each with a small icon, the chosen one loading its page underneath. This
replaced the grid of pins added to the shop page earlier the same day.
- **Separate pages, not one page that swaps its middle.** Each tab is a plain link to its own address, with the tabs
  copied into each page, so search engines can find and list every category. A test keeps the copies alike. The
  page fades across with the tabs held still (cross-document view transitions, built into browsers; no library), so
  it still feels like switching tabs.
- **/shop opens on pup club pins** (the owner's choice): the same page as /pup-club, which it names as the main copy
  (canonical), so the two don't compete in search. /shop leaves the sitemap.
- **Stickers have their own page already.** None are in Square or `products.json` yet, so the page says they're on
  their way, makes no product claims, and is noindex until there are stickers to sell.
- **The featured carousel is resting**, not removed: `SHOW_FEATURED` in `app.js` brings it back.
- **Tab names are lowercase**, like all the shop's words (brand voice).

## Pin card: size, clasp, shipping, real photo first, borrowed reviews (2026-12-16)
Part 2 of making a pin easier to choose (the owner's request).
- **Facts under the button, not above it,** so "add to bag" stays in view on a 1280x800 screen: the size across with
  the locking clasp, and the ground shipping line. Sizes live in `products.json` (a product fact, not a price); the
  shipping words are read from the shipping choices, so they follow any change there.
- **Our own photo first.** The first photo the owner uploaded for the pin (their order on `/admin`) leads the card,
  with the drawing a tap away in the corner. The board keeps its drawings: it's the pack at a glance.
- **Reviews of other pins on a pin with none**, always saying which pin they're about, and never counted in that
  pin's stars or its Google product card (which would be misleading, and against Google's review rules). They come
  from the same list as the home page's "kind words", so the owner already controls which ones show.
- **No review form on pins that aren't out yet** (coming soon or pre-order): nobody can have worn one.
- **Shipping and returns page held back** by the owner, to be done on its own.

## Pup club stickers (2026-12-16)
The owner set up 17 sticker 3-packs in Square ($5 each): one per pup club pin and a mix & match pack.
- **Shipping: like pins.** Stickers pay the same shipping choices and count toward free ground at $35 (the owner's
  choice). A bag of only stickers pays shipping, unlike a bag of only boards.
- **Mix & match: three "pick a pup" boxes**, any of the sixteen, repeats fine. They work like the board's add-ons in
  the bag and at checkout, but cost nothing and have no Square modifier behind them: the picks go on the order line
  as a note, which "orders to ship" shows. Considered: a Square modifier list of sixteen pups, three times over; it
  would need setting up in Square by hand and kept in step with the pups, for no gain.
- **Pictures: the pin drawings for now**, and the page says the pictures are drawings with photos to come. The mix
  pack shows three pups together.
- **Live when in stock**, like pins: linked on `/admin` and in stock means buyable. The page is in the sitemap.
- **No code cards, reviews or giving** for stickers: code cards go with pins only (the Collector's Path counts pins),
  reviews are per pin, and the december giving is for pup club pins.

## Home button, cookie buttons and the phone header (2026-12-16)
Part 3 of making a pin easier to find and buy (the owner's request).
- **Home: one solid red button, "find your pup"**, straight to the pup club rather than the shop's front, and the line
  under the title is now "enamel pins of the dogs you love".
- **Cookie note: "okay" and "turn it off" look the same**, both quiet. A red "okay" beside a plain "turn it off"
  nudged people towards yes; both choices stay.
- **Phone header in one row**: logo, a "menu" button and the bag, about 67px instead of 188px, so the first row of
  pups shows on the pup club page's first screen at 375x667. A word ("menu") beside the icon, not the icon alone,
  so it's clear what it does. Built by the script: without it the page keeps the old stacked header, which works.

## "ready to ship" and "only 3 left" (2026-12-16)
The owner asked for "ready to ship." when more than 5 of a pin are left and "only 3 left." at 5 or fewer, in place of
the plain "N in stock." the site used before (2026-10: same words at any number, to avoid urgency). The owner chose
these words knowing "only" leans towards urgency; it stays a plain fact, with no timer, colour or "selling fast".
Stickers use the same words. The board keeps "N in stock." for now: it's made to order, and the owner will decide its
words separately.

## "how did you hear about us?": new choices, just before payment (2026-12-16)
The owner's new list and order: social media, google or ai search, etsy, craft fair or market, peninsula humane
society & spca, word of mouth, i've bought from you before, and somewhere else (with a required "tell us where" box).
- **Asked just before payment**, after shipping and the tip, rather than beside the email at the top: the start of
  checkout asks only for what's needed to send the order.
- **Ids kept where the meaning holds**, so the report adds up old and new orders together: google (now "google or ai
  search"), craft-fairs ("craft fair or market"), word-of-mouth, spca, etsy. New ids for new meanings: social-media,
  bought-before, somewhere-else.
- **Older answers stay readable**: friends & family, instagram and facebook aren't offered or accepted any more, but
  orders that have them still show those names in "where buyers come from", marked as an older choice. Instagram and
  facebook were not folded into "social media", so the numbers before and after the change aren't mixed up.
- **"somewhere else" keeps their words** on the Square order (metadata, at most 100 letters, cleaned) and in the payment
  note, the report's rows and its spreadsheet.

## Sold-out sizes and "tell me when it's back" (2026-12-16)
The owner asked for sold-out sizes to be grayed out and labelled before anyone taps them, with an email signup used
only for that notice.
- **A list of its own** (`restock_<mode>`), per size, not the "email me when it's here" list: that one is per product
  and for products not in the shop yet; mixing them would email the wrong people. The same scrambled id (`who`) as
  the other list, so one stop link clears both.
- **Sent by the owner, not automatically.** Sending the moment stock appears would need a scheduled check or a
  Square inventory webhook, more to go wrong for little gain. The owner presses send once the size is restocked,
  like "it's here"; the server refuses while it's still sold out or the shop is closed.
- **Only while sold out**: the server refuses a sign-up for a size on the shelf (it can just be bought).
- **Privacy page**: a paragraph on what's kept and that it's used for that one email only.

## Previews of each branch, on Square's sandbox (2026-12-16)
The owner wanted to see a pull request before it goes live. Cloudflare Worker Previews give each branch its own
address, built on every push and linked on the pull request; `main` stays the only thing that deploys live.
- **Square is always the sandbox on a preview** (`SQUARE_ENV` in the `previews` block, not left to a secret), so a
  preview can't take real money or move real stock, even if the wrong token were pasted (it would just fail).
- **No email, Meta or Instagram keys for previews**: nothing real is sent from a test copy.
- **Firebase, the reels drawer and the photo bucket are the live ones.** A separate Firebase project would make
  previews fully safe to click around in `/admin`, but it means a second project to keep in step (sign-in, rules,
  service account). For now the owner is told to browse and test-buy on previews, not to change things there. Worth
  revisiting if previews get used for more than looking.
- Considered: merging and checking the live site (real customers see it at once), and local runs with Wrangler (needs
  Node and the keys on the owner's computer).

## Manrope for reading text on /admin, Garamond for its headings (2026-12-16)
The owner asked for a sleeker, more modern font on the owner's page, with headings still in the shop's Garamond and
buttons and menus allowed to stay serif.
- **Admin only.** Customers never see `/admin`, so the brand rule (all Garamond) still holds on every customer page.
- **Manrope, kept in our own site** (`site/assets/fonts/manrope-latin.woff2`, 25 KB, the latin letters only, SIL Open
  Font Licence beside it), not loaded from Google. Inter came first, but the owner found it too thick; Manrope has
  thinner strokes and still reads clearly: no new outside service, and the browser only fetches it on `/admin`.
  If it can't load, the device's own modern font (`system-ui`) stands in.
- **Garamond stays** on headings, fold titles, table headings, buttons, drop-downs and the menu.
- **Sized to sit level**: Manrope looks bigger than Garamond at the same size, so its text is scaled down a little
  with `font-size-adjust`, rather than changing every font size in the admin styles.

## Ground $4.99, and prices that end in .99 (2026-12-21)
The owner asked for ground shipping at $4.99 (was $6), the same as on Etsy. It's one number in `products.json`
(`cents` on ground), so the bag, checkout and the server all follow. Free ground at $35, priority and express stay.
- **Product prices moved in Square the same day**: standard pins $11.99, large pins $14.99, sticker 3-packs $4.99. The
  site reads them from Square, so nothing changed here but "pins from $11.99", typed on the home, shop and pup club pages.
- **Three standard pins still reach free ground** ($35.97).
- Plain new prices, not a sale: no "was" price anywhere.

## Stickers on their own ship for $1 (2026-12-21)
The owner asked for $1 shipping when the bag has only stickers, and the pins' price ($4.99) once a pin is in it. This
replaces "stickers pay the same shipping choices" (2026-12-16).
- **`sticker_cents` on ground in `products.json`**, applied by `shippingCharge` on the server and shown by `shipCents` in
  the bag. Priority and express have no sticker price, so they cost the same as before.
- **A collector's path pin on us counts as a pin**, since it goes in the parcel. A board doesn't: it ships on its own.
- **Stickers still count toward free ground at $35.**
- **$1 covers a stamped envelope, not a tracked parcel.** See the next entry.

## Just stickers go by stamped mail (2026-12-21)
The owner's call: a bag of only stickers goes by stamped mail, which has no tracking number.
- **We say so before anyone pays.** The bag and checkout call it "stamped mail" instead of "ground", with a line that there's
  no tracking number (`sticker_name` on ground in `products.json`). The Square order says it too, and the thank-you email
  no longer promises a number.
- **"sent by stamped mail" on `/admin`** marks it shipped and sends an "on its way" email with no tracking button. The server
  only allows it for orders of nothing but stickers on ground: anyone who paid for priority or express gets a number. The
  tracking box stays, for a pack sent as a parcel.
- **Stickers with a board aren't included.** The email covers the whole order, and the board does have tracking.

## Mix & match is picked in a pop-up (2026-12-21)
The owner asked for a "customize" button on the mix & match pack that opens a pop-up with each pup's drawing beside its
name. It replaces the three drop-downs on the card (2026-12-16), which can't show pictures. The picks still reach the
bag, checkout and the order the same way.

## Free ground from $33 (2026-12-21)
The owner asked for the free ground line at $33 (was $35, and $34 for a few minutes the same day): `free_over_cents` on ground in `products.json`, which the bag,
checkout, pin cards and server all read. Still a standing policy, not a discount. Etsy's own line stays $35 (Etsy sets it).
Two standard pins and two sticker packs ($33.96) reach it.

## "checkout with square", its logo, and Inter on /checkout (2026-12-21)
The owner asked for the checkout page to say "checkout with square" with Square's logo, and for its text in Inter except
the headings, item names and money.
- **Square's own logo file**, the "built with square" badge (the one they give out for websites), from their brand guidelines (developer.squareup.com/docs/brand-guidelines): made smaller for
  the web (theirs is 1.4 MB) but not altered or recoloured, at least 40px of clear space around it. Their trademark terms allow it only where the site deals with
  Square's payments, so it's on `/checkout` and nowhere else: beside the page's heading and, since the owner asked the same day,
  beside the payment title.
- **Inter, kept in our own site** (`site/assets/fonts/inter-latin.woff2`, SIL Open Font Licence beside it), fetched only on
  `/checkout`. Sized with `font-size-adjust` to sit level with Garamond, as on `/admin`.
  Links there are 16px like the text around them (not the usual 18px, which suits small Garamond), at the owner's request.
- **Money stays Garamond**: prices, the sums and their labels, tips and the pay button (it says the total). The header
  is the shop's own on every page, so it stays too. The bag stayed Garamond for a day, then the owner asked for the same
  split there (2026-12-22): Inter for its reading text, buttons and shipping drop-down, Garamond for "your bag", item
  names, counts and money. So Inter now loads on every page with a bag (48 KB, once, then kept by the browser).
- **Square's card boxes** are Square's own frame and can't load our font, so they use Square's.

## The giving and shipping card on the pins and stickers pages (2026-12-21)
The owner liked the little card under each pin (the shelter's logo, the giving line, then shipping) and asked for it on the
pup club pins and stickers pages, in place of the plain giving line.
- **One card, two shipping lines.** Pins say "$4.99 ground shipping, or free shipping at $33." Stickers say "$1 shipping when
  it's just stickers, or free shipping at $33.", because a pin in the bag makes it $4.99. Both read `products.json`.
- **No giving line on the stickers page** (same day, the owner's ask): stickers aren't part of the december giving. The
  note that the pictures are drawings and photos of the packs are on their way moved into its spot, from under the heading.
- **After december** the giving part comes down by itself and the shipping line stays.
- **One slim row, as wide as the board** (same day, the owner's ask): it sits right above the board or the packs. On a phone
  the two parts stack.

## The board's name and a "click on the board" card on the pin boards wall (2026-12-21)
The owner asked for the board's name under it on the living room wall, and a little floating card to its right that points
at the board and says to click it. The name used to show only in a bubble on hover, so the bubble came off, and so did "tap
for a closer look." under the photo, which said the same as the card. The card is part of the board's link, says "tap" on
touch screens, and holds still under reduced motion. It sits over the wall's next empty spot: move it when a second board hangs there.

## A look through the server code (2026-12-22)
The owner asked for bugs, waste and leftovers in the server code to be cleared out with nothing changing on the pages.
- **One shared copy of repeated pieces**: answers to a page (`reply.js`), products.json and what we call each product, goldie
  included (`products.js`), the per-connection daily limits (`visitor-limit.js`), every call to Square (`square()` in
  `square.js`). A fix now lands everywhere at once. Use these in new code rather than writing another.
- **Independent questions are asked together**, but the first Firestore read still goes alone where a page needs several:
  it fetches the key the others reuse.
- **An order counts as paid only if a payment went through** (`isPaid`, `moneyTaken`). Square keeps a declined card on the
  order, and it used to look paid: an unpaid order could show in "orders to ship".
- **After payment, the order's notes are written together.** Each only logs if it fails: the sale is done either way.
- **Left alone on purpose**: the resting featured carousel, the Instagram check on `/admin`, error logs, and support for
  older orders and cards. The daily-limit records aren't cleaned up yet: they're tiny, and a nightly job was offered, not asked for.

## The terrier, on the site before it's made (2026-12-23)
The owner sent the terrier's drawing and asked for it on the board as "coming soon", with its 3D model and everything the
other pups have. Its model comes from `scripts/svg-to-pin.py`, gold plated.
- **It starts switched off by itself.** A new product normally starts out available, which would have said "sold out" on
  the board. The terrier and its sticker pack are in a short list (`STARTS_OFF` in `server/interest.js`) that counts as off
  until the owner flips the available switch, like a table card already turned to "coming soon" before the booth opens.
- **Not a pick in the mix & match pack yet.** That pack is on sale now, so a terrier in it could be paid for before the
  sticker exists. It joins by itself when the terrier's own sticker pack is switched on.
- **The board has a fifth row,** so it now holds still beside an open pup only on screens tall enough to show all of it
  (1000px, was 680px). On shorter ones it scrolls with the page, so the last row is never out of reach.

## Custom orders: a form that emails us, not a checkout (2026-12-23)
The owner asked for a card beside "request a breed" leading to a form for pins of someone's own dog: 50 pins or more,
5 to 7 weeks, custom backing cards for $1 more a pin, and we write back to talk about the design. Like the order form a
framer fills in at the counter: it gathers what's needed to start, but nothing is bought.
- **It goes out as one email with the photos attached**, and replying writes to the customer. It's also kept on
  `/admin`, so a request isn't lost if an email is. No form service, no new company, no new cost.
- **Faces only for now** (the owner, same day): the form first asked "what should the pin show?", face or whole body, and
  no longer does.
- **Questions added to the owner's list**, because a design can't start or be priced without them: breed, colors and markings, size, gold or silver, what goes on the backing cards, a date they need them by, the zip
  code, and a tick that the photos are theirs to share. "not sure yet" is always a choice; the last few are optional.
- **No price per pin on the page**: the owner hasn't set one. It says the price is talked over before anything is made.
- **The 5 to 7 weeks start once the customer approves the design** (the owner's answer), and the page says so.
- **The day they need them by can't be sooner than 8 weeks from today** (the owner's choice): the calendar grays those
  days out and the server refuses them.

## "a few more from the pack" steps aside once shipping is free (2026-12-23)
The owner asked for the bag's suggestions to show only while the pins are still short of free ground shipping. Reaching it
folds the section away, and dropping back under folds it out again (`slideMore` in `app.js`). A bag with no pins in it,
only a board, still shows them. When the bag opens fresh, or with "reduce motion" on, the section is simply there or not.

## Promo codes that only take the shipping off (2026-12-25)
The owner asked for promo codes for friends and family who pick an order up or have it dropped off, with a history to manage
like Etsy's. Checked first against "no discounts, ever", which until now ruled out promo codes by name.
- **Why it isn't a discount:** there's no parcel, so there's no postage to pay. Pins, stickers and tax cost what they always
  do. There's no percent or amount to fill in, so a code can't turn into a sale later by accident.
- **A code is also the "we're handing it over" switch.** Checkout drops the address, the gift card and the shipping choice, and
  the order gets "mark handed over" in place of a tracking number. A code that only made shipping free would have left an
  address nobody needs and an email promising a parcel.
- **Not with a pin board.** Boards go straight from the printer to the buyer, so they need an address.
- **The box is a quiet fold at checkout, not in the bag,** and says who it's for, so it doesn't send shoppers hunting for codes.
- **Hiding never leaves a code working.** Only one that's ended, used up or turned off can be hidden. Deleting is for good
  and takes its count along; the orders stay in Square.
- **A limit can be passed by one** if two people pay with a code's last use at the same second. It costs one postage, so it
  isn't locked.
