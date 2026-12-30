// Weekly browser notifications (Web Push).
//  - A visitor who says Yes in the pop-up (or turns the switch on at /notifications) is saved in push_subscribers.
//  - Turning them off erases the IP address and push address; the consent dates stay as a record of the choice.
//  - src/automation.js calls sendWeekly() once a week.
import crypto from 'node:crypto';
import * as webpush from 'web-push';
import { db, getSetting, setSetting, tx } from './db.js';
import { config } from './config.js';
import { rankedArticles, getPublishedBySlug } from './articles.js';

/** Bump when the wording of the consent text in the pop-up changes: it is saved with every opt-in. */
export const CONSENT_VERSION = '2026-12-29';
const BATCH = 20;

// ---------- Keys: made once and kept in the database, so subscriptions survive redeploys ----------
function vapidKeys() {
  let saved = getSetting('push_vapid');
  if (!saved) {
    saved = JSON.stringify(webpush.generateVAPIDKeys());
    setSetting('push_vapid', saved);
  }
  return JSON.parse(saved);
}
const keys = vapidKeys();
export const publicKey = keys.publicKey;
// Push services want a contact address. They refuse localhost, so local runs use a placeholder.
const vapidDetails = { ...keys, subject: config.siteUrl.startsWith('https://') ? config.siteUrl : 'https://example.com' };

// ---------- Subscribers ----------
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');

// The server sends requests to the address a browser gives us, so only real push services are accepted.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*google\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)+notify\.windows\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/];

/** Check a PushSubscription sent by a browser. Returns { endpoint, p256dh, auth } or null. */
export function cleanSubscription(s) {
  const endpoint = String(s?.endpoint || '');
  const p256dh = String(s?.keys?.p256dh || '');
  const auth = String(s?.keys?.auth || '');
  if (endpoint.length > 1000) return null;
  let u;
  try { u = new URL(endpoint); } catch { return null; }
  if (u.protocol !== 'https:' || u.port || u.username || !PUSH_HOSTS.some((h) => h.test(u.hostname))) return null;
  if (Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(auth, 'base64url').length !== 16) return null;
  return { endpoint: u.href, p256dh, auth };
}

/** Save a visitor's Yes. `deviceId` is the random id in their cookie. */
export function subscribe({ deviceId, ip, device, sub }) {
  const id = hash(deviceId);
  tx(() => {
    db.prepare('DELETE FROM push_subscribers WHERE endpoint = ? AND device_hash <> ?').run(sub.endpoint, id); // same browser, lost cookie
    db.prepare(`INSERT INTO push_subscribers (device_hash, status, device, ip, endpoint, p256dh, auth, cookie_consent, storage_consent, consent_version, consent_at)
      VALUES (?, 'on', ?, ?, ?, ?, ?, 1, 1, ?, ?)
      ON CONFLICT(device_hash) DO UPDATE SET status = 'on', device = excluded.device, ip = excluded.ip, endpoint = excluded.endpoint,
        p256dh = excluded.p256dh, auth = excluded.auth, cookie_consent = 1, storage_consent = 1,
        consent_version = excluded.consent_version, consent_at = excluded.consent_at, off_at = NULL`)
      .run(id, device, ip, sub.endpoint, sub.p256dh, sub.auth, CONSENT_VERSION, new Date().toISOString());
  });
}

const OFF = "UPDATE push_subscribers SET status = 'off', off_at = ?, ip = NULL, endpoint = NULL, p256dh = NULL, auth = NULL WHERE status = 'on'";

/** Turn off by cookie and/or push address (either one is enough, in case the visitor cleared their cookies). */
export function unsubscribe({ deviceId, endpoint }) {
  db.prepare(`${OFF} AND (device_hash = ? OR endpoint = ?)`)
    .run(new Date().toISOString(), deviceId ? hash(deviceId) : '', String(endpoint || ''));
}

/** The browser replaced its push address by itself. Only updates a device that is already on. */
export function refresh({ deviceId, sub }) {
  if (!deviceId) return;
  db.prepare("UPDATE OR REPLACE push_subscribers SET endpoint = ?, p256dh = ?, auth = ? WHERE device_hash = ? AND status = 'on'")
    .run(sub.endpoint, sub.p256dh, sub.auth, hash(deviceId));
}

export const isSubscribed = (deviceId, endpoint) => !!db.prepare("SELECT 1 FROM push_subscribers WHERE status = 'on' AND endpoint = ? AND device_hash = ?")
  .get(String(endpoint || ''), deviceId ? hash(deviceId) : '');

export function pushStatus() {
  const by = Object.fromEntries(db.prepare("SELECT device, COUNT(*) n FROM push_subscribers WHERE status = 'on' GROUP BY device").all().map((r) => [r.device, r.n]));
  return { mobile: by.mobile || 0, desktop: by.desktop || 0, last: getSetting('push_last') };
}

// ---------- Sending ----------

/** This week's automatic article if there is one, otherwise the top trending story. */
export function weeklyMessage() {
  const { trending } = rankedArticles();
  let weekly = null;
  try {
    const w = JSON.parse(getSetting('weekly_last_article') || 'null');
    if (w && Date.now() - new Date(w.at).getTime() < 6 * 864e5) weekly = getPublishedBySlug(w.slug);
  } catch { /* fall back to trending */ }
  const a = weekly || trending[0];
  if (!a) return null;
  return { title: 'This week in Toronto', body: `${a.fiction ? 'Fiction: ' : ''}${a.title}`, url: `/rumor/${a.slug}` };
}

let sending = false;
/**
 * Send this week's notification to every device that hasn't had it yet.
 * Resolves to { sent, removed, failed }; failed devices are picked up by the next call.
 */
export async function sendWeekly(week) {
  if (sending) return null;
  const message = weeklyMessage();
  if (!message) return null;
  sending = true;
  const total = { sent: 0, removed: 0, failed: 0 };
  try {
    const rows = db.prepare("SELECT * FROM push_subscribers WHERE status = 'on' AND last_week <> ? ORDER BY id").all(week);
    const payload = JSON.stringify(message);
    const sendOne = async (r) => {
      try {
        await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, payload,
          { vapidDetails, TTL: 3 * 86400, topic: 'weekly', timeout: 10_000 });
        db.prepare('UPDATE push_subscribers SET last_week = ?, last_sent_at = ? WHERE id = ?').run(week, new Date().toISOString(), r.id);
        total.sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) { // the browser no longer accepts notifications
          db.prepare(`${OFF} AND id = ? AND endpoint = ?`).run(new Date().toISOString(), r.id, r.endpoint);
          total.removed++;
        } else {
          total.failed++;
          console.error(`Notification failed (${new URL(r.endpoint).hostname}): ${e.statusCode || e.message}`);
        }
      }
    };
    for (let i = 0; i < rows.length; i += BATCH) await Promise.all(rows.slice(i, i + BATCH).map(sendOne));
    if (rows.length) {
      setSetting('push_last', JSON.stringify({ ...total, at: new Date().toISOString() }));
      console.log(`Weekly notification: ${total.sent} sent, ${total.removed} removed, ${total.failed} failed.`);
    }
    return total;
  } finally { sending = false; }
}
