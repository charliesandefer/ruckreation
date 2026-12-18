// Operator CLI for invite-only sign-up. People can only create an account with a code from here.
//   npm run invites -- create ["who it's for"] [--uses 1] [--days 14]
//   npm run invites -- list
//   npm run invites -- revoke <id>
// The code is shown once, when you create it; only its hash is stored.
import { resolve } from 'node:path';
import { openDatabase } from '../server/db.ts';
import { createInvite, listInvites, revokeInvite } from '../server/invites.ts';

const root = resolve(import.meta.dirname, '..');
const db = openDatabase(resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db'));
const [cmd, ...args] = process.argv.slice(2);

const flag = (name: string): number | undefined => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const n = Number(args[i + 1]);
  if (!Number.isFinite(n)) {
    console.error(`--${name} needs a number.`);
    process.exit(1);
  }
  return n;
};

try {
  if (cmd === 'create') {
    const uses = flag('uses');
    const days = flag('days');
    const skip = new Set<number>();
    for (const f of ['--uses', '--days']) {
      const i = args.indexOf(f);
      if (i !== -1) skip.add(i).add(i + 1);
    }
    const label = args.filter((_, i) => !skip.has(i)).join(' ');
    const inv = createInvite(db, { label, maxUses: uses, days });
    const appUrl = process.env.APP_URL?.trim();
    console.log(`Invite #${inv.id}${label ? ` (${label})` : ''}`);
    console.log(`  Code: ${inv.code}`);
    if (appUrl) console.log(`  Link: ${appUrl.replace(/\/$/, '')}/signup?invite=${inv.code}`);
    console.log(`  Works ${uses ?? 1} time${(uses ?? 1) === 1 ? '' : 's'}${inv.expiresAt ? `, until ${inv.expiresAt.slice(0, 10)}` : ', with no expiry'}.`);
    console.log('Copy it now: only a hash is stored, so it can’t be shown again.');
  } else if (cmd === 'list') {
    const rows = listInvites(db);
    if (!rows.length) console.log('No invites yet. Create one with: npm run invites -- create "Sam"');
    else console.table(rows.map((r) => ({ id: r.id, label: r.label ?? '', used: `${r.uses}/${r.maxUses}`, status: r.status, created: r.createdAt.slice(0, 10), expires: r.expiresAt?.slice(0, 10) ?? '' })));
  } else if (cmd === 'revoke') {
    const id = Number(args[0]);
    if (!Number.isInteger(id) || id < 1) throw new Error('Usage: revoke <invite id> (see: list)');
    console.log(revokeInvite(db, id) ? `Revoked invite #${id}.` : `Invite #${id} doesn’t exist or was already revoked.`);
  } else {
    console.log('Usage: npm run invites -- create ["note"] [--uses N] [--days N] | list | revoke <id>');
    process.exit(cmd ? 1 : 0);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
