// Settings the admin can change at /admin/settings. Saved in the database and used on the next page load.
import { db, getSetting, setSetting, tx } from './db.js';

const DEFAULTS = {
  site_header_tag: 'Toronto celeb news & sightings',
  site_footer_about: '', // blank = the built-in text
  site_contact_email: '',
  site_banner_on: 'off',
  site_banner_text: '',
  site_banner_link: '',
  comments_mode: 'open', // open | review | closed
  comments_blocklist: '',
  tips_open: 'on',
  notify_popup: 'on',
};
export const COMMENT_MODES = ['open', 'review', 'closed'];

export const site = (key) => getSetting(key, DEFAULTS[key]);
export const siteSettings = () => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, site(k)]));

/** Links may point to a page on this site or to an https address, nothing else (no javascript: links). */
export const safeLink = (v) => (/^\/(?![/\\])/.test(v) || /^https:\/\/[^\s]+$/i.test(v) ? v : '');

/** Validate and save the settings form. Returns an error message, or '' when saved. */
export function saveSiteSettings(b) {
  const t = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const link = t(b.site_banner_link, 300);
  const email = t(b.site_contact_email, 120);
  if (link && !safeLink(link)) return 'The announcement link must start with / or https://';
  if (email && !/^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(email)) return 'That contact email doesn’t look right.';
  if (b.site_banner_on && !t(b.site_banner_text, 200)) return 'Write the announcement text before turning it on.';
  const next = {
    site_header_tag: t(b.site_header_tag, 60),
    site_footer_about: t(b.site_footer_about, 500),
    site_contact_email: email,
    site_banner_on: b.site_banner_on ? 'on' : 'off',
    site_banner_text: t(b.site_banner_text, 200),
    site_banner_link: link,
    comments_mode: COMMENT_MODES.includes(b.comments_mode) ? b.comments_mode : 'open',
    comments_blocklist: String(b.comments_blocklist || '').split(/[,\n]/).map((x) => x.trim().slice(0, 60)).filter(Boolean).slice(0, 300).join(', '),
    tips_open: b.tips_open ? 'on' : 'off',
    notify_popup: b.notify_popup ? 'on' : 'off',
  };
  tx(() => { for (const [k, v] of Object.entries(next)) setSetting(k, v); });
  return '';
}

/** True when a comment contains a word or phrase the admin wants to check first. Whole words only. */
export function hasBlockedWord(text) {
  const words = (s) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const hay = words(text);
  return site('comments_blocklist').split(',').map(words).some((w) => w.trim() && hay.includes(w));
}

/** Numbers for the admin overview. */
export function overviewData(days = 14) {
  const byDay = new Map(db.prepare('SELECT day, COUNT(*) n FROM view_events GROUP BY day').all().map((r) => [r.day, r.n]));
  const dayKey = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
  const reads = Array.from({ length: days }, (_, i) => dayKey(days - 1 - i)).map((day) => ({ day, n: byDay.get(day) || 0 }));
  const n = (sql) => db.prepare(sql).get().n;
  return {
    reads,
    published: n("SELECT COUNT(*) n FROM articles WHERE status = 'published' AND published_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
    scheduled: n("SELECT COUNT(*) n FROM articles WHERE status = 'published' AND published_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')"),
    drafts: n("SELECT COUNT(*) n FROM articles WHERE status = 'draft'"),
    noCover: n("SELECT COUNT(*) n FROM articles WHERE status = 'published' AND cover_image_id IS NULL"),
    pendingComments: n("SELECT COUNT(*) n FROM comments WHERE status = 'pending'"),
    pendingTips: n("SELECT COUNT(*) n FROM submissions WHERE status = 'pending'"),
    newFinds: n("SELECT COUNT(*) n FROM web_finds WHERE status = 'new'"),
    subscribers: n("SELECT COUNT(*) n FROM push_subscribers WHERE status = 'on'"),
    top: db.prepare(`SELECT a.id, a.title, COUNT(*) n FROM view_events v JOIN articles a ON a.id = v.article_id
      WHERE v.day >= ? GROUP BY a.id ORDER BY n DESC, a.title LIMIT 5`).all(dayKey(6)),
    comments: db.prepare(`SELECT c.name, c.body, c.status, c.created_at, a.title FROM comments c JOIN articles a ON a.id = c.article_id
      ORDER BY c.created_at DESC LIMIT 5`).all(),
  };
}
