import { Router } from 'express';
import { z } from 'zod';
import { activityDetail } from '../social.ts';
import { completeActivity, listActivities, setReview } from '../activities.ts';
import type { EventsService } from '../events/service.ts';
import { areaForLocation } from '../places/areas.ts';
import { reportPlaceMismatch } from '../places/mismatch.ts';
import { getProfile } from '../profiles.ts';
import type { PlacesService } from '../places/service.ts';
import { requireAuth } from '../sessions.ts';
import type { CityRef } from '../../shared/constants.ts';
import { MAX_COMMENT_LENGTH } from '../../shared/constants.ts';

const reviewBody = z
  .object({
    rating: z.number().int().min(1, 'Rating is 1 to 5 stars').max(5, 'Rating is 1 to 5 stars').optional(),
    wouldRepeat: z.boolean().optional(),
    public: z.boolean().optional(),
    comment: z.string().max(MAX_COMMENT_LENGTH * 2, `Keep your comment under ${MAX_COMMENT_LENGTH} characters`).optional(),
  })
  .strict();

export function activityRoutes(svc: PlacesService, events?: EventsService) {
  const r = Router();
  r.use(requireAuth);
  const db = svc.db;

  const idOf = (raw: string) => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  /** The city the viewer's current location belongs to, or null with no location. */
  const currentCity = (userId: number): CityRef | null => {
    const loc = getProfile(db, userId).location;
    if (!loc) return null;
    const a = areaForLocation(db, loc.latitude, loc.longitude, svc.config.searchRadiusM);
    return { key: a.key, name: a.name, state: a.state };
  };
  const list = (userId: number) => listActivities(db, userId, svc.now(), currentCity(userId));

  r.get('/', (req, res) => {
    // Quietly top up the user's area with fresh events if they're stale; this response doesn't wait.
    const loc = events?.available ? getProfile(db, req.userId!).location : null;
    if (events && loc) events.refreshIfStale(areaForLocation(db, loc.latitude, loc.longitude, svc.config.searchRadiusM));
    res.set('Cache-Control', 'no-store').json(list(req.userId!));
  });

  // One activity with its businesses (looked up live), the community's public ratings, and its events.
  r.get('/:id', async (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad activity id' });
      return;
    }
    res.set('Cache-Control', 'no-store').json(await activityDetail(svc, req.userId!, id, svc.now()));
  });

  // "This business doesn't match this activity": hides it for the viewer now, for everyone once enough agree.
  r.post('/:id/places/:placeId/not-a-match', (req, res) => {
    const id = idOf(req.params.id);
    const placeId = idOf(req.params.placeId);
    if (!id || !placeId) {
      res.status(400).json({ error: 'Bad id' });
      return;
    }
    reportPlaceMismatch(db, req.userId!, id, placeId, svc.now());
    res.json({ ok: true });
  });

  // Saved -> Completed, optionally with a review in the same call.
  r.post('/:id/complete', (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad activity id' });
      return;
    }
    completeActivity(db, req.userId!, id, reviewBody.parse(req.body ?? {}), svc.now());
    res.set('Cache-Control', 'no-store').json(list(req.userId!));
  });

  // Rate, or change a rating/answer later. Works for anything completed (including "already done").
  r.patch('/:id/review', (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad activity id' });
      return;
    }
    setReview(db, req.userId!, id, reviewBody.parse(req.body), svc.now());
    res.set('Cache-Control', 'no-store').json(list(req.userId!));
  });

  return r;
}
