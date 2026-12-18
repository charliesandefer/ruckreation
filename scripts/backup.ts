// Back up the database and profile pictures.
//   npm run backup                  writes data/backups/<timestamp>/ and keeps the newest 14
//   BACKUP_DIR=/mnt/backups BACKUP_KEEP=30 npm run backup
// Safe to run while the server is up. Run it daily from cron or your host's scheduler, and copy the
// folder off the machine (an object-storage bucket, another host): a backup next to the database
// doesn't survive losing the disk. To restore, stop the server and copy ruckreation.db and avatars/
// back into place (see docs/DEPLOY.md).
import { resolve } from 'node:path';
import { backup } from '../server/backup.ts';
import { openDatabase } from '../server/db.ts';

const root = resolve(import.meta.dirname, '..');
const db = openDatabase(resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db'));
const result = backup(db, {
  backupRoot: resolve(root, process.env.BACKUP_DIR ?? 'data/backups'),
  uploadDir: resolve(root, process.env.UPLOAD_DIR ?? 'data/uploads'),
  now: new Date(),
  keep: Number(process.env.BACKUP_KEEP ?? 14),
});
console.log(`Backed up to ${result.dir}${result.pruned.length ? `; removed ${result.pruned.length} old backup(s)` : ''}`);
db.close();
