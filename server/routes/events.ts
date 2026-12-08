import { Router } from 'express';
import { requireAuth } from '../sessions.ts';
import type { PlacesService } from '../places/service.ts';
import { attendEvent, eventView, leaveEvent } from '../social.ts';

export function eventRoutes(svc: PlacesService) {
  const r = Router();
  r.use(requireAuth);
  const db = svc.db;

  const idOf = (raw: string) => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  };

  r.get('/:id', (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad event id' });
      return;
    }
    res.set('Cache-Control', 'no-store').json(eventView(db, req.userId!, id, svc.now()));
  });

  // "I'm going". Both calls return the event as it now stands, so the page can update from one response.
  r.put('/:id/attendance', (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad event id' });
      return;
    }
    attendEvent(db, req.userId!, id, svc.now());
    res.set('Cache-Control', 'no-store').json(eventView(db, req.userId!, id, svc.now()));
  });

  r.delete('/:id/attendance', (req, res) => {
    const id = idOf(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Bad event id' });
      return;
    }
    leaveEvent(db, req.userId!, id);
    res.set('Cache-Control', 'no-store').json(eventView(db, req.userId!, id, svc.now()));
  });

  return r;
}
