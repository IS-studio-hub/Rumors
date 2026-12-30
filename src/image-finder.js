// Finds a cover photo that is free to reuse (CC0, CC BY, CC BY-SA or public domain) on
// Wikimedia Commons, so the site doesn't copy copyrighted press photos. The credit line the
// licence requires is returned with the image.
import sharp from 'sharp';

const UA = 'RumorsCMS/1.0 (self-hosted news site; image lookup)';
const FREE = /^(cc0|cc[ -]by(-sa)?([ -]\d\.\d)?|public domain|pd\b|pdm)/i;

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (res.status === 429 || res.status >= 500) throw new Busy(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  // A busy search answers 200 with an error inside. That is not "no photo exists".
  if (/^cirrussearch/.test(json.error?.code)) throw new SearchBusy(json.error.code);
  if (json.error) throw new Busy(json.error.code || 'API error');
  return json;
}
/** Wikimedia is overloaded or asked us to slow down: stop, and try again later. */
export class Busy extends Error {}
/** Only the search is overloaded; browsing photo categories still works. */
class SearchBusy extends Error {}
const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const INFO = 'prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1600&format=json&formatversion=2&origin=*';

function usable(page) {
  const ii = page?.imageinfo?.[0];
  if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime) || ii.width < 700) return null;
  const meta = ii.extmetadata || {};
  const license = strip(meta.LicenseShortName?.value);
  if (!FREE.test(license) || /non-?free|fair use/i.test(`${license} ${strip(meta.UsageTerms?.value)}`)) return null;
  const artist = strip(meta.Artist?.value).slice(0, 80) || 'Unknown photographer';
  return { url: ii.thumburl || ii.url, fileName: page.title.replace(/^File:/, ''), credit: `Photo: ${artist} / ${license} via Wikimedia Commons`.slice(0, 200), width: ii.width, height: ii.height };
}

/** The lead photo of the person's English Wikipedia article, if it is freely licensed. */
async function wikipediaPortrait(name) {
  const q = await getJson(`https://en.wikipedia.org/w/api.php?action=query&prop=pageimages&piprop=name&redirects=1&format=json&formatversion=2&origin=*&titles=${encodeURIComponent(name)}`);
  const file = q?.query?.pages?.[0]?.pageimage;
  if (!file) return null;
  const c = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(`File:${file}`)}&${INFO}`);
  return usable(c?.query?.pages?.[0]); // missing on Commons = a local "fair use" file, which we skip
}

async function commonsSearch(query, ok = () => true) {
  const c = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}&${INFO}`);
  const pages = (c?.query?.pages || []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const hits = pages.map(usable).filter((h) => h && ok(h));
  return hits.find((h) => h.width >= h.height) || hits[0] || null; // prefer landscape
}

/** Landscape photos from a Commons category. Doesn't use the search, so it works while that is overloaded. */
async function commonsCategory(category, ok) {
  const c = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&generator=categorymembers&gcmtype=file&gcmlimit=50&gcmtitle=${encodeURIComponent(`Category:${category}`)}&${INFO}`);
  return (c?.query?.pages || []).map(usable).find((h) => h && h.width >= h.height && h.width <= h.height * 2.2 && ok(h)) || null;
}

async function download(hit) {
  const res = await fetch(hit.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 20 * 1024 * 1024) throw new Error('Image too large');
  // Tall portraits make awkward covers: crop to 4:3 around the most interesting area (usually the face).
  const meta = await sharp(buf).metadata();
  if (meta.width && meta.height && meta.height > meta.width * 0.9) {
    return sharp(buf).rotate().resize({ width: meta.width, height: Math.round(meta.width * 0.75), fit: 'cover', position: sharp.strategy.attention }).jpeg({ quality: 90 }).toBuffer();
  }
  return buf;
}

// Venues whose photos are in a Commons category (rooms use their building's).
const VENUE_CATEGORIES = { 'drake underground': 'Drake Hotel (Toronto)', 'drake hotel': 'Drake Hotel (Toronto)', 'the drake hotel': 'Drake Hotel (Toronto)' };
const plain = (t) => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ');

/**
 * Try the celebrity first, then the venue, the neighbourhood, and a general Toronto photo.
 * `used` = file names already on the site, so photos of places don't repeat.
 * Returns null if nothing free fits. Throws Busy if Wikimedia asks us to come back later.
 */
export async function findCoverImage({ celebrities = [], place = '', neighbourhood = '', section = '', used = new Set() }) {
  const attempts = [];
  const fresh = (h) => !used.has(h.fileName);
  for (const name of celebrities.slice(0, 2)) {
    const last = plain(name).trim().split(' ').at(-1);
    attempts.push({ subject: name, isPerson: true, run: () => wikipediaPortrait(name) });
    // The file must carry the person's name, so a search can't return a photo of someone else.
    attempts.push({ subject: name, isPerson: true, search: true, run: () => commonsSearch(`"${name}"`, (h) => plain(h.fileName).split(' ').includes(last)) });
  }
  const known = VENUE_CATEGORIES[place.toLowerCase()];
  if (known) attempts.push({ subject: place, run: () => commonsCategory(known, fresh) });
  if (place) attempts.push({ subject: place, search: true, run: () => commonsSearch(`"${place}" Toronto`, fresh) });
  if (neighbourhood) attempts.push({ subject: neighbourhood, search: true, run: () => commonsSearch(`"${neighbourhood}" Toronto`, fresh) });
  // Nothing closer: a general Toronto photo.
  for (const c of [...(section === 'nightlife' ? ['Night in Toronto'] : []), 'Skyline of Toronto']) attempts.push({ subject: 'Toronto', run: () => commonsCategory(c, fresh) });
  let searchBusy = false;
  for (const a of attempts) {
    if (a.search && searchBusy) continue;
    try {
      const hit = await a.run();
      if (hit) return { ...hit, credit: a.isPerson ? hit.credit : `File photo. ${hit.credit}`.slice(0, 200), buffer: await download(hit), subject: a.subject, isPerson: Boolean(a.isPerson) };
    } catch (e) {
      if (e instanceof Busy) throw e;
      if (e instanceof SearchBusy) searchBusy = true;
      console.warn(`Image lookup (${a.subject}):`, e.message);
    }
    await new Promise((r) => setTimeout(r, 1000)); // be polite
  }
  return null;
}
