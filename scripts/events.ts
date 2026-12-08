// Operator CLI for events.
//   npm run events -- add --area austin-tx --activity bar-trivia-night --title "Trivia" \
//        --starts "2026-12-20 19:30" --tz America/Chicago --url https://example.com [--venue Name] [--ends "..."]
//   npm run events -- list [--manual]       upcoming events with their ids
//   npm run events -- remove <id>           delete a hand-added event
//   npm run events -- import                import every calendar feed in event-feeds.json now
//   npm run events -- feeds                 show configured feeds and their last import
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from '../server/db.ts';
import { importFeeds, loadFeedConfig } from '../server/events/feeds.ts';
import { addManualEvent, listEvents, ManualEventError, parseWhen, removeManualEvent } from '../server/events/manual.ts';

const root = resolve(import.meta.dirname, '..');
const db = openDatabase(resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db'));
const feedFile = resolve(root, process.env.EVENT_FEEDS_FILE ?? 'event-feeds.json');
const [cmd, ...rest] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

try {
  if (cmd === 'add') {
    const { values } = parseArgs({
      args: rest,
      options: {
        area: { type: 'string' },
        activity: { type: 'string' },
        title: { type: 'string' },
        starts: { type: 'string' },
        ends: { type: 'string' },
        tz: { type: 'string' },
        venue: { type: 'string' },
        url: { type: 'string' },
      },
    });
    for (const k of ['area', 'activity', 'title', 'starts', 'url'] as const) if (!values[k]) fail(`Missing --${k}. See the usage at the top of scripts/events.ts.`);
    const id = addManualEvent(
      db,
      {
        area: values.area!,
        activity: values.activity!,
        title: values.title!,
        startsAt: parseWhen(values.starts!, values.tz),
        endsAt: values.ends ? parseWhen(values.ends, values.tz) : null,
        venue: values.venue,
        url: values.url!,
      },
      new Date(),
    );
    console.log(`Added event #${id}.`);
  } else if (cmd === 'list') {
    const rows = listEvents(db, { manualOnly: rest.includes('--manual') });
    if (rows.length) console.table(rows);
    else console.log('No events.');
  } else if (cmd === 'remove') {
    const id = Number(rest[0]);
    if (!Number.isInteger(id)) fail('Usage: npm run events -- remove <id>');
    console.log(removeManualEvent(db, id) ? `Removed event #${id}.` : `No hand-added event #${id} (feed events are managed by their feed).`);
  } else if (cmd === 'import') {
    const { feeds, errors } = loadFeedConfig(feedFile);
    for (const e of errors) console.error(`${feedFile}: ${e}`);
    if (!feeds.length) fail(errors.length ? 'No usable feeds.' : `No feeds configured. Add some to ${feedFile} (see the README).`);
    for (const r of await importFeeds(db, feeds, { now: () => new Date(), minIntervalHours: 0 })) {
      console.log(r.ok ? `${r.feedId}: ${r.events} upcoming events` : `${r.feedId}: FAILED: ${r.error}`);
    }
  } else if (cmd === 'feeds') {
    const { feeds, errors } = loadFeedConfig(feedFile);
    for (const e of errors) console.error(`${feedFile}: ${e}`);
    const runs = db.prepare('SELECT feed_id, fetched_at, event_count, error FROM event_feed_runs').all() as { feed_id: string }[];
    console.table(feeds.map((f) => ({ id: f.id, area: f.area, activity: f.activity, ...(runs.find((r) => r.feed_id === f.id) ?? {}) })));
  } else {
    console.log('Usage: npm run events -- add | list | remove <id> | import | feeds');
    process.exit(cmd ? 1 : 0);
  }
} catch (e) {
  if (e instanceof ManualEventError) fail(e.message);
  throw e;
}
