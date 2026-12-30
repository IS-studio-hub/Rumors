# Rumors — Toronto celebrity sightings

A fast, server-rendered site with a built-in admin. Node.js (22.13+), Express, SQLite (built into Node), Sharp for images. No front-end framework.

## Run locally

```bash
npm install
npm run seed        # 10 starter articles with placeholder cover art (safe to re-run)
npm run dev         # http://localhost:3000  ·  admin at /admin
```

The first admin is created from `ADMIN_USER` / `ADMIN_PASSWORD` in `.env` (min 12 chars). Sign-in asks for the password only. Change it in admin → Account. To add or reset an admin from the command line: `npm run create-admin -- <username>`.

## What's where

| Path | Purpose |
|---|---|
| `/` | Homepage: #1 story, trending list, celebrity chips, latest, most discussed |
| `/rumor/:slug` | Article + comments (also `/rumor/:slug.md` for AI tools) |
| `/tag/:slug` | Auto-generated celebrity / topic landing pages ("Drake spotted in Toronto") |
| `/admin` | Overview, articles, images, rumor tips, Web radar, comments, subscribers, site settings, account and backup (linked from the footer) |
| `/sitemap.xml`, `/feed.xml`, `/robots.txt`, `/llms.txt`, `/llms-full.txt` | Search & AI discovery |

## Ranking

- **Read** = the article tab was visible for 10+ seconds. Enforced on the server too: the page carries a signed timestamp and pings sent sooner are ignored. One read per visitor per article per day; bots are skipped. No raw IPs are stored for reads.
- **Score** = (reads + comments × 5 + 1) ÷ (hours since publishing + 2)^1.5, ×1.25 if ★ featured. Tune in `src/config.js`.

## Web radar (admin → Web radar)

Once a day, after 6 a.m. Toronto time, the server searches Google News and Toronto outlets (Daily Hive, Narcity) for celebrity sightings and rumours in Toronto. It scores each result for relevance and groups duplicate coverage, then files the finds under the questions it tracks. Use **Scan now** for an extra run, and edit the celebrity and place watchlists at the bottom of the tab. Only headlines, short snippets and links are stored. Treat finds as leads. If you run more than one server, set `RADAR_DISABLED=true` on all but one.

## Automation (admin → Web radar → Automation)

- **Weekly article**: published every Monday from the hottest rumour.
- **Expiry**: articles older than 30 days are deleted, oldest first, but never below 30 on the site or in any section.
- **Top-up**: while a section has fewer than 30 news stories, the AI reports more from a year of real Toronto news, searched per section (`src/leads.js`): about one every 10 minutes, at most 40 a day. Older news is written as a look back, with its real date. Each story sits in one section. Toronto Trending is the live top 30 of everything.
- **Weekly notification**: Mondays after noon, every browser that opted in gets this week's story (see below).

**Truth rules:** stories from Web radar are news. The AI must search the web, use only published reports, and list its sources, which are checked against what the search returned. Leads it can't confirm are dismissed. Fiction and reader tips don't count toward the 30.

Change the numbers at the top of `src/automation.js`. `AUTOMATION_DISABLED=true` turns everything off.

## Weekly notifications

- Five seconds after a page opens, a pop-up asks visitors if they want weekly notifications. **Yes** saves the IP address, device type, cookie and local storage consent (with date and `CONSENT_VERSION`) in `push_subscribers`. **No thanks** hides the pop-up for 30 days.
- Visitors turn notifications off and on again at `/notifications` (bell in the header, link in the footer). Turning off erases the IP address and push address.
- Turn sending off for everyone in admin → Web radar → Automation, which also shows how many devices are on.
- The signing keys are created on first start and kept in the database (`settings.push_vapid`). If they are lost, every visitor has to opt in again.
- iPhone and iPad only allow notifications once the site is added to the Home Screen; the pop-up explains how.
- If you change the consent wording, bump `CONSENT_VERSION` in `src/notifications.js`.

## AI drafts (OpenAI or Claude)

Put `OPENAI_API_KEY=` (model set by `OPENAI_MODEL`, default `gpt-5`) or `ANTHROPIC_API_KEY=` in `.env`; no restart needed, and OpenAI is used when both are set. Then **Create draft** on a Web radar find (and **Approve** on a reader tip) asks the AI (with web search) to research the lead and write a sourced news story (or, for a tip, the reader's own unverified account): title, excerpt, body, venue address, neighbourhood, tags, categories, FAQ and SEO fields. It runs in the background (1 to 3 minutes) and the page refreshes itself. A cover photo is picked automatically from **Wikimedia Commons**, only from freely licensed files (CC0, CC BY, CC BY-SA, public domain), and the required credit is saved as the caption. Reader tip photos are kept as the cover. Drafts are never published automatically.

## Live site (Railway + GitHub)

- Live: https://rumors-production.up.railway.app (admin at `/admin`)
- Code: https://github.com/IS-studio-hub/Rumors. Every push to `main` redeploys on Railway automatically.
- The database and uploaded images live on a Railway volume mounted at `/data` (`DATA_DIR=/data/db`, `UPLOAD_DIR=/data/uploads`), so redeploys keep them.
- On its very first start an empty server imports the real stories in `content/` (invented ones are skipped and kept only as an archive). Refresh that snapshot with `npm run export-content`. It is only used while the live database has no articles.
- Secrets (`APP_SECRET`, `ADMIN_PASSWORD_HASH`, `OPENAI_API_KEY`) are Railway variables, never in the repo.

## Deploying elsewhere

Run behind HTTPS (Nginx, Caddy, Render, Fly.io, a VPS…). Set in the environment:

```
NODE_ENV=production
SITE_URL=https://www.your-domain.ca
TRUST_PROXY=true
APP_SECRET=<64+ random characters>
```

Keep `data/` (database) and `uploads/` (images) on persistent storage and back them up.

After launch: submit the sitemap in **Google Search Console** and **Bing Webmaster Tools** (Bing's index also feeds ChatGPT search and Copilot), and optionally set `INDEXNOW_KEY`.

## Security notes

CSP with nonces, no inline scripts, HSTS in production, scrypt passwords, HttpOnly/SameSite=Strict session cookies, CSRF tokens on every admin action, login and comment rate limits, all SQL parameterised, every upload re-encoded by Sharp (EXIF/GPS stripped), and article Markdown escaped before formatting.
