import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from '../server/db.ts';
import { CATEGORIES } from '../shared/constants.ts';
import { allRatings, GIF_1PX, makeApp, PNG_1PX, signedInAgent, type TestContext } from './helpers.ts';

let ctx: TestContext;
beforeEach(() => {
  ctx = makeApp();
});
afterEach(() => ctx.cleanup());

describe('onboarding', () => {
  it('saves each step, resumes after a new login, and completes', async () => {
    const { agent, email, password } = await signedInAgent(ctx);

    // Step 1: location (device)
    let res = await agent.put('/api/profile/location').send({ mode: 'device', latitude: 30.2672, longitude: -97.7431 });
    expect(res.status).toBe(200);
    expect(res.body.profile.location).toMatchObject({ mode: 'device', latitude: 30.2672, longitude: -97.7431 });

    // Step 2: household + activity
    res = await agent.patch('/api/profile').send({ hasChildren: true, childAgeRanges: ['5-8', '0-1'], activityLevel: 'moderate' });
    expect(res.status).toBe(200);

    // Partway through: a fresh login sees the same saved data.
    const again = request.agent(ctx.app);
    await again.post('/api/auth/login').send({ email, password }).expect(200);
    const mid = (await again.get('/api/profile')).body.profile;
    expect(mid).toMatchObject({
      hasChildren: true,
      childAgeRanges: ['0-1', '5-8'],
      activityLevel: 'moderate',
      onboardingCompleted: false,
    });

    // Finishing early is refused and says what's missing.
    res = await again.post('/api/profile/onboarding/complete');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/preferences.*budgetLevel/);

    // Step 3: categories, step 4: budget
    await again.put('/api/profile/preferences').send({ ratings: allRatings(2) }).expect(200);
    await again.patch('/api/profile').send({ budgetLevel: 2 }).expect(200);
    res = await again.post('/api/profile/onboarding/complete');
    expect(res.status).toBe(200);
    expect(res.body.profile.onboardingCompleted).toBe(true);

    // Completing twice is harmless.
    await again.post('/api/profile/onboarding/complete').expect(200);
  });

  it('requires every category to be rated', async () => {
    const { agent } = await signedInAgent(ctx);
    await agent.put('/api/profile/location').send({ mode: 'city', city: 'Denver', state: 'CO' }).expect(200);
    await agent.patch('/api/profile').send({ hasChildren: false, activityLevel: 'light', budgetLevel: 1 }).expect(200);
    const partial = allRatings(4);
    delete partial[CATEGORIES[0].slug];
    await agent.put('/api/profile/preferences').send({ ratings: partial }).expect(200);
    const res = await agent.post('/api/profile/onboarding/complete');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/preferences/);
  });
});

describe('location', () => {
  it('stores a typed US city with the dataset’s coordinates', async () => {
    const { agent } = await signedInAgent(ctx);
    const res = await agent.put('/api/profile/location').send({ mode: 'city', city: 'austin', state: 'tx' });
    expect(res.status).toBe(200);
    const loc = res.body.profile.location;
    expect(loc).toMatchObject({ mode: 'city', city: 'Austin', state: 'TX' });
    expect(loc.latitude).toBeCloseTo(30.27, 1);
    expect(loc.longitude).toBeCloseTo(-97.74, 1);
  });

  it('switches between device and city modes and persists the active one', async () => {
    const { agent } = await signedInAgent(ctx);
    await agent.put('/api/profile/location').send({ mode: 'city', city: 'Boise', state: 'ID' }).expect(200);
    await agent.put('/api/profile/location').send({ mode: 'device', latitude: 47.6, longitude: -122.3 }).expect(200);
    let loc = (await agent.get('/api/profile')).body.profile.location;
    expect(loc).toEqual({ mode: 'device', latitude: 47.6, longitude: -122.3, updatedAt: expect.any(String) });
    expect(loc).not.toHaveProperty('city');

    await agent.put('/api/profile/location').send({ mode: 'city', city: 'Boise', state: 'ID' }).expect(200);
    loc = (await agent.get('/api/profile')).body.profile.location;
    expect(loc).toMatchObject({ mode: 'city', city: 'Boise', state: 'ID' });
  });

  it('rejects unknown cities and out-of-range coordinates', async () => {
    const { agent } = await signedInAgent(ctx);
    let res = await agent.put('/api/profile/location').send({ mode: 'city', city: 'Zzyzxville', state: 'FL' });
    expect(res.status).toBe(400);
    expect(res.body.fields).toHaveProperty('city');
    res = await agent.put('/api/profile/location').send({ mode: 'device', latitude: 123, longitude: 0 });
    expect(res.status).toBe(400);
    res = await agent.put('/api/profile/location').send({ mode: 'teleport' });
    expect(res.status).toBe(400);
    expect((await agent.get('/api/profile')).body.profile.location).toBeNull();
  });

  it('city search returns US matches, big cities first, and narrows by state', async () => {
    let res = await request(ctx.app).get('/api/cities?q=austin');
    expect(res.status).toBe(200);
    expect(res.body[0]).toMatchObject({ name: 'Austin', state: 'TX' });
    res = await request(ctx.app).get('/api/cities?q=springfield, il');
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((c: { state: string }) => c.state === 'IL')).toBe(true);
    res = await request(ctx.app).get('/api/cities?q=a');
    expect(res.body).toEqual([]);
  });
});

