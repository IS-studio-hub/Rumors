// Full backup for the admin: the database, uploaded images and reader tip files in one .tar.gz.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { db } from './db.js';
import { UPLOAD_DIR } from './config.js';
import { SUB_DIR } from './submissions.js';

export function sendBackup(res, next) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rumors-backup-'));
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    const file = path.join(dir, 'rumors.db');
    db.prepare('VACUUM INTO ?').run(file); // a consistent copy, even while the site is in use
    const copy = new DatabaseSync(file);
    copy.exec('DELETE FROM sessions'); // sign-ins don't belong in a backup
    copy.close();
    fs.symlinkSync(UPLOAD_DIR, path.join(dir, 'uploads'));
    fs.symlinkSync(SUB_DIR, path.join(dir, 'submissions'));
  } catch (e) { cleanup(); return next(e); }

  const tar = spawn('tar', ['-czhf', '-', '-C', dir, 'rumors.db', 'uploads', 'submissions'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  tar.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  tar.on('error', (e) => { cleanup(); if (res.headersSent) res.destroy(e); else next(e); });
  tar.stdout.once('data', (first) => {
    res.set({ 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="rumors-backup-${new Date().toISOString().slice(0, 10)}.tar.gz"` });
    res.write(first);
    tar.stdout.pipe(res, { end: false });
  });
  tar.on('close', (code) => {
    cleanup();
    if (code === 0) return res.end();
    console.error('Backup failed:', stderr);
    if (res.headersSent) res.destroy(); // a cut-off download shows as failed, not as a good backup
    else if (!res.destroyed) next(new Error('Backup failed'));
  });
  res.on('close', () => { if (!res.writableFinished) tar.kill(); });
}
