import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backup } from '../server/backup.ts';
import { openDatabase } from '../server/db.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ruck-backup-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('backup', () => {
  it('writes a restorable copy of a live database, plus profile pictures', () => {
    const file = join(dir, 'live.db');
    const db = openDatabase(file);
    db.prepare("INSERT INTO users (email, password_hash) VALUES ('keep@example.com', 'x')").run();
    mkdirSync(join(dir, 'uploads', 'avatars'), { recursive: true });
    writeFileSync(join(dir, 'uploads', 'avatars', 'a.png'), 'png');

    const r = backup(db, { backupRoot: join(dir, 'backups'), uploadDir: join(dir, 'uploads'), now: new Date('2026-12-08T10:00:00Z'), keep: 5 });
    db.prepare("INSERT INTO users (email, password_hash) VALUES ('later@example.com', 'x')").run(); // after the snapshot

    expect(existsSync(join(r.dir, 'avatars', 'a.png'))).toBe(true);
    const copy = new DatabaseSync(join(r.dir, 'ruckreation.db'));
    expect((copy.prepare('SELECT email FROM users ORDER BY id').all() as { email: string }[]).map((u) => u.email)).toEqual(['keep@example.com']);
    expect(copy.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get()).toMatchObject({ n: expect.any(Number) });
    copy.close();
    db.close();
  });

  it('keeps only the newest N and works with no pictures yet', () => {
    const db = openDatabase(join(dir, 'live.db'));
    const opts = (day: number) => ({ backupRoot: join(dir, 'backups'), uploadDir: join(dir, 'none'), now: new Date(`2026-12-${String(day).padStart(2, '0')}T10:00:00Z`), keep: 2 });
    backup(db, opts(1));
    backup(db, opts(2));
    const third = backup(db, opts(3));
    expect(third.pruned).toHaveLength(1);
    expect(readdirSync(join(dir, 'backups')).sort()).toEqual(['2026-12-02T10-00-00-000Z', '2026-12-03T10-00-00-000Z']);
    db.close();
  });
});