describe('profile settings', () => {
  it('edits every onboarding field and the changes persist', async () => {
    const { agent } = await signedInAgent(ctx);
    await agent
      .patch('/api/profile')
      .send({ displayName: 'Pat', hasChildren: true, childAgeRanges: ['13-17'], activityLevel: 'very_active', budgetLevel: 4 })
      .expect(200);
    await agent.put('/api/profile/preferences').send({ ratings: allRatings(1) }).expect(200);
    await agent.put('/api/profile/preferences').send({ ratings: { live_music: 4, spa_wellness: 0 } }).expect(200);

    const p = (await agent.get('/api/profile')).body.profile;
    expect(p).toMatchObject({
      displayName: 'Pat',
      hasChildren: true,
      childAgeRanges: ['13-17'],
      activityLevel: 'very_active',
      budgetLevel: 4,
    });
    expect(p.preferences).toEqual({ ...allRatings(1), live_music: 4, spa_wellness: 0 });
  });

  it('turning off "has kids" clears their age ranges', async () => {
    const { agent } = await signedInAgent(ctx);
    await agent.patch('/api/profile').send({ hasChildren: true, childAgeRanges: ['2-4', '9-12'] }).expect(200);
    const res = await agent.patch('/api/profile').send({ hasChildren: false });
    expect(res.body.profile).toMatchObject({ hasChildren: false, childAgeRanges: [] });
    const rows = ctx.db.prepare('SELECT COUNT(*) AS n FROM profile_child_age_ranges').get() as { n: number };
    expect(rows.n).toBe(0);
  });

  it.each([
    [{ hasChildren: true, childAgeRanges: [] }, 'kids with no age range'],
    [{ hasChildren: false, childAgeRanges: ['2-4'] }, 'age ranges without kids'],
    [{ childAgeRanges: ['99+'] }, 'unknown age range'],
    [{ activityLevel: 'couch' }, 'unknown activity level'],
    [{ budgetLevel: 5 }, 'budget above $$$$'],
    [{ budgetLevel: 0 }, 'budget below $'],
    [{ displayName: '' }, 'empty name'],
    [{ email: 'sneaky@example.com' }, 'fields that are not editable here'],
  ] as [object, string][])('rejects %j (%s)', async (patch) => {
    const { agent } = await signedInAgent(ctx);
    const res = await agent.patch('/api/profile').send(patch);
    expect(res.status).toBe(400);
    const p = (await agent.get('/api/profile')).body.profile;
    expect(p).toMatchObject({ displayName: 'Test User', hasChildren: null, activityLevel: null, budgetLevel: null });
  });

  it('rejects out-of-range ratings and unknown categories without saving any of the batch', async () => {
    const { agent } = await signedInAgent(ctx);
    let res = await agent.put('/api/profile/preferences').send({ ratings: { restaurants: 5 } });
    expect(res.status).toBe(400);
    res = await agent.put('/api/profile/preferences').send({ ratings: { restaurants: 2.5 } });
    expect(res.status).toBe(400);
    res = await agent.put('/api/profile/preferences').send({ ratings: { restaurants: 3, skydiving: 4 } });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/skydiving/);
    expect((await agent.get('/api/profile')).body.profile.preferences).toEqual({});
  });

  it('keeps users’ data separate', async () => {
    const a = await signedInAgent(ctx);
    const b = await signedInAgent(ctx);
    await a.agent.patch('/api/profile').send({ budgetLevel: 4 }).expect(200);
    await a.agent.put('/api/profile/preferences').send({ ratings: { restaurants: 4 } }).expect(200);
    const pb = (await b.agent.get('/api/profile')).body.profile;
    expect(pb.budgetLevel).toBeNull();
    expect(pb.preferences).toEqual({});
  });

  it('survives a server restart (data is in the database file)', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { createApp } = await import('../server/app.ts');
    const dir = mkdtempSync(join(tmpdir(), 'ruck-db-'));
    const file = join(dir, 'test.db');
    try {
      let db = openDatabase(file);
      const agent1 = request.agent(createApp({ db, uploadDir: dir, inviteOnly: false }));
      await agent1.post('/api/auth/signup').send({ email: 'restart@example.com', password: 'longenough', displayName: 'R' }).expect(201);
      await agent1.patch('/api/profile').send({ activityLevel: 'light' }).expect(200);
      db.close();

      db = openDatabase(file); // re-running migrations must be a no-op
      const agent2 = request.agent(createApp({ db, uploadDir: dir, inviteOnly: false }));
      await agent2.post('/api/auth/login').send({ email: 'restart@example.com', password: 'longenough' }).expect(200);
      expect((await agent2.get('/api/profile')).body.profile.activityLevel).toBe('light');
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('profile picture', () => {
  it('uploads, serves, replaces and removes the picture', async () => {
    const { agent } = await signedInAgent(ctx);
    const avatarDir = join(ctx.uploadDir, 'avatars');

    let res = await agent.post('/api/profile/avatar').attach('avatar', PNG_1PX, { filename: 'me.png', contentType: 'image/png' });
    expect(res.status).toBe(200);
    const first = res.body.profile.avatarUrl as string;
    expect(first).toMatch(/^\/uploads\/avatars\/\d+-[0-9a-f]+\.png$/);
    const served = await request(ctx.app).get(first);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/png');

    res = await agent.post('/api/profile/avatar').attach('avatar', GIF_1PX, { filename: 'me.gif', contentType: 'image/gif' });
    const second = res.body.profile.avatarUrl as string;
    expect(second).toMatch(/\.gif$/);
    expect(readdirSync(avatarDir)).toEqual([second.split('/').pop()]); // old file deleted

    res = await agent.delete('/api/profile/avatar');
    expect(res.body.profile.avatarUrl).toBeNull();
    expect(existsSync(join(avatarDir, second.split('/').pop()!))).toBe(false);
  });

  it('rejects files that are not images, whatever they claim to be', async () => {
    const { agent } = await signedInAgent(ctx);
    const res = await agent
      .post('/api/profile/avatar')
      .attach('avatar', Buffer.from('<script>alert(1)</script>'), { filename: 'x.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
    expect((await agent.get('/api/profile')).body.profile.avatarUrl).toBeNull();
  });

  it('rejects files over 5 MB', async () => {
    const { agent } = await signedInAgent(ctx);
    const big = Buffer.concat([PNG_1PX, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await agent.post('/api/profile/avatar').attach('avatar', big, { filename: 'big.png', contentType: 'image/png' });
    expect(res.status).toBe(413);
  });

  it('requires a file', async () => {
    const { agent } = await signedInAgent(ctx);
    const res = await agent.post('/api/profile/avatar');
    expect(res.status).toBe(400);
  });
});
