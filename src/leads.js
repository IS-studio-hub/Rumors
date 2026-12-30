// Leads for the 30-per-section top-up. Web radar only keeps sightings from the last week, which is a
// handful of stories. This searches a year of real Toronto news for each section. The AI writer still has
// to confirm every story in published reports, and gives the real date, so older news is never passed off as new.
import { db, getSetting, setSetting } from './db.js';
import { fetchFeed, googleNews, parseFeed, similar, titleKey } from './radar.js';

const LOOK_BACK_DAYS = 365;
const ENOUGH = 8; // search again when a section has fewer unused leads than this

const Q = {
  'celebrity-sightings': ['celebrity spotted in Toronto', 'actor spotted Toronto', 'singer spotted Toronto', 'celebrities in Toronto this week', 'celebrity visits Toronto', 'star filming in Toronto spotted', 'celebrity courtside Raptors game', 'celebrity Blue Jays game Rogers Centre', 'TIFF celebrities spotted Toronto', 'Drake Toronto appearance'],
  'hot-spots': ['celebrity restaurant Toronto', 'celebrity chef Toronto restaurant opening', 'Drake restaurant Toronto', 'celebrity dined Toronto restaurant', 'Toronto restaurant celebrities love', 'Toronto hotel celebrities', 'Yorkville restaurant celebrity', 'celebrity-owned restaurant Toronto', 'King West restaurant opening', 'Toronto bar opening celebrity'],
  entertainment: ['Toronto concert announced', 'Rogers Stadium Toronto concert', 'Scotiabank Arena concert', 'TIFF premiere stars', 'Toronto red carpet', 'filming in Toronto series star', 'Toronto film premiere cast', 'Juno Awards Toronto artist', 'The Weeknd Toronto', 'Toronto musical Mirvish star'],
  influencers: ['Toronto influencer', 'Toronto TikToker', 'Toronto YouTuber', 'Toronto content creator', 'Toronto Instagram creator', 'Toronto streamer Twitch', 'Toronto food influencer', 'Canadian TikTok star Toronto', 'Toronto podcaster', 'influencer event Toronto', 'Toronto comedian viral video', 'Toronto creator viral'],
  nightlife: ['Toronto nightclub', 'Toronto nightclub opening', 'Toronto club celebrity party', 'Toronto after-party', 'Toronto DJ set', 'Toronto rave electronic music', 'King West nightclub', 'Toronto cocktail bar opening', 'Toronto rooftop bar', 'Toronto late night bar', 'Toronto drag show star', 'Toronto New Year party headliner'],
};
const TORONTO = /\b(toronto|torontonians?|tiff|yorkville|king west|queen west|ossington|scarborough|etobicoke|north york|mississauga|scotiabank arena|rogers (centre|stadium)|massey hall|budweiser stage|raptors|blue jays|leafs)\b/i;
// Never leads: crime, tragedy, health and private life. Also lists, ads and non-stories.
const NOT_OURS = /\b(shooting|shot|stabb\w*|murder\w*|homicide|police|arrest\w*|charged|charges|court|lawsuit|sues?|sued|trial|assault\w*|robbery|theft|fraud|scam|crash|killed|dead|death|dies|died|obituary|funeral|fire|cancer|hospital\w*|overdose|drugs?|pregnan\w*|divorce\w*|split|breakup|affair|missing|war|election|mayor|horoscope|lottery|weather|storm|real estate|condo|mortgage|stocks?|giveaway|coupon|jobs?|hiring|things to do|best \d+|\d+ best|\d+ (things|places|events|spots|restaurants|bars))\b/i;
// The story must really be about the section's subject.
const FITS = {
  influencers: /\b(influencers?|tiktok\w*|youtube\w*|creators?|instagram\w*|streamers?|twitch|podcast\w*|viral|blogger)\b/i,
  nightlife: /\b(night ?clubs?|clubs?|nightlife|bars?|lounge|part(y|ies)|dj|rave|cocktails?|rooftop|late[- ]night|drag|dance ?floor|electronic)\b/i,
  'hot-spots': /\b(restaurants?|bars?|chef|hotels?|caf[eé]|dining|dined|dinner|eatery|steakhouse|clubs?|menu|bakery|pizzeria|food)\b/i,
};

db.exec(`CREATE TABLE IF NOT EXISTS section_leads (
  id INTEGER PRIMARY KEY, section TEXT NOT NULL, url TEXT NOT NULL UNIQUE, title_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', snippet TEXT NOT NULL DEFAULT '', published_at TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','used','rejected')), article_id INTEGER,
  found_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`);

export const unusedLeads = (section) => db.prepare("SELECT COUNT(*) n FROM section_leads WHERE section = ? AND status = 'new'").get(section).n;
/** Newest news first. */
export const nextLead = (section) => db.prepare("SELECT * FROM section_leads WHERE section = ? AND status = 'new' ORDER BY published_at DESC, id LIMIT 1").get(section);
export const markLead = (id, status, articleId = null) => db.prepare('UPDATE section_leads SET status = ?, article_id = ? WHERE id = ?').run(status, articleId, id);

export function keepLead(section, item) {
  const text = `${item.title} ${item.snippet}`;
  if (!item.published_at || Date.now() - new Date(item.published_at).getTime() > LOOK_BACK_DAYS * 864e5) return false;
  if (!TORONTO.test(text) || NOT_OURS.test(text) || (FITS[section] && !FITS[section].test(text))) return false;
  const known = db.prepare('SELECT title FROM section_leads UNION ALL SELECT title FROM articles WHERE fiction = 0').all();
  if (known.some((k) => similar(k.title, item.title) >= 0.5)) return false; // same news from another outlet
  return db.prepare('INSERT OR IGNORE INTO section_leads (section, url, title_key, title, source, snippet, published_at) VALUES (?,?,?,?,?,?,?)')
    .run(section, item.link, titleKey(item.title), item.title.slice(0, 300), item.source.slice(0, 120), item.snippet, item.published_at).changes > 0;
}

let running = false;
const todayKey = () => new Date().toISOString().slice(0, 10);
export const leadsWanted = (section) => !running && Boolean(Q[section]) && unusedLeads(section) < ENOUGH && getSetting(`leads_${section}`) !== todayKey();

/** Search for one section, at most once a day each. Returns the number of new leads. */
export async function findLeads(section) {
  if (!leadsWanted(section)) return 0;
  running = true;
  let added = 0; let failed = 0;
  try {
    for (const q of Q[section]) {
      try { for (const item of parseFeed(await fetchFeed(googleNews(q, LOOK_BACK_DAYS)), '')) if (keepLead(section, item)) added++; } catch (e) { failed++; console.warn(`Lead search (${q}):`, e.message); }
      await new Promise((r) => setTimeout(r, 1200)); // be polite
    }
    if (failed < Q[section].length) setSetting(`leads_${section}`, todayKey());
  } finally { running = false; }
  console.log(`Lead search for ${section}: ${added} new.`);
  return added;
}
