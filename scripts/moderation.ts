// Operator CLI for moderation. Reports come from users (the Report buttons next to other people's
// ratings and attendee lists); nothing happens to anyone until you act here.
//   npm run moderation -- reports [--all]         open reports (or all), newest last
//   npm run moderation -- remove-picture <user>   delete someone's profile picture
//   npm run moderation -- rename <user> "Name"    replace someone's display name
//   npm run moderation -- hide-review <user> <activity>   make a review private
//   npm run moderation -- remove-comment <user> <activity>   delete the comment on a review (stars stay)
//   npm run moderation -- suspend <user>          sign out, block sign-in, hide from all public views
//   npm run moderation -- unsuspend <user>
//   npm run moderation -- resolve <report> ["what you did"]
//   npm run moderation -- flagged-places          businesses users marked "doesn't match this activity"
//   npm run moderation -- restore-place <activity-id-slug> <google-place-id>   forget those reports
import { resolve } from 'node:path';
import { openDatabase } from '../server/db.ts';
import { loadPlacesConfig } from '../server/places/config.ts';
import { clearPlaceReports, listFlaggedPlaces } from '../server/places/mismatch.ts';
import {
  hideReview,
  listReports,
  removeComment,
  ModerationError,
  removePicture,
  renameUser,
  resolveReport,
  suspendUser,
  unsuspendUser,
} from '../server/moderation.ts';

const root = resolve(import.meta.dirname, '..');
const db = openDatabase(resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db'));
const uploadDir = resolve(root, process.env.UPLOAD_DIR ?? 'data/uploads');
const [cmd, ...args] = process.argv.slice(2);
const num = (v: string | undefined, what: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) {
    console.error(`Expected ${what} (a number).`);
    process.exit(1);
  }
  return n;
};

try {
  if (cmd === 'reports') {
    const rows = listReports(db, { includeResolved: args.includes('--all') });
    if (!rows.length) console.log('No open reports.');
    for (const r of rows) {
      console.log(
        `#${r.id} [${r.status}] ${r.reason} about user ${r.targetId} "${r.targetName}" <${r.targetEmail}>` +
          `${r.activityId ? ` (review on activity ${r.activityId})` : ''}${r.targetSuspended ? ' [SUSPENDED]' : ''}\n` +
          `    ${r.createdAt}, from user ${r.reporterId}; ${r.openReportsAboutTarget} open report(s) about this person` +
          `${r.note ? `\n    note: "${r.note}"` : ''}${r.reviewComment ? `\n    comment: "${r.reviewComment}"` : ''}`,
      );
    }
  } else if (cmd === 'remove-picture') {
    console.log((await removePicture(db, num(args[0], 'a user id'), uploadDir)) ? 'Picture removed.' : 'They had no picture.');
  } else if (cmd === 'rename') {
    renameUser(db, num(args[0], 'a user id'), args.slice(1).join(' '));
    console.log('Renamed.');
  } else if (cmd === 'hide-review') {
    hideReview(db, num(args[0], 'a user id'), num(args[1], 'an activity id'));
    console.log('Review is now private.');
  } else if (cmd === 'remove-comment') {
    removeComment(db, num(args[0], 'a user id'), num(args[1], 'an activity id'));
    console.log('Comment removed; the stars are unchanged.');
  } else if (cmd === 'suspend') {
    suspendUser(db, num(args[0], 'a user id'), new Date());
    console.log('Suspended: signed out everywhere and hidden from public views. Undo with `unsuspend`.');
  } else if (cmd === 'unsuspend') {
    unsuspendUser(db, num(args[0], 'a user id'));
    console.log('Unsuspended.');
  } else if (cmd === 'flagged-places') {
    const hideAfter = loadPlacesConfig().hideAfterReports;
    const rows = listFlaggedPlaces(db, hideAfter);
    if (!rows.length) console.log('No businesses have been flagged.');
    for (const r of rows) {
      console.log(
        `${r.hidden ? '[HIDDEN FOR EVERYONE]' : '[hidden only for reporters]'} "${r.activity}" (${r.templateId}): ${r.reports} report(s)\n` +
          `    https://www.google.com/maps/search/?api=1&query=Google+Maps&query_place_id=${encodeURIComponent(r.googlePlaceId)}\n` +
          `    restore: npm run moderation -- restore-place ${r.templateId} ${r.googlePlaceId}`,
      );
    }
  } else if (cmd === 'restore-place') {
    const n = clearPlaceReports(db, args[0] ?? '', args[1] ?? '');
    console.log(n ? `Cleared ${n} report(s); the business is back.` : 'No such flagged business.');
  } else if (cmd === 'resolve') {
    resolveReport(db, num(args[0], 'a report id'), args.slice(1).join(' '), new Date());
    console.log('Report resolved.');
  } else {
    console.log('Usage: npm run moderation -- reports | remove-picture | rename | hide-review | remove-comment | suspend | unsuspend | resolve | flagged-places | restore-place');
    process.exit(cmd ? 1 : 0);
  }
} catch (e) {
  if (e instanceof ModerationError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
