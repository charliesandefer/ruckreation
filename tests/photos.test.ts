import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadCatalog } from '../server/catalog.ts';
import { activityPhotoUrl } from '../shared/constants.ts';
import credits from '../client/src/photoCredits.json' with { type: 'json' };

const DIR = join(import.meta.dirname, '..', 'client', 'public', 'activity-photos');
const templates = loadCatalog().map((t) => t.id);
type Credit = { activity: string; title: string; author: string; license: string; licenseUrl: string; source: string };
const all = credits as Record<string, Credit>;

// Only licenses that let us use, resize and crop a photo with at most a credit line.
const ALLOWED = /^(CC0|Public domain|CC BY [234]\.\d)$/;

describe('activity photos', () => {
  it('every activity has a photo file, and there are no strays', () => {
    for (const id of templates) expect(existsSync(join(DIR, `${id}.jpg`)), id).toBe(true);
    expect(readdirSync(DIR).sort()).toEqual(templates.map((id) => `${id}.jpg`).sort());
  });

  it('every file is a real, reasonably small JPEG', () => {
    for (const id of templates) {
      const file = join(DIR, `${id}.jpg`);
      const head = readFileSync(file).subarray(0, 3);
      expect([...head], id).toEqual([0xff, 0xd8, 0xff]);
      expect(statSync(file).size, id).toBeGreaterThan(10_000);
      expect(statSync(file).size, id).toBeLessThan(500_000);
    }
  });

  it('every photo is credited, under a license that allows this use', () => {
    expect(Object.keys(all).sort()).toEqual([...templates].sort());
    for (const [id, c] of Object.entries(all)) {
      expect(c.license, id).toMatch(ALLOWED);
      expect(c.source, id).toMatch(/^https:\/\/commons\.wikimedia\.org\//);
      expect(c.title.length, id).toBeGreaterThan(0);
      expect(c.author.length, id).toBeGreaterThan(0);
      if (c.license.startsWith('CC BY')) expect(c.licenseUrl, id).toMatch(/^https?:\/\/creativecommons\.org\//); // the credit must link the license
    }
  });

  it('the URL helper points where the files are', () => {
    expect(activityPhotoUrl('escape-room')).toBe('/activity-photos/escape-room.jpg');
  });
});
