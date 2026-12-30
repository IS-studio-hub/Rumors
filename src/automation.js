// Automatic jobs on the live site:
//  1. Weekly article: every Monday after 10 a.m. Toronto time, the hottest rumour of the past week
//     on Web radar is written up by the AI writer and PUBLISHED automatically.
//  2. Article expiry: once a day, published articles older than 30 days are deleted (their URLs
//     then answer "410 Gone"), along with images no other article uses. Oldest first, and never
//     below MIN_ARTICLES on the site or in any section.
//  3. Top-up: while any section has fewer than MIN_ARTICLES news stories, write and publish more
//     from a year of real Toronto news (leads.js), then Web radar. Leads that no published report confirms are skipped, never made up.
//  4. Weekly notification: Mondays after noon (so the weekly article is out), push this week's story
//     to every browser that opted in.
// All can be switched off in admin → Web radar → Automation. AUTOMATION_DISABLED=true turns off all.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, UPLOAD_DIR } from './config.js';
import { db, getSetting, setSetting, tx } from './db.js';
import { deleteImage, imageUsage } from './images.js';
import { aiEnabled, startDraft, jobFor } from './ai-writer.js';
import { pruneFinds, KEEP_DAYS } from './radar.js';
import { list } from './html.js';
import { findLeads, leadsWanted, nextLead, markLead } from './leads.js';
import { fillMissingCovers } from './covers.js';
import { STORED, categoriesOf } from './categories.js';
import { sendWeekly } from './notifications.js';

export const EXPIRE_DAYS = 30;
export const MIN_ARTICLES = 30;
const FILL_PER_DAY = 40; // top-up stories a day
const FILL_TRIES = 70; // attempts a day (some leads can't be confirmed), so a problem can't run up the AI bill
const WEEKLY_DAY = 1; // Monday
const WEEKLY_HOUR = 10;
const MAX_TRIES = 3;
const PUSH_HOURS = [12, 20]; // never notify people early in the morning or at night

export const isOn = (key) => getSetting(key, 'on') === 'on';
const disabled = () => process.env.AUTOMATION_DISABLED === 'true';

const toronto = (d = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(d).map((p) => [p.type, p.value]));
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday: day };
};
/** The Monday (Toronto date) that starts the week containing `d`. */
function weekKey(d = new Date()) {
  const t = toronto(d);
  const back = (t.weekday + 6) % 7;
  return toronto(new Date(d.getTime() - back * 864e5)).date;
}

// ---------- 1. Weekly article ----------

/** Hottest find of the last week: relevance + how many outlets covered it + freshness. */
const leadOf = (f) => ({ kind: 'radar', title: f.title, url: f.url, source: f.source, snippet: f.snippet, published_at: f.published_at, celebrity: f.celebrities, place: f.places });

function rankedFinds(needCelebrity = true) {
  const rows = db.prepare(`SELECT * FROM web_finds WHERE status IN ('new','saved') AND article_id IS NULL ${needCelebrity ? "AND celebrities <> ''" : ''}
    AND COALESCE(published_at, found_at) >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-${KEEP_DAYS} days')`).all();
  const heat = (f) => {
    const ageDays = (Date.now() - new Date(f.published_at || f.found_at).getTime()) / 864e5;
    return f.score + 2 * Math.min(f.mentions || 1, 8) + (f.status === 'saved' ? 3 : 0) - ageDays * 0.5;
  };
  return rows.sort((a, b) => heat(b) - heat(a));
}
export const hottestFind = () => rankedFinds()[0] || null;

export function weeklyStatus() {
  return {
    on: isOn('auto_weekly'), last: getSetting('weekly_last_article'), lastWeek: getSetting('weekly_done_week'),
    error: getSetting('weekly_last_error'), writing: jobFor('weekly')?.state === 'writing',
    next: (() => {
      if (getSetting('weekly_done_week') === weekKey()) return 'next Monday after 10:00 a.m. (Toronto time)';
      const t = toronto();
      return t.weekday === WEEKLY_DAY && t.hour < WEEKLY_HOUR ? 'today after 10:00 a.m. (Toronto time)' : 'within the next 20 minutes';
    })(),
  };
}

