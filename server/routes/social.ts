import { Router } from 'express';
import { z } from 'zod';
import type { CityRef } from '../../shared/constants.ts';
import { areaForLocation } from '../places/areas.ts';
import type { PlacesService } from '../places/service.ts';
import { getProfile } from '../profiles.ts';
import { requireAuth } from '../sessions.ts';
import { socialFeed } from '../social.ts';

const query = z.object({
  scope: z.enum(['all', 'city']).default('all'),
  before: z.string().max(100).optional(),
});

export function socialRoutes(svc: PlacesService) {
  const r = Router();
  r.use(requireAuth);
  const db = svc.db;

  // What other people have been doing: public reviews, newest first, with the activity's city.
  r.get('/', (req, res) => {
    const q = query.parse(req.query);
    const loc = getProfile(db, req.userId!).location;
    let currentCity: CityRef | null = null;
    if (loc) {
      const a = areaForLocation(db, loc.latitude, loc.longitude, svc.config.searchRadiusM);
      currentCity = { key: a.key, name: a.name, state: a.state };
    }
    res.set('Cache-Control', 'no-store').json(socialFeed(db, req.userId!, { cityKey: q.scope === 'city' ? (currentCity?.key ?? null) : null, before: q.before, currentCity }));
  });

  return r;
}
