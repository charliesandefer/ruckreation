import { Router } from 'express';
import { z } from 'zod';
import { getFeed, respond } from '../feed.ts';
import { getPlacePhoto } from '../places/photos.ts';
import { PlacesApiError } from '../places/google.ts';
import { QuotaError, type PlacesService } from '../places/service.ts';
import { requireAuth } from '../sessions.ts';

const respondBody = z.object({ action: z.enum(['like', 'pass', 'done']) }).strict();

export function feedRoutes(svc: PlacesService) {
  const r = Router();
  r.use(requireAuth);

  r.get('/', (req, res) => {
    res.set('Cache-Control', 'no-store').json(getFeed(svc, req.userId!));
  });

  r.post('/:activityId/respond', (req, res) => {
    const activityId = Number(req.params.activityId);
    if (!Number.isInteger(activityId) || activityId < 1) {
      res.status(400).json({ error: 'Bad activity id' });
      return;
    }
    const { action } = respondBody.parse(req.body);
    respond(svc.db, req.userId!, activityId, action);
    // Answer with the next card so the client needs only one round trip per swipe.
    res.set('Cache-Control', 'no-store').json(getFeed(svc, req.userId!));
  });
  return r;
}

export function placePhotoRoutes(svc: PlacesService, photoDir: string) {
  const r = Router();
  r.use(requireAuth);

  // Photos are proxied: the browser only ever sees this URL, never Google's, and never the key.
  r.get('/:placeId/photo', async (req, res) => {
    const placeId = Number(req.params.placeId);
    const width = Number(req.query.w ?? 800);
    if (!Number.isInteger(placeId) || placeId < 1 || !svc.available) {
      res.status(404).end();
      return;
    }
    try {
      const photo = await getPlacePhoto(svc, photoDir, placeId, Number.isFinite(width) ? width : 800);
      if (!photo) {
        res.status(404).end();
        return;
      }
      res.set({
        'Content-Type': photo.contentType,
        'Cache-Control': 'private, max-age=86400',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
      res.sendFile(photo.path);
    } catch (err) {
      if (err instanceof QuotaError) res.status(503).end();
      else if (err instanceof PlacesApiError) res.status(502).end();
      else throw err;
    }
  });
  return r;
}
