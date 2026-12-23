# Email setup (owner steps): every email the website sends

The website sends email through **Resend** (resend.com). Think of Resend as the website's post office:
Cloudflare Email Routing only *receives* mail for support@ and forwards it to Gmail, so anything the site
*sends* goes out through Resend. The free plan covers 3,000 emails a month, at most 100 a day. The site
counts its own emails and stops at 100 a day by itself.

Until step 6 is done, the line under a tapped "i'm interested!" just says "thank you!", with no email box.

## Every email the website sends
All of them go through Resend, from support@ (replies come back to support@), in one letterhead: the logo on a
cream card, a lowercase heading, a red button, signed justin and kitty (`server/email-look.js`). They share the
100-a-day allowance.

| Email | Goes to | When | Needs |
|---|---|---|---|
| "the ... pin is here!" | people on a pin's list | you press send on `/admin` (interest and emails) | this page |
| "the ... pin is back!" | people waiting for a sold-out size | you press send on `/admin` (back in stock emails), once it's restocked | this page |
| "thank you for your order" | the buyer | Square says it's paid | this page, and the payment webhook (`setup/square.md`) |
| "your order is on its way" | the buyer | you press "mark shipped" (or "sent by stamped mail", for just stickers) on `/admin` | this page |
| "your refund is on its way" | the buyer | you refund a website order in Square (all or part) | this page, and the refund events on the payment webhook (`setup/square.md`) |
| "a new date for your pre-order" | buyers of a pin whose date moved | you press "email the new date" on `/admin` | this page |
| "confirm your email", "choose a new password", "confirm your new email" | the account holder | they make an account, forget a password, or change their email | this page (Firebase sends its own if not, `setup/firebase.md`) |
| "a review is waiting" | you (`ADMIN_EMAILS`) | someone leaves a review. at most 10 a day | this page |
| "a gift card to write" | you (`ADMIN_EMAILS`) | a gift order is paid | this page, and the payment webhook |
| "a pin request" | you (`ADMIN_EMAILS`) | someone asks for a pin on the pin request page. at most 10 a day | this page |
| "a custom order" | you (`ADMIN_EMAILS`), with their photos attached. your reply goes to them | someone sends the custom order form. at most 20 a day | this page |

Square sends its own receipt when someone pays, and Firebase sends "the email on your account changed" to an old
address after a change. Those two are set up in Square and Firebase.

## A. Make the account and add the domain (about 15 minutes)
1. Go to resend.com and sign up with ourjkadventures@gmail.com. Choose the **Free** plan.
2. In Resend, open **Domains** > **Add domain**. Type `ourjkadventures.com`. If it asks for a region,
   pick the one nearest you (for example North Virginia, `us-east-1`).
3. Resend shows a few DNS records (the domain's address book entries). If it offers **Sign in to Cloudflare** /
   **Auto configure**, use it and approve. Otherwise add each record by hand in Cloudflare:
   Cloudflare > `ourjkadventures.com` > **DNS** > **Records** > **Add record**, copying the type, name and
   value exactly. Set **Proxy status** to **DNS only** (grey cloud) for each one.
   - These records live on `send.ourjkadventures.com` and `resend._domainkey.ourjkadventures.com`. They do **not**
     replace the existing records for support@ forwarding (Email Routing). If anything asks you to change or
     delete an existing **MX** record on `ourjkadventures.com` itself, stop and ask first.
4. Back in Resend, press **Verify DNS records**. It can take a few minutes, sometimes an hour. Wait until the
   domain says **Verified**.

## B. Give the website its key
5. In Resend, open **API Keys** > **Create API key**. Name it `ourjkadventures website`, permission
   **Sending access**, domain `ourjkadventures.com`. Copy the key (it starts with `re_`). You only see it once.
   Treat it like a house key: never email it, commit it or paste it into a chat.
6. Cloudflare > **Workers & Pages** > **ourjkadventures** > **Settings** > **Variables and Secrets** > **Add**:
   type **Secret**, name `RESEND_API_KEY`, value the key. Save, then press **Deploy**.
   - Optional: `EMAIL_FROM` (Text) if you want emails from another address, e.g.
     `j+k adventures <hello@ourjkadventures.com>`. The default is `j+k adventures <support@ourjkadventures.com>`.
     Replies always go to support@.
   - Optional: `EMAIL_DAILY_LIMIT` (Text) if you move to a paid Resend plan. Default `100`.

## C. Check it works
7. Open `/admin`. The **interest and emails** section should say "emails today: 0 of 100 sent." instead of
   "email isn't set up yet".
8. Pick a pin that is switched off (not available), open it in the shop and tap **i'm interested!**. Under the
   button it says "thank you! be notified when it's available:". Enter your own email and press **notify me**.
   It should say "you're on the list. we'll email ... when it's here." Nothing is emailed yet.
   - Try `you@gmial.com` first: it should ask "did you mean you@gmail.com?".
9. On `/admin` the card should show "1 person waiting."
10. To try the "it's here" email: switch that pin on, make sure the shop is open, and press
    **send "it's here" to 1**. You should get "the ... pin is here!" within a minute, with the logo and the pin's picture. Check spam too, and
    if it landed there, mark it "not spam". Then switch the pin back off if it isn't really here yet.
    - If your shop is still closed: send only works while it's open, and opening it makes every linked,
      in-stock pin buyable. You can stop at step 9 and let the first real arrival be the test.
11. In that email, try the stop link at the bottom: it should say "done." Tell Claude Code if your mail app
    also showed its own **unsubscribe** button at the top of the email (it should, from the email's
    unsubscribe headers).

## Day to day
- When a pin arrives: on `/admin`, switch it on, open the shop if it's closed, then in **interest and emails**
  press **send**. You'll be asked to confirm first. Everyone waiting gets one email. They stay on the list, marked "emailed" with the day, so you keep a record of everyone who asked; **copy the addresses** copies them all. Pressing send again never emails them twice.
- When a sold-out size is back (the standard pomeranian, say): set its stock in Square, then on `/admin` open
  **back in stock emails**, open that size and press **send "it's back"**. The button only works once Square shows some
  on the shelf and the shop is open. Everyone waiting gets one email and stays on the list marked emailed. **remove**
  takes one address off (no undo there). The signup ("tell me when it's back") shows under a pin's button whenever one
  of its sizes is sold out.
- More than 100 waiting: the first press sends what today allows. Press send again the next day for the rest.
  The day's count starts again at midnight UTC (4 or 5 pm in California).
- Someone asks to be taken off, or you want to clear out old test addresses: their stop link does it, or on `/admin`
  open **interest and emails** > the product > **see who's waiting** and press **remove** beside the address. It moves
  to a "removed this visit" box at the top with an **undo** button, which puts it back with the day it signed up.
  Undo lasts until you reload the page.

## If something goes wrong
- `/admin` still says "email isn't set up yet": the secret's name must be exactly `RESEND_API_KEY`, and you
  need to press **Deploy** after adding it.
- "that didn't send" on `/admin`: open Resend > **Logs** to see why. Often the domain isn't verified yet.
- Emails land in spam: wait a day after verifying (new domains start out cautious), and make sure the three
  Resend records show as verified.
