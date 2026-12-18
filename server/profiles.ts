import type { DB } from './db.ts';
import { transaction } from './db.ts';
import type { ActivityLevel, ChildAgeRange, Me, Profile, ProfileLocation } from '../shared/constants.ts';

interface ProfileRow {
  display_name: string;
  avatar_path: string | null;
  location_mode: 'device' | 'city' | null;
  latitude: number | null;
  longitude: number | null;
  city_name: string | null;
  city_state: string | null;
  location_updated_at: string | null;
  has_children: number | null;
  activity_level: ActivityLevel | null;
  budget_level: number | null;
  onboarding_completed_at: string | null;
}

export const avatarUrl = (path: string | null) => (path ? `/uploads/avatars/${path}` : null);

export function createProfile(db: DB, userId: number, displayName: string) {
  db.prepare('INSERT INTO profiles (user_id, display_name) VALUES (?, ?)').run(userId, displayName);
}

export function getAvatarPath(db: DB, userId: number): string | null {
  const row = db.prepare('SELECT avatar_path FROM profiles WHERE user_id = ?').get(userId) as
    | { avatar_path: string | null }
    | undefined;
  return row?.avatar_path ?? null;
}

export function getProfile(db: DB, userId: number): Profile {
  const row = db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId) as ProfileRow | undefined;
  if (!row) throw new Error(`No profile for user ${userId}`);

  let location: ProfileLocation | null = null;
  if (row.location_mode === 'device') {
    location = {
      mode: 'device',
      latitude: row.latitude!,
      longitude: row.longitude!,
      updatedAt: row.location_updated_at!,
    };
  } else if (row.location_mode === 'city') {
    location = {
      mode: 'city',
      latitude: row.latitude!,
      longitude: row.longitude!,
      city: row.city_name!,
      state: row.city_state!,
      updatedAt: row.location_updated_at!,
    };
  }

  const ranges = db
    .prepare('SELECT age_range FROM profile_child_age_ranges WHERE user_id = ? ORDER BY age_range')
    .all(userId) as { age_range: ChildAgeRange }[];

  const prefs = db
    .prepare('SELECT category_slug, rating FROM user_category_preferences WHERE user_id = ?')
    .all(userId) as { category_slug: string; rating: number }[];

  return {
    displayName: row.display_name,
    avatarUrl: avatarUrl(row.avatar_path),
    location,
    hasChildren: row.has_children == null ? null : row.has_children === 1,
    childAgeRanges: sortRanges(ranges.map((r) => r.age_range)),
    activityLevel: row.activity_level,
    budgetLevel: row.budget_level,
    preferences: Object.fromEntries(prefs.map((p) => [p.category_slug, p.rating])),
    onboardingCompleted: row.onboarding_completed_at != null,
  };
}

const RANGE_ORDER = ['0-1', '2-4', '5-8', '9-12', '13-17'];
const sortRanges = (r: ChildAgeRange[]) => [...r].sort((a, b) => RANGE_ORDER.indexOf(a) - RANGE_ORDER.indexOf(b));

export function getMe(db: DB, userId: number): Me {
  const user = db.prepare('SELECT id, email, created_at, email_verified_at FROM users WHERE id = ?').get(userId) as {
    id: number;
    email: string;
    created_at: string;
    email_verified_at: string | null;
  };
  return {
    user: { id: user.id, email: user.email, createdAt: user.created_at, emailVerified: user.email_verified_at !== null },
    profile: getProfile(db, userId),
  };
}

