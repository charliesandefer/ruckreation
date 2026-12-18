import { Router } from 'express';
import { z } from 'zod';
import { activityDetail } from '../social.ts';
import { completeActivity, listActivities, setReview } from '../activities.ts';
import type { EventsService } from '../events/service.ts';
import { areaForLocation } from '../places/areas.ts';
import { getProfile } from '../profiles.ts';
import type { PlacesService } from '../places/service.ts';
import { requireAuth } from '../sessions.ts';

const reviewBody = z
  .object({
    rating: z.number().int().min(1, 'Rating is 1 to 5 stars').max(5, 'Rating is 1 to 5 stars').optional(),
    wouldRepeat: z.boolean().optional(),
    public: z.boolean().optional(),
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

  r.get('/', (req, res) => {
    // Quietly top up the user's area with fresh events if they're stale; this response doesn't wait.
    const loc = events?.available ? getProfile(db, req.userId!).location : null;
    if (events && loc) events.refreshIfStale(areaForLocation(db, loc.latitude, loc.longitude, svc.config.searchRadiusM));
    res.set('Cache-Control', 'no-store').json(listActivities(db, req.userId!, svc.now()));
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

  // Saved -> Completed, optionally with a review in the same call.
  r.post('/:id/complete', (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad activity id' });
      return;
    }
    completeActivity(db, req.userId!, id, reviewBody.parse(req.body ?? {}), svc.now());
    res.set('Cache-Control', 'no-store').json(listActivities(db, req.userId!, svc.now()));
  });

  // Rate, or change a rating/answer later. Works for anything completed (including "already done").
  r.patch('/:id/review', (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad activity id' });
      return;
    }
    setReview(db, req.userId!, id, reviewBody.parse(req.body), svc.now());
    res.set('Cache-Control', 'no-store').json(listActivities(db, req.userId!, svc.now()));
  });

  return r;
}
