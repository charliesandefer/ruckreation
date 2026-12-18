// Operator CLI for Places data.
//   npm run places -- seed "Austin, TX"     fetch (or re-fetch) one city now
//   npm run places -- refresh               refresh every area that is due
//   npm run places -- status                show areas, last refresh and API usage this month
import { resolve } from 'node:path';
import { openDatabase } from '../server/db.ts';
import { findCity, searchCities } from '../server/cities.ts';
import { loadPlacesConfig } from '../server/places/config.ts';
import { areaKey, upsertArea } from '../server/places/areas.ts';
import { dueAreas, ingestArea, refreshDueAreas } from '../server/places/ingest.ts';
import { createPlacesService } from '../server/places/service.ts';

const root = resolve(import.meta.dirname, '..');
const db = openDatabase(resolve(root, process.env.DATABASE_FILE ?? 'data/ruckreation.db'));
const config = loadPlacesConfig();
const svc = createPlacesService(db, config);
const [cmd, ...rest] = process.argv.slice(2);

function need() {
  if (!svc.available) {
    console.error('No Places provider: set GOOGLE_PLACES_API_KEY in .env (or PLACES_PROVIDER=fake for demo data).');
    process.exit(1);
  }
}

if (cmd === 'seed') {
  need();
  const input = rest.join(' ').trim();
  const m = input.match(/^(.*?),?\s+([A-Za-z]{2})$/);
  const city = m ? findCity(m[1], m[2]) : (searchCities(input, 1)[0] ?? null);
  if (!city) {
    console.error(`Couldn't find a US city matching "${input}". Try the form: "Austin, TX".`);
    process.exit(1);
  }
  const area = upsertArea(db, city, config.searchRadiusM);
  console.log(`Seeding ${area.name}, ${area.state} (${areaKey(city)}): up to 44 Text Search requests...`);
  const r = await ingestArea(svc, area.id);
  console.log(`Done: ${r.templatesOk} searches ok, ${r.templatesFailed} failed, ${r.placesStored} places, ${r.activities} activities.`);
  for (const e of r.errors.slice(0, 5)) console.log(`  ! ${e}`);
  process.exit(r.activities > 0 ? 0 : 1);
} else if (cmd === 'refresh') {
  need();
  const due = dueAreas(svc);
  console.log(due.length ? `Refreshing ${due.map((a) => a.key).join(', ')}...` : 'Nothing is due.');
  for (const r of await refreshDueAreas(svc)) {
    console.log(`${r.areaKey}: ${r.templatesOk} ok, ${r.templatesFailed} failed, ${r.activities} activities`);
  }
} else if (cmd === 'status') {
  const areas = db
    .prepare(
      `SELECT a.key, a.refresh_status, a.last_refreshed_at, a.last_active_at,
              (SELECT COUNT(*) FROM activities x WHERE x.area_id = a.id AND x.active = 1) AS activities
       FROM areas a ORDER BY a.key`,
    )
    .all() as Record<string, unknown>[];
  console.table(areas);
  const month = new Date().toISOString().slice(0, 7);
  console.log(
    `Google requests in ${month}: ${svc.usage('search', month)} / ${config.monthlySearchCap} searches, ` +
      `${svc.usage('details', month)} / ${config.monthlyDetailsCap} live place lookups`,
  );
} else {
  console.log('Usage: npm run places -- seed "Austin, TX" | refresh | status');
  process.exit(cmd ? 1 : 0);
}
