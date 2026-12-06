# TonInsider

A fast, ad-free Bundesliga companion built on top of [LigaInsider](https://www.ligainsider.de/): every news post and predicted XI within minutes of publication, joined with your Kickbase squad, live matchday points and bookmaker odds. Web, desktop and a native iOS app, with push notifications on all of them.

- **News & lineups:** LigaInsider's posts, predicted and confirmed XIs, match reports with grades, and the comment threads, in a clean reader without ads.
- **Kickbase built in:** log in once to see your squad on the pitch, live points from kickoff, substitutions and the bench, plus a scout list for players you're watching.
- **Match intelligence:** win and goal chances from bookmaker odds on every match card, live scores and final results.
- **Push notifications:** news about your players, confirmed lineups with who starts, and the result with your players' points after the final whistle.
- **Everywhere:** responsive web, a sidebar layout on wide screens, an installable web app, and a SwiftUI iPhone app (`ios/`).

Private and invite-only: not indexed by search engines. All content belongs to [ligainsider.de](https://www.ligainsider.de/).

## How it works

A GitHub Actions cron (every 5 min) scrapes LigaInsider. Data lives in the Actions cache, never in git. When something changed, it builds the Astro site and deploys it to Cloudflare (Workers static assets). See `docs/superpowers/specs/2026-10-07-tonisinsider-design.md`.

## Local development

```bash
npm install
npm run scrape     # first run: ~5–8 min backfill; later runs: seconds
npm run dev        # http://localhost:4321
npm test           # needs scraper/__fixtures__/ (git-ignored, real pages + recorded Kickbase responses)
npm run build && npm run preview   # local Worker incl. Kickbase login at http://localhost:4321/login/
```

## One-time setup (owner)

The site is a Cloudflare Worker built with Astro's Cloudflare adapter: static pages are served as assets, while `/mein-team/` and `/api/login|logout/` run on the Worker (Kickbase login). Deploy: `npm run build && npx wrangler deploy --config dist/server/wrangler.json --name <name>`.

1. **Cloudflare:** create an API token with "Workers Scripts: Edit" (plus "Account Settings: Read"), and note your account ID.
2. **Pick an unguessable name**, e.g. `ligainsider-ba52`. The site URL becomes `https://<name>.<your-subdomain>.workers.dev`. Don't connect the Worker to GitHub in the Cloudflare dashboard: the workflow deploys it, and a Git-connected build would publish an empty site.
3. **GitHub:** a **public** repo (public repos get unlimited free Actions minutes).
4. In the repo settings → Secrets and variables → Actions:
   - Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
   - Variables: `CF_PAGES_PROJECT` = `<name>`, `SITE_URL` = `https://<name>.<your-subdomain>.workers.dev`
5. Actions tab → `scrape-and-deploy` → "Run workflow" once. The first run backfills (~8 min).
6. **Reliable 5-minute updates:** GitHub's scheduler is best-effort, so the Worker's Cloudflare cron trigger starts the workflow every 5 minutes. Create a fine-grained GitHub token (Settings → Developer settings → Fine-grained tokens) for **only this repository** with **Actions: Read and write**, and add it to the Worker as secret `GH_DISPATCH_TOKEN` (Cloudflare dashboard → Workers & Pages → the Worker → Settings → Variables and Secrets → Add → Secret). Fine-grained tokens expire (max. 1 year): renew it then. Until it is set, the GitHub schedule (every 30 min) is the fallback.
7. **Stay-logged-in key:** `openssl rand -base64 32 | npx wrangler secret put CREDENTIALS_KEY --name <name>` (once; without it users log in again weekly).
8. **Win chances (optional):** create a free key at [the-odds-api.com](https://the-odds-api.com/) (500 requests a month; the scraper uses ~330–350, win chances every 3 hours plus goal chances per matchday) and add it as repo secret `ODDS_API_KEY`. Without it the match cards show no chances.

## When GitHub emails "run failed"

The Scrape step log lists `PROBLEM:` lines. Usually LigaInsider changed their HTML. Save the affected page into `scraper/__fixtures__/`, update the parser until `npm test` passes, then push.
