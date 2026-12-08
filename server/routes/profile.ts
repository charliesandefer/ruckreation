import { Router } from 'express';
import multer from 'multer';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DB } from '../db.ts';
import { findCity } from '../cities.ts';
import {
  completeOnboarding,
  getAvatarPath,
  getMe,
  ProfileError,
  setAvatarPath,
  setLocation,
  setPreferences,
  updateProfile,
  type ProfilePatch,
} from '../profiles.ts';
import { requireAuth } from '../sessions.ts';
import { locationBody, preferencesBody, profilePatchBody } from '../validation.ts';

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** Identify an image by its magic bytes rather than trusting the client's content type. */
function sniffImage(buf: Buffer): 'png' | 'jpg' | 'gif' | 'webp' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString('latin1'))) return 'gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'webp';
  return null;
}

export function profileRoutes(db: DB, uploadDir: string) {
  const r = Router();
  const avatarDir = join(uploadDir, 'avatars');
  mkdirSync(avatarDir, { recursive: true });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: AVATAR_MAX_BYTES, files: 1 } });

  r.use(requireAuth);

  r.get('/', (req, res) => {
    res.json(getMe(db, req.userId!));
  });

  r.patch('/', (req, res) => {
    const patch = profilePatchBody.parse(req.body) as ProfilePatch;
    updateProfile(db, req.userId!, patch);
    res.json(getMe(db, req.userId!));
  });

  r.put('/location', (req, res) => {
    const body = locationBody.parse(req.body);
    if (body.mode === 'device') {
      setLocation(db, req.userId!, body);
    } else {
      const city = findCity(body.city, body.state);
      if (!city) throw new ProfileError("We couldn't find that city", { city: 'Pick a city from the list' });
      setLocation(db, req.userId!, { mode: 'city', ...city });
    }
    res.json(getMe(db, req.userId!));
  });

  r.put('/preferences', (req, res) => {
    const { ratings } = preferencesBody.parse(req.body);
    setPreferences(db, req.userId!, ratings);
    res.json(getMe(db, req.userId!));
  });

  r.post('/onboarding/complete', (req, res) => {
    completeOnboarding(db, req.userId!);
    res.json(getMe(db, req.userId!));
  });

  r.post('/avatar', upload.single('avatar'), async (req, res) => {
    if (!req.file) throw new ProfileError('Choose an image to upload', { avatar: 'No file received' });
    const ext = sniffImage(req.file.buffer);
    if (!ext) throw new ProfileError('Profile pictures must be PNG, JPEG, GIF or WebP', { avatar: 'Unsupported file type' });

    const filename = `${req.userId}-${randomBytes(12).toString('hex')}.${ext}`;
    await writeFile(join(avatarDir, filename), req.file.buffer);
    const previous = getAvatarPath(db, req.userId!);
    setAvatarPath(db, req.userId!, filename);
    if (previous) await unlink(join(avatarDir, previous)).catch(() => {});
    res.json(getMe(db, req.userId!));
  });

  r.delete('/avatar', async (req, res) => {
    const previous = getAvatarPath(db, req.userId!);
    setAvatarPath(db, req.userId!, null);
    if (previous) await unlink(join(avatarDir, previous)).catch(() => {});
    res.json(getMe(db, req.userId!));
  });

  return r;
}