/** Start this week's article now (also used by the "Publish now" button). Returns a message. */
export function runWeekly(trigger = 'schedule') {
  if (!aiEnabled()) { setSetting('weekly_last_error', 'No AI key set (OPENAI_API_KEY or ANTHROPIC_API_KEY).'); return 'No AI key is set, so the weekly article can’t be written.'; }
  if (jobFor('weekly')?.state === 'writing') return 'This week’s article is already being written.';
  if (jobFor('fill')?.state === 'writing') return 'Another article is being written. Try again in a few minutes.';
  const f = hottestFind();
  if (!f) { setSetting('weekly_last_error', `No rumour from the last ${KEEP_DAYS} days to write about.`); return 'No rumours from the last week to write about yet.'; }
  const week = weekKey();
  if (trigger === 'schedule') { const [w, n] = getSetting('weekly_tries').split(':'); setSetting('weekly_tries', `${week}:${w === week ? Number(n) + 1 : 1}`); }
  db.prepare("UPDATE web_finds SET status = 'saved' WHERE id = ?").run(f.id); // keep it while writing
  startDraft('weekly', leadOf(f), {
    onDone: (articleId) => {
      const now = new Date().toISOString();
      tx(() => {
        db.prepare("UPDATE articles SET status = 'published', published_at = ?, featured = 1, updated_at = ? WHERE id = ?").run(now, now, articleId);
        db.prepare("UPDATE web_finds SET status = 'used', article_id = ? WHERE id = ?").run(articleId, f.id);
      });
      const a = db.prepare('SELECT title, slug FROM articles WHERE id = ?').get(articleId);
      setSetting('weekly_done_week', week);
      setSetting('weekly_last_article', JSON.stringify({ id: articleId, title: a.title, slug: a.slug, at: now }));
      setSetting('weekly_last_error', '');
      console.log(`Weekly article published: ${a.title}`);
    },
    onError: (msg, rejected) => {
      db.prepare("UPDATE web_finds SET status = ? WHERE id = ? AND status = 'saved'").run(rejected ? 'dismissed' : 'new', f.id);
      setSetting('weekly_last_error', msg);
    },
  });
  return `Writing this week’s article about “${f.title}”. It will be published automatically in 1 to 3 minutes.`;
}

function weeklyTick() {
  if (!isOn('auto_weekly')) return;
  const t = toronto();
  const week = weekKey();
  if (getSetting('weekly_done_week') === week) return;
  // Monday after 10 a.m., or later in the week if Monday was missed (server asleep, no finds yet).
  if (t.weekday === WEEKLY_DAY && t.hour < WEEKLY_HOUR) return;
  const [w, n] = getSetting('weekly_tries').split(':');
  if (w === week && Number(n) >= MAX_TRIES) return;
  runWeekly('schedule');
}

/**
 * One time only: take the invented stories off the site. A full copy (rows, comments, photos) goes to
 * DATA_DIR/backup-invented-stories first; if that fails, nothing is deleted.
 */
export function retireInventedStories() {
  if (getSetting('invented_retired')) return 0;
  const old = db.prepare("SELECT * FROM articles WHERE status = 'published' AND fiction = 1").all();
  if (old.length) {
    const dir = path.join(DATA_DIR, 'backup-invented-stories');
    fs.mkdirSync(dir, { recursive: true });
    const imageIds = [...new Set(old.flatMap((a) => [a.cover_image_id, ...[...a.body.matchAll(/\(image:(\d+)\)/g)].map((m) => Number(m[1]))]).filter(Boolean))];
    const images = imageIds.map((id) => db.prepare('SELECT * FROM images WHERE id = ?').get(id)).filter(Boolean);
    const comments = old.flatMap((a) => db.prepare('SELECT * FROM comments WHERE article_id = ?').all(a.id));
    for (const img of images) for (const w of JSON.parse(img.widths)) {
      const f = `${img.base}-v${img.version}-${w}.webp`;
      if (fs.existsSync(path.join(UPLOAD_DIR, f))) fs.copyFileSync(path.join(UPLOAD_DIR, f), path.join(dir, f));
    }
    fs.writeFileSync(path.join(dir, 'stories.json'), JSON.stringify({ saved_at: new Date().toISOString(), articles: old, images, comments }, null, 1));
    tx(() => {
      for (const a of old) {
        db.prepare('INSERT OR REPLACE INTO removed_articles (slug, title) VALUES (?, ?)').run(a.slug, a.title);
        db.prepare('DELETE FROM articles WHERE id = ?').run(a.id);
      }
    });
    for (const id of imageIds) if (!imageUsage(id).length) deleteImage(id);
    console.log(`Removed ${old.length} invented stories. Copy saved in ${dir}.`);
  }
  setSetting('invented_retired', 'yes');
  return old.length;
}

