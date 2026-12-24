import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import type { DB } from './db.ts';
import { sessionMiddleware } from './sessions.ts';
import { authRoutes } from './routes/auth.ts';
import { profileRoutes } from './routes/profile.ts';
import { ProfileError } from './profiles.ts';
import { describeZodError } from './validation.ts';
import { searchCities } from './cities.ts';
import { FeedError } from './feed.ts';
import { feedRoutes } from './routes/feed.ts';
import { activityRoutes } from './routes/activities.ts';
import { eventRoutes } from './routes/events.ts';
import { DEFAULT_CONFIG } from './places/config.ts';
import { ModerationError } from './moderation.ts';
import { reportRoutes } from './routes/reports.ts';
import { socialRoutes } from './routes/social.ts';
import { AuthError } from './accounts.ts';
import type { Mailer } from './mailer.ts';
import type { AuthLimits } from './rateLimit.ts';
import { PlacesService } from './places/service.ts';
import type { EventsService } from './events/service.ts';
import { CATEGORIES } from '../shared/constants.ts';

export interface AppOptions {
  db: DB;
  uploadDir: string;
  /** Google Places service; without it the feed reports "unavailable". */
  places?: PlacesService;
  /** Ticketmaster events service; without it the Activities tab simply has no events. */
  events?: EventsService;
  /** Where proxied place photos are cached on disk. Never served directly. */
  /** Built client to serve (production). Omit in dev, where Vite serves it. */
  clientDir?: string;
  secureCookies?: boolean;
  /** Sends password reset emails. Null/omitted: reset links can't be sent. */
  mailer?: Mailer | null;
  /** Public address of the app, used in reset links (never read from the request). */
  appUrl?: string | null;
  /** Sign-in/reset attempt limits per address. Omit for none. */
  authLimits?: AuthLimits;
  /** Hold new accounts until they confirm their email. Default: on whenever email can be sent. */
  emailVerification?: boolean;
  /** Sign-up needs an invite code from `npm run invites`. Default: on. */
  inviteOnly?: boolean;
}

export function createApp({ db, uploadDir, places, events, clientDir, secureCookies = false, mailer, appUrl, authLimits, emailVerification, inviteOnly = true }: AppOptions) {
  const verifyEmails = (emailVerification ?? true) && Boolean(mailer && appUrl);
  const svc = places ?? new PlacesService(db, null, DEFAULT_CONFIG);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Reset links carry a secret in the address; don't pass it on to anything the page loads or links to.
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(sessionMiddleware(db, secureCookies));

  // When confirmation emails can be sent, an account must confirm its address before using the app.
  if (verifyEmails) {
    const open = (path: string) => !path.startsWith('/api/') || path.startsWith('/api/auth/') || ['/api/health', '/api/categories', '/api/cities'].includes(path);
    app.use((req, res, next) => {
      if (req.userId == null || open(req.path)) return next();
      const row = db.prepare('SELECT email_verified_at FROM users WHERE id = ?').get(req.userId) as { email_verified_at: string | null } | undefined;
      if (row?.email_verified_at) return next();
      res.status(403).json({ error: 'Please confirm your email address to continue.', code: 'email_unverified' });
    });
  }

  app.use('/api/auth', authRoutes(db, secureCookies, { uploadDir, mailer, appUrl, limits: authLimits, verification: verifyEmails, inviteOnly, now: () => svc.now() }));
  app.use('/api/profile', profileRoutes(db, uploadDir));
  app.use('/api/feed', feedRoutes(svc));
  app.use('/api/activities', activityRoutes(svc, events));
  app.use('/api/events', eventRoutes(svc));
  app.use('/api/reports', reportRoutes(db));
  app.use('/api/social', socialRoutes(svc));
  app.get('/api/categories', (_req, res) => {
    res.json(CATEGORIES);
  });
  app.get('/api/cities', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
    res.json(searchCities(q));
  });
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use('/uploads', express.static(uploadDir, { index: false, maxAge: '7d', immutable: true }));

  if (clientDir && existsSync(clientDir)) {
    app.use(express.static(clientDir, { index: false }));
    app.get(/^(?!\/(api|uploads)\/).*/, (_req, res) => {
      res.sendFile(join(clientDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json(describeZodError(err));
    } else if (err instanceof ProfileError) {
      res.status(err.status).json({ error: err.message, fields: err.fields });
    } else if (err instanceof ModerationError) {
      res.status(err.status).json({ error: err.message });
    } else if (err instanceof AuthError) {
      res.status(err.status).json({ error: err.message, fields: err.fields });
    } else if (err instanceof FeedError) {
      res.status(err.status).json({ error: err.message });
    } else if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooBig ? 413 : 400).json({ error: tooBig ? 'Profile pictures must be 5 MB or smaller' : err.message });
    } else if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON' });
    } else {
      console.error(err);
      res.status(500).json({ error: 'Something went wrong' });
    }
  });

  return app;
}
