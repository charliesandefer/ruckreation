# Deploying Ruckreation

Ruckreation is one Node process (Node 24+) that serves the API and the built client, with a SQLite
database on disk. That shapes everything below: **run exactly one instance**, give it a **persistent
disk**, and put it behind **HTTPS**.

## 1. What you need

| Need | Why |
|---|---|
| A host that runs a container or Node 24, with a persistent volume | The database and profile pictures live on disk. Without a volume, every deploy erases your users. |
| HTTPS in front (most hosts do this for you) | Sign-in cookies are `Secure` in production, and phones only share location over HTTPS. |
| A domain name | For `APP_URL` and the links in emails. |
| An SMTP account (optional) | Password reset links and email confirmation. Without it the app works, and you reset locked-out users with `npm run accounts -- reset-password <email>`. If you add email later, put the "email delivery provider" line back in the Privacy Policy. |
| A Google Cloud project with Places API (New) | The business data. |

Suitable hosts: anything with volumes, such as Fly.io, Railway, Render (paid disk), or a small VPS. Hosts
without persistent disks (including serverless platforms) don't fit SQLite.

## 2. Settings

Set these as the host's environment variables (never commit them; `.env` is git-ignored and `.dockerignore`d).

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` (the Dockerfile sets it) |
| `APP_URL` | `https://your-domain` with no trailing path. Required: reset and confirmation links are built from it. |
| `SMTP_URL`, `MAIL_FROM` | e.g. `smtps://user:pass@smtp.provider.com:465`, `Ruckreation <no-reply@your-domain>` |
| `GOOGLE_PLACES_API_KEY` | Your key. See "Google" below. |
| `DATABASE_FILE`, `UPLOAD_DIR` | Paths on the persistent volume (the Dockerfile uses `/data/...`) |
| `SECURE_COOKIES` | Leave unset (secure by default in production) |
| `INVITE_ONLY` | Leave unset: sign-up needs an invite code (`npm run invites -- create "Name"`). `off` opens it to anyone. |
| `TICKETMASTER_API_KEY` | Optional |

The full list, with defaults, is in `.env.example`.

**Proxy.** The app trusts one proxy hop (`trust proxy`), which is right for most hosts. It matters for the
sign-in attempt limits: if your platform puts two proxies in front, or none, the limits will see the
wrong address. Check by looking at what your host forwards.

## 3. First deploy

```bash
docker build -t ruckreation .
docker run -p 3001:3001 -v ruckreation-data:/data --env-file .env.production ruckreation
```

(The Dockerfile has not been built on the machine this was written on; if the build fails, that is
the first thing to fix.) Without Docker: `npm ci && npm run build && npm start`.

Then, once, from a shell on the server (the data volume must be mounted):

```bash
npm run places -- seed "Austin, TX"        # one city = about 44 Google requests
npm run events -- feeds                     # if you configured calendar feeds
```

Visit `/api/health`: it should answer `{"ok":true}`. Sign up with a real address and confirm the
email arrives (that proves `SMTP_URL` and `APP_URL`).

Upgrades: deploy the new image. Database migrations run automatically at startup.

## 4. Backups

```bash
npm run backup        # data/backups/<timestamp>/ with ruckreation.db and avatars/, newest 14 kept
```

Schedule it daily (cron, or your host's scheduled job) and **copy the folder somewhere off the machine**.
A backup beside the database doesn't survive losing the disk. Set `BACKUP_DIR` and `BACKUP_KEEP` to
change where it goes and how many to keep. It is safe to run while the app is serving.

Restore: stop the app, copy `ruckreation.db` from the backup over `DATABASE_FILE` (delete any
`-wal`/`-shm` files next to it), copy `avatars/` into `UPLOAD_DIR/avatars/`, start the app. The place
Try a restore once before you need it. If you promise
users deletion within some number of days, your backup retention (`BACKUP_KEEP`) sets how long deleted
accounts can linger in backups: say so in the Privacy Policy (`BACKUP_RETENTION_DAYS` in `client/src/legal.ts`).

## 5. Google

- Restrict the API key to **Places API (New)** only, and (if your host has a fixed address) to that IP. The
  key is used only from the server.
- In Google Cloud, set a **budget alert** and a **quota cap** on Places requests as a second line of
  defense behind the app's own caps (`PLACES_MONTHLY_SEARCH_CAP`, default 900).
- Each new city is about 44 searches, and each active city refreshes every 25 days, which is why the free tier
  covers many cities. On top of that, **every card shown is one live business lookup** (see "Cost and
  quota" in the README). Check `npm run places -- status` for both counters, and set
  `PLACES_MONTHLY_DETAILS_CAP` to what you are willing to pay for.
- The app stores only Google place ids and coordinates (refreshed within 30 days). See "Google's terms"
  in the README for exactly what that does and doesn't settle.

## 6. Moderation and operations

- Reports from users: `npm run moderation -- reports`, then act with the other subcommands (see the top
  of `scripts/moderation.ts`). Decide who looks at this and how often; the app doesn't notify anyone.
- Events: `npm run events -- ...` (hand-added events, calendar feed import).
- Logs go to stdout; use your host's log viewer.

## 7. Before you open it to the public

- [ ] Fill in `client/src/legal.ts` (operator, contact, governing law, age, backup retention), have the
      Terms and Privacy pages reviewed, and set `LEGAL_DRAFT = false`
- [ ] Read "Google's terms" in the README and decided you are comfortable with what remains
- [ ] `APP_URL`, `SMTP_URL`, `MAIL_FROM` set and a real signup + password reset tested end to end
- [ ] Created your own invite (`npm run invites -- create "Me"`) and signed up with it; confirmed a stranger's sign-up is refused
- [ ] Daily `npm run backup` scheduled and copied off the machine; one restore tried
- [ ] Google budget alert and quota cap set
- [ ] At least one city seeded, and `PLACES_SCHEDULER` not turned off
- [ ] Someone owns checking `npm run moderation -- reports`