// ---------- 2. Article expiry ----------

export const publishedCount = () => db.prepare("SELECT COUNT(*) n FROM articles WHERE status = 'published'").get().n;

/** Published articles past EXPIRE_DAYS - days that can go, oldest first, keeping the site and every section at its minimum. */
function expirable(days = 0) {
  const all = db.prepare("SELECT * FROM articles WHERE status = 'published' ORDER BY published_at").all();
  const counts = Object.fromEntries(STORED.map((c) => [c.slug, all.filter((a) => categoriesOf(a).includes(c.slug)).length]));
  const cutoff = new Date(Date.now() - (EXPIRE_DAYS - days) * 864e5).toISOString();
  let total = all.length;
  return all.filter((a) => {
    const cats = categoriesOf(a);
    if (a.published_at >= cutoff || total <= MIN_ARTICLES || cats.some((c) => counts[c] <= MIN_ARTICLES)) return false;
    total--; for (const c of cats) counts[c]--;
    return true;
  });
}

export function expireArticles() {
  const old = expirable();
  for (const a of old) {
    const imgs = new Set([a.cover_image_id, ...[...a.body.matchAll(/\(image:(\d+)\)/g)].map((m) => Number(m[1]))].filter(Boolean));
    tx(() => {
      db.prepare('INSERT OR REPLACE INTO removed_articles (slug, title) VALUES (?, ?)').run(a.slug, a.title);
      db.prepare('DELETE FROM articles WHERE id = ?').run(a.id);
    });
    for (const id of imgs) if (!imageUsage(id).length) deleteImage(id);
    console.log(`Expired article (older than ${EXPIRE_DAYS} days): ${a.title}`);
  }
  if (old.length) setSetting('expire_last', JSON.stringify({ count: old.length, at: new Date().toISOString() }));
  return old.length;
}

export const expiringSoon = (days = 7) => expirable(days);

// ---------- 3. Top-up to MIN_ARTICLES in every section ----------

/** News stories per section. Fiction and reader tips don't count, and each news story counts once. */
export function newsCounts() {
  const news = db.prepare("SELECT * FROM articles WHERE status = 'published' AND fiction = 0 AND sources <> ''").all();
  return STORED.map((c) => ({ slug: c.slug, name: c.name, count: news.filter((a) => categoriesOf(a)[0] === c.slug).length }));
}
const needyCategories = () => newsCounts().filter((c) => c.count < MIN_ARTICLES).sort((a, b) => a.count - b.count);

/** Next story for the emptiest section that has one: a section lead, else a Web radar find. */
function fillLead(needy) {
  for (const c of needy) {
    const l = nextLead(c.slug);
    if (l) return {
      lead: { kind: 'radar', title: l.title, url: l.url, source: l.source, snippet: l.snippet, published_at: l.published_at, section: c.slug },
      used: (articleId) => markLead(l.id, 'used', articleId), rejected: () => markLead(l.id, 'rejected'), release: () => {},
    };
  }
  const f = rankedFinds(false)[0];
  if (!f) return null;
  const set = (status, id = null) => db.prepare('UPDATE web_finds SET status = ?, article_id = ? WHERE id = ?').run(status, id, f.id);
  set('saved'); // keep it while writing
  return { lead: leadOf(f), used: (id) => set('used', id), rejected: () => set('dismissed'), release: () => set(f.status) };
}

export function fillStatus() {
  return { on: isOn('auto_fill'), total: publishedCount(), sections: newsCounts(), min: MIN_ARTICLES, perDay: FILL_PER_DAY, error: getSetting('fill_last_error'), writing: jobFor('fill')?.state === 'writing' };
}

