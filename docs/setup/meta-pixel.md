# Meta Pixel setup (owner steps): ads on Instagram and Facebook

The website can tell Meta which visits and orders came from our ads, so Ads Manager can show what's working and
show our pins again to people who've stopped by. Two parts do the same job:

- **The Meta Pixel** is the browser telling Meta. Think of someone with a clipboard at the booth door.
- **The Conversions API** is our own server telling Meta. Think of the till's record of the day. An ad blocker or
  a closed tab can lose the clipboard's note, never the till's.

Each event carries the same ticket number in both, so Meta counts it once.

Both are on for every visitor unless they turn it off. A small note at the bottom of the page says so on a first
visit, with "okay" and "turn it off". "Turn it off", or a browser's "global privacy control" signal, means nothing
goes to Meta. "cookie choices" in the footer brings the note back. Never on `/admin` or the sign-in and account pages.

| Event | When | Browser | Server |
|---|---|---|---|
| PageView | any public page opens | yes | no |
| ViewContent | a pup's page (or a pup on the board) or the bay area board's page opens | yes | yes |
| AddToCart | "add to bag" | yes | yes |
| InitiateCheckout | `/checkout` opens with something in the bag | yes | yes |
| Purchase | the card is charged (server), then the thank-you page (browser) | yes | yes |

The pixel is "JK Adventures Website Pixel". Its number lives in one file, `site/assets/pixel-id.js` (not a secret).
Product ids are our own keys: `aussie`, `aussie:large`, `bay-area-pin-board`. Purchase's value is what was paid for
the order (items, shipping and tax), without the tip. Orders on Square's hosted page (the fallback while the card
form isn't set up) send no Purchase.

## A. The browser's Pixel
Nothing to do: it works as soon as this is deployed.

## B. The server's key (about 5 minutes)
Until this is done only the browser's Pixel runs, which is fine to start with.

1. Open **Meta Events Manager** > **JK Adventures Website Pixel** > **Settings**.
2. Scroll to **Conversions API** and press **Generate access token**. Copy it. Treat it like a password: never
   paste it into the repo, a chat or an email.
3. Give it to Cloudflare, either way:
   - **Dashboard:** Workers & Pages > **ourjkadventures** > **Settings** > **Variables and secrets** > **Add** >
     type **Secret**, name `META_CAPI_TOKEN`, paste the token, **Deploy**.
   - **Command line**, from this folder (it asks for the token, and nothing is saved to a file):
     ```
     npx wrangler secret put META_CAPI_TOKEN
     ```
4. To practise locally, put `META_CAPI_TOKEN=` in `.dev.vars` (gitignored). Careful: a real token sends real events.

## C. Check it works
**The browser, with Meta's Chrome extension (Meta Ads Data Advisor, once called Meta Pixel Helper):**
1. Open the site in a private window. The cookie note shows, and the Helper already shows the pixel and **PageView**.
2. Press **okay** on the cookie note. It goes away and nothing else changes.
3. Open a pup, e.g. `/pup-club/corgi`: **ViewContent**. Press **add to bag**: **AddToCart**. Open `/checkout`:
   **InitiateCheckout**. Each one lists its Event ID.
4. Press **cookie choices** in the footer, then **turn it off**. The page reloads and the Helper shows no pixel.

**Events Manager > Test events:**
1. On the **Test events** tab, type the site's address under "test browser events" and open it. Do the steps above;
   each event shows up within a few seconds, marked **Browser**.
2. For the server's copies: copy the code on that tab (like `TEST12345`) and add it in Cloudflare as a variable named
   `META_TEST_EVENT_CODE` (type **Text**), then deploy. Do the steps again: each event now shows twice, **Browser**
   and **Server**, and Meta marks one **Deduplicated**.
3. For **Purchase**, place a real small order (or use the sandbox with a test card): the server's Purchase arrives when the card
   is charged, the browser's on the thank-you page.
4. **Delete `META_TEST_EVENT_CODE` when done**, or the server's events keep going to the test tab instead of the
   real count.

## Where to look afterwards
The **meta ads** part of the **analytics** card on `/admin` has shortcuts to these pages: website activity and test events (Events Manager,
opened on our pixel), audiences and campaigns (Ads Manager), and insights (Business Suite). Meta shows totals and
groups to advertise to, never which people visited.

## If something's off
- No events at all: was the note answered "turn it off" earlier (press **cookie choices**, then **okay**)? Is an ad blocker on? (An ad blocker stops the browser's Pixel only.)
- Browser events but no server ones: the secret's name must be exactly `META_CAPI_TOKEN`. Cloudflare's logs
  (the Worker > Logs) say `meta events error` with Meta's reason.
- Changing the pixel: edit `site/assets/pixel-id.js`, and make a new token for the new pixel.

## D. Checkout from the Instagram and Facebook shop (checkout URL)
When someone fills a cart in our shop on Instagram or Facebook and taps checkout, Meta sends them to our checkout
page with the cart written into the address, like a shopping list:
`/checkout?products=WEZTYIAJQUKXKKOCJJKHZE32%3A2%2CLWGOQ3NWCXIIRHA6UIVM277T%3A1` (two of one pin, one of another).
Those long codes are the "Content ID"s in Commerce Manager, which are our Square item ids, because the catalog
comes from Square. The site reads them back as our own pins (`/api/meta-cart`), replaces whatever was in the bag,
and says plainly if anything couldn't come along (not in the shop, or fewer on the shelf). A coupon code from Meta
is ignored and the page says we don't use them: we don't do discounts.

The site needs nothing new from you. Each pin only has to be linked to its Square item on `/admin` (it already is
if it's for sale). These steps are in Commerce Manager:
1. Don't set up promo codes or offers in Commerce Manager. Our checkout won't apply them.
2. Commerce Manager > **Settings** > **Checkout method** (or **Shops** > **Checkout**): choose
   **Checkout on another website** and enter `https://ourjkadventures.com/checkout`.
3. Use its **checkout validation** tool. It opens our page with real catalog products. Check the pins land in the
   bag with the right numbers on a phone and a computer.
4. Optional: set the shop to **Preview** (Settings > General > Shops on Facebook), add a pin from Instagram, and
   check out on our page with a real card, then refund it in Square.
5. Publish the shop.

If a pin is missing from the bag: it isn't linked on `/admin`, it's switched off ("not in the shop yet"), or it's
sold out. The checkout page says which.
