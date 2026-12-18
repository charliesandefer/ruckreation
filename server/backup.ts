import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { DB } from './db.ts';

export interface BackupResult {
  dir: string;
  pruned: string[];
}

/**
 * Snapshot the database (a consistent single file, safe while the server is running) and the
 * uploaded profile pictures into `<backupRoot>/<timestamp>/`, then keep only the newest `keep`.
 */
export function backup(db: DB, opts: { backupRoot: string; uploadDir: string; now: Date; keep: number }): BackupResult {
  const stamp = opts.now.toISOString().replace(/[:.]/g, '-');
  const dir = join(opts.backupRoot, stamp);
  mkdirSync(dir, { recursive: true });
  db.exec(`VACUUM INTO '${join(dir, 'ruckreation.db').replace(/'/g, "''")}'`);
  const avatars = join(opts.uploadDir, 'avatars');
  if (existsSync(avatars)) cpSync(avatars, join(dir, 'avatars'), { recursive: true });

  const all = readdirSync(opts.backupRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}T/.test(d.name))
    .map((d) => d.name)
    .sort();
  const pruned = all.slice(0, Math.max(0, all.length - Math.max(1, opts.keep)));
  for (const name of pruned) rmSync(join(opts.backupRoot, name), { recursive: true, force: true });
  return { dir, pruned };
}
