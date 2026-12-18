import { Router } from 'express';
import { z } from 'zod';
import { getFeed, respond } from '../feed.ts';
import type { PlacesService } from '../places/service.ts';
import { requireAuth } from '../sessions.ts';

const respondBody = z.object({ action: z.enum(['like', 'pass', 'done']) }).strict();

export function feedRoutes(svc: PlacesService) {
  const r = Router();
  r.use(requireAuth);

  r.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await getFeed(svc, req.userId!));
  });

  r.post('/:activityId/respond', async (req, res) => {
    const activityId = Number(req.params.activityId);
    if (!Number.isInteger(activityId) || activityId < 1) {
      res.status(400).json({ error: 'Bad activity id' });
      return;
    }
    const { action } = respondBody.parse(req.body);
    respond(svc.db, req.userId!, activityId, action);
    // Answer with the next card so the client needs only one round trip per swipe.
    res.set('Cache-Control', 'no-store').json(await getFeed(svc, req.userId!));
  });
  return r;
}
