# Discogs price proxy

Lets anyone see vinyl prices on the On vinyl screen without a Discogs token.
Live at https://betterfy-discogs.netlify.app (Netlify site, base directory
`worker/discogs-prices`). `web/app/vinyl.js` calls it when there's no personal
token; a personal token from Settings still goes straight to Discogs.

- Holds the Betterfy Discogs app's consumer key and secret as Netlify environment
  variables `DISCOGS_KEY` / `DISCOGS_SECRET` (never in the repo or the page), plus
  `ALLOWED_ORIGINS`.
- Answers only `GET /search` (vinyl releases: id, title, master_id, year) and
  `GET /stats/<release id>?curr=GBP` (lowest price, copies for sale). Parameters are
  rebuilt from an allowlist. Other origins get 403, other paths 404.
- Answers are cached on Netlify's CDN (search 7 days, prices 6 hours), keyed by
  Origin, because the app key gets 60 Discogs calls a minute shared by everyone.

What the app key can and can't do (measured 2026-12-18):
- Search and `/marketplace/stats` work with the key and secret, in any currency.
- Discogs needs auth for everything now (anonymous calls get 401).
- `/marketplace/price_suggestions` needs a signed-in seller account: not usable.
- Cloudflare Workers can't be used: Discogs throttles all of them as one caller
  (429 from 9 regions). Discogs' OAuth endpoints refuse browser calls, so
  "Sign in with Discogs" would also need this server.

Tests: `test/discogs-proxy.test.mjs`. Redeploy after changing `index.mjs`.
