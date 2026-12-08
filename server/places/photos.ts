import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PlacesService } from './service.ts';

const WIDTHS = [400, 800, 1200];
const EXT_BY_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};
const TYPE_BY_EXT = Object.fromEntries(Object.entries(EXT_BY_TYPE).map(([t, e]) => [e, t]));

export const snapWidth = (requested: number) => WIDTHS.find((w) => w >= requested) ?? WIDTHS[WIDTHS.length - 1];

const inFlight = new Map<string, Promise<{ path: string; contentType: string }>>();

/**
 * Serve a place photo from disk, fetching it from Google at most once per (photo, width).
 * Google bills every photo request, so the disk cache is what keeps photo cost near zero.
 * Returns null when the place has no photo.
 */
export async function getPlacePhoto(
  svc: PlacesService,
  photoDir: string,
  placeId: number,
  requestedWidth: number,
): Promise<{ path: string; contentType: string } | null> {
  const row = svc.db.prepare('SELECT photo_name FROM places WHERE id = ?').get(placeId) as
    | { photo_name: string | null }
    | undefined;
  if (!row?.photo_name) return null;

  const width = snapWidth(requestedWidth);
  // The hash changes when a refresh brings a new photo reference, which invalidates the cached file.
  const key = `${placeId}-${createHash('sha1').update(row.photo_name).digest('hex').slice(0, 10)}-${width}`;
  mkdirSync(photoDir, { recursive: true });
  for (const ext of Object.keys(TYPE_BY_EXT)) {
    const path = join(photoDir, `${key}.${ext}`);
    if (existsSync(path)) return { path, contentType: TYPE_BY_EXT[ext] };
  }

  let pending = inFlight.get(key);
  if (!pending) {
    pending = svc
      .getPhoto(row.photo_name, width)
      .then(async ({ bytes, contentType }) => {
        const ext = EXT_BY_TYPE[contentType.split(';')[0].trim()] ?? 'jpg';
        const path = join(photoDir, `${key}.${ext}`);
        await writeFile(path, bytes);
        return { path, contentType: TYPE_BY_EXT[ext] };
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}