const NEXT_STORY_MS = 60 * 1000;
/** Go straight on to the next story instead of waiting for the next run. The daily limits still apply. */
const fillSoon = () => { setTimeout(() => { try { fillTick(); } catch (e) { console.error('Automation (fill):', e.message); } }, NEXT_STORY_MS).unref(); };

function fillTick() {
  if (!isOn('auto_fill') || !aiEnabled()) return;
  const needy = needyCategories();
  if (!needy.length) return;
  // Top up the lead lists in the background, one section per run (each section at most once a day).
  const low = needy.find((c) => leadsWanted(c.slug));
  if (low) findLeads(low.slug).catch((e) => console.warn('Lead search failed:', e.message));
  if (['weekly', 'fill'].some((k) => jobFor(k)?.state === 'writing')) return;
  const { date } = toronto();
  const [d, t, p] = getSetting('fill_today').split(':');
  const tries = d === date ? Number(t) : 0;
  const done = d === date ? Number(p) : 0;
  if (tries >= FILL_TRIES || done >= FILL_PER_DAY) return;
  const next = fillLead(needy);
  if (!next) { if (!low) setSetting('fill_last_error', 'No unused news left today. Trying again after the next search.'); return; }
  setSetting('fill_today', `${date}:${tries + 1}:${done}`);
  startDraft('fill', { ...next.lead, needs: needy.map((c) => c.slug) }, {
    onDone: (articleId) => {
      const now = new Date().toISOString();
      tx(() => {
        db.prepare("UPDATE articles SET status = 'published', published_at = ?, updated_at = ? WHERE id = ?").run(now, now, articleId);
        next.used(articleId);
      });
      setSetting('fill_today', `${date}:${tries + 1}:${done + 1}`);
      setSetting('fill_last_error', '');
      fillSoon();
      console.log(`Top-up news story published: ${db.prepare('SELECT title FROM articles WHERE id = ?').get(articleId).title}`);
    },
    onError: (msg, rejected) => {
      if (rejected) { next.rejected(); fillSoon(); } else next.release(); // after an error, wait for the next run
      // A refused request (spending or rate limit) wrote nothing and cost nothing: don't use up the day's attempts.
      if (/^OpenAI says:|rate limit/i.test(msg)) setSetting('fill_today', `${date}:${tries}:${done}`);
      setSetting('fill_last_error', rejected ? '' : msg);
    },
  });
}

// ---------- 4. Weekly notification ----------

export async function pushTick(now = new Date()) {
  if (!isOn('auto_push')) return;
  const t = toronto(now);
  const week = weekKey(now);
  // Monday afternoon, or the next afternoon the server is up if Monday was missed.
  if (getSetting('push_done_week') === week || t.hour < PUSH_HOURS[0] || t.hour >= PUSH_HOURS[1]) return;
  const [w, n] = getSetting('push_tries').split(':');
  const tries = w === week ? Number(n) + 1 : 1;
  const r = await sendWeekly(week);
  if (!r) return; // nothing published yet, or still sending
  setSetting('push_tries', `${week}:${tries}`);
  if (!r.failed || tries >= MAX_TRIES) setSetting('push_done_week', week);
}

/** Send this week's notification now (admin button). Devices that already had it this week are skipped. */
export async function pushNow() {
  const week = weekKey();
  const r = await sendWeekly(week);
  if (r && !r.failed) setSetting('push_done_week', week);
  return r;
}

function dailyTick() {
  const today = toronto().date;
  if (getSetting('daily_housekeeping') === today) return;
  setSetting('daily_housekeeping', today);
  pruneFinds();
  if (isOn('auto_expire')) expireArticles();
}

export function automationTick() {
  try { dailyTick(); weeklyTick(); fillTick(); } catch (e) { console.error('Automation tick failed:', e); }
  fillMissingCovers().catch((e) => console.warn('Cover search stopped, will retry later:', e.message));
  pushTick().catch((e) => console.error('Weekly notification failed:', e));
}

export function startAutomation() {
  if (disabled()) { console.log('Automation is off (AUTOMATION_DISABLED=true).'); return; }
  setTimeout(automationTick, 60_000).unref();
  setInterval(automationTick, 10 * 60 * 1000).unref();
}
