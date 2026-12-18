import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db.ts';
import { createReport, REPORT_REASONS } from '../moderation.ts';
import { requireAuth } from '../sessions.ts';

const body = z
  .object({
    userId: z.number().int().positive(),
    reason: z.enum(REPORT_REASONS, { error: 'Pick a reason' }),
    activityId: z.number().int().positive().optional(),
    note: z.string().trim().max(500, 'Keep the note under 500 characters').optional(),
  })
  .strict();

export function reportRoutes(db: DB, now: () => Date = () => new Date()) {
  const r = Router();
  r.use(requireAuth);
  // Reports go to the operator; the reported person is never told who reported them.
  r.post('/', (req, res) => {
    const { created } = createReport(db, req.userId!, body.parse(req.body), now());
    res.status(created ? 201 : 200).json({ ok: true });
  });
  return r;
}