export class ProfileError extends Error {
  status: number;
  fields?: Record<string, string>;
  constructor(message: string, fields?: Record<string, string>, status = 400) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

export interface ProfilePatch {
  displayName?: string;
  hasChildren?: boolean;
  childAgeRanges?: ChildAgeRange[];
  activityLevel?: ActivityLevel;
  budgetLevel?: number;
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export function updateProfile(db: DB, userId: number, patch: ProfilePatch) {
  transaction(db, () => {
    const current = getProfile(db, userId);
    const hasChildren = patch.hasChildren ?? current.hasChildren;
    let ranges = patch.childAgeRanges ?? current.childAgeRanges;
    if (patch.hasChildren === false && patch.childAgeRanges === undefined) ranges = [];

    if (hasChildren !== true && ranges.length > 0) {
      throw new ProfileError('Age ranges only apply when you have kids', {
        childAgeRanges: 'Set hasChildren to true to add age ranges',
      });
    }
    if (hasChildren === true && ranges.length === 0) {
      throw new ProfileError('Pick at least one age range for your kids', {
        childAgeRanges: 'Pick at least one age range',
      });
    }

    const sets: string[] = [];
    const args: (string | number)[] = [];
    if (patch.displayName !== undefined) {
      sets.push('display_name = ?');
      args.push(patch.displayName);
    }
    if (patch.hasChildren !== undefined) {
      sets.push('has_children = ?');
      args.push(patch.hasChildren ? 1 : 0);
    }
    if (patch.activityLevel !== undefined) {
      sets.push('activity_level = ?');
      args.push(patch.activityLevel);
    }
    if (patch.budgetLevel !== undefined) {
      sets.push('budget_level = ?');
      args.push(patch.budgetLevel);
    }
    sets.push(`updated_at = ${NOW}`);
    db.prepare(`UPDATE profiles SET ${sets.join(', ')} WHERE user_id = ?`).run(...args, userId);

    if (patch.hasChildren !== undefined || patch.childAgeRanges !== undefined) {
      db.prepare('DELETE FROM profile_child_age_ranges WHERE user_id = ?').run(userId);
      const insert = db.prepare('INSERT INTO profile_child_age_ranges (user_id, age_range) VALUES (?, ?)');
      for (const r of new Set(ranges)) insert.run(userId, r);
    }
  });
}

export type LocationInput =
  | { mode: 'device'; latitude: number; longitude: number }
  | { mode: 'city'; name: string; state: string; latitude: number; longitude: number };

export function setLocation(db: DB, userId: number, loc: LocationInput) {
  db.prepare(
    `UPDATE profiles SET location_mode = ?, latitude = ?, longitude = ?, city_name = ?, city_state = ?,
       location_updated_at = ${NOW}, updated_at = ${NOW}
     WHERE user_id = ?`,
  ).run(
    loc.mode,
    loc.latitude,
    loc.longitude,
    loc.mode === 'city' ? loc.name : null,
    loc.mode === 'city' ? loc.state : null,
    userId,
  );
}

export function activeCategorySlugs(db: DB): string[] {
  return (db.prepare('SELECT slug FROM categories WHERE active = 1 ORDER BY sort_order').all() as { slug: string }[]).map(
    (r) => r.slug,
  );
}

export function setPreferences(db: DB, userId: number, ratings: Record<string, number>) {
  const known = new Set(activeCategorySlugs(db));
  const unknown = Object.keys(ratings).filter((s) => !known.has(s));
  if (unknown.length) {
    throw new ProfileError(`Unknown categor${unknown.length === 1 ? 'y' : 'ies'}: ${unknown.join(', ')}`);
  }
  const upsert = db.prepare(
    `INSERT INTO user_category_preferences (user_id, category_slug, rating) VALUES (?, ?, ?)
     ON CONFLICT(user_id, category_slug) DO UPDATE SET rating = excluded.rating, updated_at = ${NOW}`,
  );
  transaction(db, () => {
    for (const [slug, rating] of Object.entries(ratings)) upsert.run(userId, slug, rating);
  });
}

export function setAvatarPath(db: DB, userId: number, path: string | null) {
  db.prepare(`UPDATE profiles SET avatar_path = ?, updated_at = ${NOW} WHERE user_id = ?`).run(path, userId);
}

/** What onboarding still needs; an empty list means it can be completed. */
export function missingOnboarding(db: DB, userId: number): string[] {
  const p = getProfile(db, userId);
  const missing: string[] = [];
  if (!p.location) missing.push('location');
  if (p.hasChildren == null) missing.push('household');
  if (!p.activityLevel) missing.push('activityLevel');
  const unrated = activeCategorySlugs(db).filter((s) => p.preferences[s] === undefined);
  if (unrated.length) missing.push('preferences');
  if (!p.budgetLevel) missing.push('budgetLevel');
  return missing;
}

export function completeOnboarding(db: DB, userId: number) {
  const missing = missingOnboarding(db, userId);
  if (missing.length) {
    throw new ProfileError(`Onboarding isn't finished: missing ${missing.join(', ')}`, undefined, 409);
  }
  db.prepare(
    `UPDATE profiles SET onboarding_completed_at = COALESCE(onboarding_completed_at, ${NOW}), updated_at = ${NOW}
     WHERE user_id = ?`,
  ).run(userId);
}
