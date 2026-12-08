import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES } from '../shared/constants.ts';
import { BLURBS, FALLBACK_BLURB } from './blurbs.ts';
import { transaction, type DB } from './db.ts';

export const CATALOG_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'ACTIVITY_CATALOG.md');

export interface CatalogEntry {
  id: string;
  name: string;
  categories: string[]; // category slugs
  costLevel: number; // 1..4
  searchTerm: string; // may be a [bracketed] placeholder, see places/terms.ts
}

// The catalog says "fitness" and "sports (participating)"; onboarding has one combined category.
const CATEGORY_ALIASES: Record<string, string> = {
  'nature & parks': 'nature_parks',
  'outdoor adventure': 'outdoor_adventure',
  'sports (spectating)': 'sports_spectating',
  'sports (participating)': 'fitness_participating',
  fitness: 'fitness_participating',
  'fitness & sports (participating)': 'fitness_participating',
  restaurants: 'restaurants',
  'coffee & dessert': 'coffee_dessert',
  'bars & nightlife': 'bars_nightlife',
  'live music': 'live_music',
  'movies & theater': 'movies_theater',
  'history & museums': 'history_museums',
  'art & galleries': 'art_galleries',
  'classes/workshops': 'classes_workshops',
  'shopping & markets': 'shopping_markets',
  'spa & wellness': 'spa_wellness',
  'family/games': 'family_games',
};

const known = new Set<string>(CATEGORIES.map((c) => c.slug));

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Parse the markdown table in ACTIVITY_CATALOG.md. Throws on anything it can't map. */
export function parseCatalog(markdown: string): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  const ids = new Set<string>();
  for (const line of markdown.split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.length < 4) continue;
    if (cells[0] === 'Activity' || /^-+$/.test(cells[0].replace(/[:\s]/g, ''))) continue;

    const [name, cats, cost, term] = cells;
    const categories = [
      ...new Set(
        cats.split(',').map((c) => {
          const slug = CATEGORY_ALIASES[c.trim().toLowerCase()];
          if (!slug || !known.has(slug)) throw new Error(`Catalog: unknown category "${c.trim()}" in "${name}"`);
          return slug;
        }),
      ),
    ];
    const costLevel = (cost.match(/\$/g) ?? []).length;
    if (costLevel < 1 || costLevel > 4) throw new Error(`Catalog: bad cost "${cost}" in "${name}"`);
    if (!term) throw new Error(`Catalog: missing search term in "${name}"`);

    const id = slugify(name);
    if (ids.has(id)) throw new Error(`Catalog: duplicate activity "${name}"`);
    ids.add(id);
    entries.push({ id, name, categories, costLevel, searchTerm: term });
  }
  if (entries.length === 0) throw new Error('Catalog: no activities found');
  return entries;
}

export function loadCatalog(file = CATALOG_FILE): CatalogEntry[] {
  return parseCatalog(readFileSync(file, 'utf8'));
}

/** Sync the catalog file into the database. Templates removed from the file are deactivated, never deleted. */
export function seedCatalog(db: DB, entries = loadCatalog()) {
  const upsert = db.prepare(
    `INSERT INTO activity_templates (id, name, cost_level, search_term, blurb, sort_order, active)
     VALUES (?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, cost_level = excluded.cost_level,
       search_term = excluded.search_term, blurb = excluded.blurb, sort_order = excluded.sort_order, active = 1`,
  );
  transaction(db, () => {
    db.exec('UPDATE activity_templates SET active = 0');
    entries.forEach((e, i) => {
      upsert.run(e.id, e.name, e.costLevel, e.searchTerm, BLURBS[e.id] ?? FALLBACK_BLURB, i);
      db.prepare('DELETE FROM activity_template_categories WHERE template_id = ?').run(e.id);
      for (const c of e.categories) {
        db.prepare('INSERT INTO activity_template_categories (template_id, category_slug) VALUES (?, ?)').run(e.id, c);
      }
    });
  });
}
