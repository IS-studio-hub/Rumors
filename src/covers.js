// Cover photos: finds a freely licensed one, saves it, and keeps retrying for articles that have none.
import { db } from './db.js';
import { list } from './html.js';
import { createImage, deleteImage } from './images.js';
import { categoriesOf } from './categories.js';
import { findCoverImage } from './image-finder.js';

/** Find and save a cover. Returns the image id, or null if nothing free fits. */
export async function coverFor({ personAlt = '', ...about }) {
  const used = new Set(db.prepare('SELECT original_name FROM images').all().map((i) => i.original_name));
  const found = await findCoverImage({ ...about, used });
  if (!found) return null;
  // Describe what the photo really shows: the person, or the place named in the file title.
  const alt = found.isPerson ? personAlt || found.subject : found.fileName.replace(/\.\w+$/, '').replace(/_/g, ' ').replace(/\s*\(\d+\)$/, '');
  return (await createImage(found.buffer, { originalName: found.fileName, alt, credit: found.credit })).id;
}

const PER_RUN = 3;
let running = false;
/** Give published articles without a cover one, a few at a time. Stops if Wikimedia is busy; the next run continues. */
export async function fillMissingCovers() {
  if (running) return 0;
  running = true;
  let added = 0;
  try {
    const bare = db.prepare("SELECT * FROM articles WHERE status = 'published' AND cover_image_id IS NULL ORDER BY published_at DESC LIMIT ?").all(PER_RUN);
    for (const a of bare) {
      const id = await coverFor({ celebrities: list(a.celebrities), place: a.location_name, neighbourhood: a.neighbourhood, section: categoriesOf(a)[0] });
      if (!id) continue;
      // An editor may have chosen a cover meanwhile: theirs wins.
      if (db.prepare('UPDATE articles SET cover_image_id = ? WHERE id = ? AND cover_image_id IS NULL').run(id, a.id).changes) { added++; console.log(`Cover photo added: ${a.title}`); } else deleteImage(id);
    }
  } finally { running = false; }
  return added;
}
