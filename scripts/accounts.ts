// Operator CLI for accounts, for when the app has no email set up.
//   npm run accounts -- reset-password <email>
// Prints a new random password for that account (shown once, not stored) and signs the person out
// everywhere. Tell them the password privately; there is no change-password screen yet, so they keep it.
import { resolve } from 'node:path';
import { openDatabase } from '../server/db.ts';
import { operatorResetPassword } from '../server/accounts.ts';

const root = resolve(import.meta.dirname, '..');
const db = openDatabase(resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db'));
const [cmd, ...args] = process.argv.slice(2);

try {
  if (cmd === 'reset-password') {
    const email = args[0];
    if (!email) throw new Error('Usage: reset-password <email>');
    const password = await operatorResetPassword(db, email, new Date());
    console.log(`New password for ${email.trim()}: ${password}`);
    console.log('They are signed out everywhere. Pass it on privately; it is shown only now.');
  } else {
    console.log('Usage: npm run accounts -- reset-password <email>');
    process.exit(cmd ? 1 : 0);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
