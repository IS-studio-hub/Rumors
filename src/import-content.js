// On first start of a fresh server, load content/bundle.json (made by `npm run export-content`).
// Runs only while the database has no articles, so it never overwrites live data.
import fs from 'node:fs';
import path from 'node:path';
import { db, tx, refreshCommentCount, getSetting, setSetting } from './db.js';
import { ROOT, UPLOAD_DIR } from './config.js';

export function importContentIfEmpty() {
  const file = path.join(ROOT, 'content', 'bundle.json');
  if (!fs.existsSync(file) || db.prepare('SELECT COUNT(*) n FROM articles').get().n) return;
  const { articles, images, comments } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const src = path.join(ROOT, 'content', 'uploads');
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(UPLOAD_DIR, f));
  const insert = (table, row) => {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
  };
  tx(() => {
    for (const img of images) insert('images', img);
    for (const a of articles) insert('articles', a);
    for (const c of comments) insert('comments', c);
    for (const a of articles) refreshCommentCount(a.id);
  });
  setSetting('originals_restored', 'yes');
  console.log(`Imported ${articles.length} articles, ${images.length} images and ${comments.length} comments from content/.`);
}

/**
 * One time only: bring back the snapshot articles that the 30-day expiry deleted from this server.
 * Only slugs listed in removed_articles return, so anything an admin deleted by hand stays deleted.
 * They get new ids, because the old ones may have been reused.
 */
export function restoreExpiredOriginals() {
  const file = path.join(ROOT, 'content', 'bundle.json');
  if (getSetting('originals_restored') || !fs.existsSync(file)) return 0;
  const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
  const removed = db.prepare('SELECT 1 FROM removed_articles WHERE slug = ?');
  const exists = db.prepare('SELECT 1 FROM articles WHERE slug = ?');
  const articles = bundle.articles.filter((a) => removed.get(a.slug) && !exists.get(a.slug));
  const insert = (table, { id, ...row }) => {
    const cols = Object.keys(row);
    return Number(db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c])).lastInsertRowid);
  };
  const newIds = new Map();
  const imageId = (oldId) => {
    if (newIds.has(oldId)) return newIds.get(oldId);
    const img = bundle.images.find((i) => i.id === oldId);
    if (!img) return null;
    let id = db.prepare('SELECT id FROM images WHERE base = ?').get(img.base)?.id;
    if (!id) {
      for (const w of JSON.parse(img.widths)) {
        const f = `${img.base}-v${img.version}-${w}.webp`;
        fs.copyFileSync(path.join(ROOT, 'content', 'uploads', f), path.join(UPLOAD_DIR, f));
      }
      id = insert('images', img);
    }
    newIds.set(oldId, id);
    return id;
  };
  tx(() => {
    for (const a of articles) {
      const id = insert('articles', {
        ...a, views: 0, comments_count: 0,
        cover_image_id: a.cover_image_id ? imageId(a.cover_image_id) : null,
        body: a.body.replace(/\(image:(\d+)\)/g, (m, n) => { const to = imageId(Number(n)); return to ? `(image:${to})` : m; }),
      });
      for (const { article_id, ...c } of bundle.comments.filter((x) => x.article_id === a.id)) insert('comments', { ...c, article_id: id });
      refreshCommentCount(id);
      db.prepare('DELETE FROM removed_articles WHERE slug = ?').run(a.slug);
    }
    setSetting('originals_restored', 'yes');
  });
  if (articles.length) console.log(`Restored ${articles.length} expired articles from content/.`);
  return articles.length;
}
