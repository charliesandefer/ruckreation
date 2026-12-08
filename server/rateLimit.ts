import type { NextFunction, Request, Response } from 'express';

export interface Limit {
  windowMs: number;
  max: number;
}

export type AuthLimitName = 'login' | 'signup' | 'forgot' | 'reset' | 'deleteAccount';
export type AuthLimits = Partial<Record<AuthLimitName, Limit>>;

/** Sensible per-address limits for a small public site. */
export const DEFAULT_AUTH_LIMITS: Required<AuthLimits> = {
  login: { windowMs: 15 * 60_000, max: 20 },
  signup: { windowMs: 60 * 60_000, max: 20 },
  forgot: { windowMs: 60 * 60_000, max: 5 },
  reset: { windowMs: 60 * 60_000, max: 10 },
  deleteAccount: { windowMs: 60 * 60_000, max: 10 },
};

/**
 * Fixed-window counter held in memory, keyed by client address (or by `key(req)`). It resets when
 * the server restarts and isn't shared between servers, which is fine for one small instance.
 */
export function rateLimit(limit: Limit | undefined, key: (req: Request) => string = (req) => req.ip ?? 'unknown') {
  if (!limit) return (_req: Request, _res: Response, next: NextFunction) => next();
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    const k = key(req);
    let h = hits.get(k);
    if (!h || h.resetAt <= now) {
      h = { count: 0, resetAt: now + limit.windowMs };
      hits.set(k, h);
    }
    if (++h.count > limit.max) {
      res.set('Retry-After', String(Math.ceil((h.resetAt - now) / 1000)));
      res.status(429).json({ error: 'Too many attempts. Please wait a while and try again.' });
      return;
    }
    next();
  };
}
