import { expect, request as pwRequest, test, type Page } from '@playwright/test';
import { CATEGORIES } from '../shared/constants.ts';

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const email = () => `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;

async function signUp(page: Page, address: string) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('Robin');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill('trail-mix-42');
  await page.getByRole('button', { name: 'Sign up' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
}

async function rateAll(page: Page, rating: number) {
  for (const c of CATEGORIES) {
    await page.getByRole('radio', { name: new RegExp(`^${escape(c.name)}: `) }).nth(rating).click();
  }
}
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('sign up, onboard with a typed city, edit settings, log out and back in', async ({ page, context }) => {
  await context.clearPermissions(); // geolocation not granted -> falls back to typing a city
  const address = email();
  await signUp(page, address);

  // Step 1: location. Can't continue without one.
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('Share your location or pick a city');
  await page.getByRole('button', { name: 'Type a city instead' }).click();
  await page.getByRole('combobox', { name: 'US city' }).fill('Austin');
  await page.getByRole('option', { name: 'Austin, TX', exact: true }).click();
  await expect(page.getByText('Austin, TX')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 2: household + activity
  await expect(page.getByRole('heading', { name: 'A bit about you' })).toBeVisible();
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('Pick at least one age range');
  await page.getByText('5–8').click();
  await page.getByRole('radio', { name: /Moderate/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 3: categories
  await expect(page.getByRole('heading', { name: 'What are you into?' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('Rate 15 more categories');
  await rateAll(page, 3);
  await page.getByRole('button', { name: 'Continue' }).click();

  // Step 4: budget
  await page.getByRole('radio', { name: /^\$\$: / }).click();
  await page.getByRole('button', { name: 'Finish' }).click();

  // Shell
  await expect(page).toHaveURL(/\/discover$/);
  await expect(page.getByText('Near Austin, TX', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Activities' }).click();
  await expect(page.getByRole('heading', { name: 'Nothing saved yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Profile' }).click();
  await expect(page).toHaveURL(/\/profile$/);

  // Settings: change name, household, activity, budget, a rating, avatar, city.
  await page.getByLabel('Display name').fill('Robin Q');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.locator('.avatar-name')).toHaveText('Robin Q');

  await page.getByRole('radio', { name: 'No', exact: true }).click();
  await page.getByRole('button', { name: 'Save household' }).click();
  await page.getByRole('radio', { name: /Very active/ }).click();
  await page.getByRole('button', { name: 'Save activity level' }).click();
  await page.getByRole('radio', { name: /^\$\$\$\$: / }).click();
  await page.getByRole('button', { name: 'Save budget' }).click();
  await page.getByRole('radio', { name: 'Live music: Love it' }).click();
  await page.getByRole('button', { name: 'Save interests' }).click();
  await expect(page.getByRole('button', { name: /^Save / })).toHaveCount(0);

  await page.getByTestId('avatar-input').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG_1PX });
  await expect(page.getByRole('img', { name: 'Your profile picture' })).toBeVisible();

  await page.getByRole('combobox', { name: 'US city' }).fill('Portland, OR');
  await page.getByRole('option', { name: 'Portland, OR', exact: true }).click();
  await expect(page.locator('.location-current')).toContainText('Portland, OR');

  // Everything survives a reload...
  await page.reload();
  await expectSavedSettings(page);

  // ...and a log out / log in.
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password');
  await page.getByLabel('Password').fill('trail-mix-42');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/discover$/);
  await page.getByRole('link', { name: 'Profile' }).click();
  await expectSavedSettings(page);
});

async function expectSavedSettings(page: Page) {
  await expect(page.getByLabel('Display name')).toHaveValue('Robin Q');
  await expect(page.getByRole('radio', { name: 'No', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: /Very active/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: /^\$\$\$\$: / })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: 'Live music: Love it' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: 'Restaurants: Like it' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('img', { name: 'Your profile picture' })).toBeVisible();
  await expect(page.locator('.location-current')).toContainText('Portland, OR');
}

test('uses device location when permission is granted, and can switch to a city in settings', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 39.7392, longitude: -104.9903 });
  await signUp(page, email());

  await page.getByRole('button', { name: 'Use my current location' }).click();
  await expect(page.locator('.location-current')).toContainText('Using this device’s location');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: 'No', exact: true }).click();
  await page.getByRole('radio', { name: /Light/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await rateAll(page, 2);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: /^\$: / }).click();
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByText('Near Denver, CO', { exact: true })).toBeVisible();

  const me = await page.request.get('/api/auth/me').then((r) => r.json());
  expect(me.profile.location).toMatchObject({ mode: 'device', latitude: 39.7392, longitude: -104.9903 });

  await page.getByRole('link', { name: 'Profile' }).click();
  await page.getByRole('button', { name: 'Type a city instead' }).click();
  await page.getByRole('combobox', { name: 'US city' }).fill('Denver');
  await page.getByRole('option', { name: 'Denver, CO', exact: true }).click();
  await expect(page.locator('.location-current')).toContainText('Denver, CO');
  await page.getByRole('button', { name: 'Use my current location' }).click();
  await expect(page.locator('.location-current')).toContainText('Using this device’s location');
});


test.describe('Discover feed', () => {
  async function onboardViaApi(page: Page) {
    await signUp(page, email());
    const put = (url: string, data: object) => page.request.put(url, { data });
    expect((await put('/api/profile/location', { mode: 'city', city: 'Austin', state: 'TX' })).ok()).toBe(true);
    expect((await page.request.patch('/api/profile', { data: { hasChildren: false, activityLevel: 'moderate', budgetLevel: 2 } })).ok()).toBe(true);
    const cats = await page.request.get('/api/categories').then((r) => r.json());
    expect((await put('/api/profile/preferences', { ratings: Object.fromEntries(cats.map((c: { slug: string }, i: number) => [c.slug, 2 + (i % 3)])) })).ok()).toBe(true);
    expect((await page.request.post('/api/profile/onboarding/complete')).ok()).toBe(true);
    await page.goto('/discover');
  }
  const cardTitle = (page: Page) => page.locator('.card h2');

  test('shows one card at a time with photo, description, distance and price, and moves on after each action', async ({ page }) => {
    await onboardViaApi(page);
    await expect(cardTitle(page)).toBeVisible({ timeout: 30_000 }); // first visit fetches the area (fake provider)
    await expect(page.locator('.card')).toHaveCount(1);

    const card = page.locator('.card');
    await expect(card.locator('.card-desc')).toContainText('is rated');
    await expect(card.getByLabel(/miles away/)).toBeVisible();
    await expect(card.getByLabel(/^Price \$/)).toBeVisible();
    await expect(card.getByText('Business info from Google Maps')).toBeVisible(); // Google's attribution
    const photoLoaded = await card.locator('.card-photo img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);
    expect(photoLoaded).toBe(true); // our own stock photo, not Google's

    const seen: string[] = [];
    const actions = [
      { name: 'Like', api: 'liked', done: 0 },
      { name: 'Pass', api: 'passed', done: 0 },
      { name: 'Already done this', api: 'liked', done: 1 },
    ];
    for (const a of actions) {
      const title = (await cardTitle(page).textContent())!;
      expect(seen).not.toContain(title);
      seen.push(title);
      await page.getByRole('button', { name: a.name, exact: true }).click();
      await expect(cardTitle(page)).not.toHaveText(title);
    }
    // None of the three come back.
    expect(new Set(seen).size).toBe(3);
    await expect(page.getByText(/more after this/)).toBeVisible();
  });

  test('the three-dot menu on a business hides it as "doesn\'t match the activity"', async ({ page }) => {
    await onboardViaApi(page);
    await expect(cardTitle(page)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: 'Details and ratings' }).click();
    const places = page.locator('.place-row');
    await expect(places.first()).toBeVisible();
    const before = await places.count();
    const name = (await places.first().locator('.place-info a').textContent())!;
    await places.first().getByRole('button', { name: `More options for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'This doesn’t match the activity' }).click();
    await expect(page.getByRole('status').filter({ hasText: `We’ve hidden ${name}` })).toBeVisible();
    await expect(places).toHaveCount(before - 1);
    await page.reload();
    await expect(places.first()).toBeVisible();
    await expect(page.locator('.place-info a', { hasText: name, })).toHaveCount(0); // still hidden for this person (the next nearest one fills in)
  });

  test('swiping right likes and swiping left passes', async ({ page }) => {
    await onboardViaApi(page);
    await expect(cardTitle(page)).toBeVisible({ timeout: 30_000 });
    const before = await page.request.get('/api/feed').then((r) => r.json());

    for (const dx of [160, -160]) {
      const title = (await cardTitle(page).textContent())!;
      const box = (await page.locator('.card-body').boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + 20;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx / 2, y, { steps: 4 });
      await page.mouse.move(x + dx, y, { steps: 4 });
      await page.mouse.up();
      await expect(cardTitle(page)).not.toHaveText(title);
    }
    const after = await page.request.get('/api/feed').then((r) => r.json());
    expect(after.remaining).toBe(before.remaining - 2);
  });

  test('a finger swipe (touch events) likes and passes', async ({ page }) => {
    await onboardViaApi(page);
    await expect(cardTitle(page)).toBeVisible({ timeout: 30_000 });
    const before = await page.request.get('/api/feed').then((r) => r.json());
    const cdp = await page.context().newCDPSession(page);

    for (const dx of [170, -170]) {
      const title = (await cardTitle(page).textContent())!;
      const box = (await page.locator('.card-body').boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + 20;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 8; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 8, y: y + i }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(cardTitle(page)).not.toHaveText(title);
    }
    const after = await page.request.get('/api/feed').then((r) => r.json());
    expect(after.remaining).toBe(before.remaining - 2);
  });

  test('the last card leads to a friendly empty state', async ({ page }) => {
    await onboardViaApi(page);
    await expect(cardTitle(page)).toBeVisible({ timeout: 30_000 });
    // Answer everything but the last card through the API, then finish in the UI.
    let state = await page.request.get('/api/feed').then((r) => r.json());
    while (state.status === 'ready' && state.remaining > 1) {
      state = await page.request.post(`/api/feed/${state.card.activityId}/respond`, { data: { action: 'pass' } }).then((r) => r.json());
    }
    await page.reload();
    await expect(page.getByText('This is the last one for now')).toBeVisible();
    await page.getByRole('button', { name: 'Like', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'You’re all caught up' })).toBeVisible();
    await expect(page.locator('.card')).toHaveCount(0);
  });
  test('Activities tab: save, mark complete with a rating, edit it; "Done it" prompts for a rating', async ({ page }) => {
    await onboardViaApi(page);
    await expect(cardTitle(page)).toBeVisible({ timeout: 30_000 });

    // Like one, and mark another "done it" and rate it from the prompt.
    const liked = (await cardTitle(page).textContent())!;
    await page.getByRole('button', { name: 'Like', exact: true }).click();
    await expect(cardTitle(page)).not.toHaveText(liked);
    const done = (await cardTitle(page).textContent())!;
    await page.getByRole('button', { name: 'Already done this' }).click();
    const prompt = page.getByRole('dialog');
    await expect(prompt.getByRole('heading', { name: 'How was it?' })).toBeVisible();
    await expect(prompt.getByRole('button', { name: 'Save' })).toBeDisabled(); // nothing chosen yet
    await prompt.getByRole('radio', { name: '4 stars' }).click();
    await prompt.getByRole('radio', { name: 'Yes', exact: true }).click();
    await prompt.getByRole('button', { name: 'Save' }).click();
    await expect(prompt).toBeHidden();

    await page.getByRole('link', { name: 'Activities' }).click();
    await expect(page.getByRole('tab', { name: /^Saved \(1\)/ })).toBeVisible();
    const saved = page.getByRole('article', { name: liked });
    await expect(saved).toBeVisible();
    // Businesses are looked up live, so they appear on the activity's page rather than in the list.
    await saved.getByRole('link', { name: liked }).click();
    const businessLink = page.getByLabel('Places').getByRole('link').first();
    await expect(businessLink).toHaveAttribute('href', /^https?:\/\//); // real business link
    await expect(businessLink).toHaveAttribute('target', '_blank');
    await expect(page.getByLabel('Places').getByText('Business info from Google Maps')).toBeVisible();
    await page.goBack();

    // Mark complete -> rating prompt -> save.
    await saved.getByRole('button', { name: 'Mark complete' }).click();
    const rate = page.getByRole('dialog');
    await rate.getByRole('radio', { name: '2 stars' }).click();
    await rate.getByRole('radio', { name: 'No', exact: true }).click();
    await rate.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('article', { name: liked })).toHaveCount(0); // left Saved

    await page.getByRole('tab', { name: /^Completed \(2\)/ }).click();
    const first = page.getByRole('article', { name: liked });
    await expect(first.getByRole('img', { name: '2 out of 5 stars' })).toBeVisible();
    await expect(first.getByText('Would try again: No')).toBeVisible();
    const second = page.getByRole('article', { name: done });
    await expect(second.getByRole('img', { name: '4 out of 5 stars' })).toBeVisible();
    await expect(second.getByText('Would try again: Yes')).toBeVisible();

    // Edit afterwards, and it sticks across a reload.
    await first.getByRole('button', { name: 'Edit rating' }).click();
    await page.getByRole('dialog').getByRole('radio', { name: '5 stars' }).click();
    await page.getByRole('dialog').getByRole('radio', { name: 'Yes', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(first.getByRole('img', { name: '5 out of 5 stars' })).toBeVisible();
    await page.reload();
    await page.getByRole('tab', { name: /^Completed/ }).click();
    await expect(page.getByRole('article', { name: liked }).getByText('Would try again: Yes')).toBeVisible();
  });
});

test.describe('Social feed and cities', () => {
  test('a comment shows up in the Social tab; Activities are kept apart by city and switch with the chips', async ({ page }) => {
    // Onboard in Austin (via the API, like the Discover tests).
    await signUp(page, email());
    const cats = await page.request.get('/api/categories').then((r) => r.json());
    await page.request.put('/api/profile/location', { data: { mode: 'city', city: 'Austin', state: 'TX' } });
    await page.request.patch('/api/profile', { data: { hasChildren: false, activityLevel: 'moderate', budgetLevel: 2 } });
    await page.request.put('/api/profile/preferences', { data: { ratings: Object.fromEntries(cats.map((c: { slug: string }, i: number) => [c.slug, 2 + (i % 3)])) } });
    await page.request.post('/api/profile/onboarding/complete');
    await page.goto('/discover');
    const title = page.locator('.card h2');
    await expect(title).toBeVisible({ timeout: 30_000 });

    // Do one thing in Austin, with a rating and a comment.
    const austinActivity = (await title.textContent())!;
    await page.getByRole('button', { name: 'Already done this' }).click();
    const prompt = page.getByRole('dialog');
    await prompt.getByRole('radio', { name: '5 stars' }).click();
    await prompt.getByLabel(/Add a comment/).fill('Went at sunset, would go again.');
    await prompt.getByRole('button', { name: 'Save' }).click();
    await expect(prompt).toBeHidden();

    // It appears in the Social feed with the city, stars and comment.
    await page.getByRole('link', { name: 'Social' }).click();
    // Other tests' users share this database, so pick out this test's own post by its comment.
    const post = page.getByRole('article', { name: new RegExp(escape(austinActivity)) }).filter({ hasText: 'Went at sunset, would go again.' });
    await expect(post).toBeVisible();
    await expect(post.getByText('(you)')).toBeVisible();
    await expect(post.getByText('Austin, TX')).toBeVisible();
    await expect(post.getByRole('img', { name: '5 out of 5 stars' })).toBeVisible();
    await expect(post.getByText('Went at sunset, would go again.')).toBeVisible();
    await page.getByRole('tab', { name: /only$/ }).click(); // "Austin only"
    await expect(post).toBeVisible();

    // Move to Dallas: Activities now shows Dallas (empty), and Austin is one tap away.
    expect((await page.request.put('/api/profile/location', { data: { mode: 'city', city: 'Dallas', state: 'TX' } })).ok()).toBe(true);
    await page.goto('/discover');
    await expect(title).toBeVisible({ timeout: 30_000 });
    const dallasActivity = (await title.textContent())!;
    await page.getByRole('button', { name: 'Like', exact: true }).click();

    await page.getByRole('link', { name: 'Activities' }).click();
    await expect(page.getByText('In Dallas, TX')).toBeVisible();
    await expect(page.getByRole('tab', { name: /Dallas, TX/ })).toHaveAttribute('aria-selected', 'true');
    // The same activity can exist in both cities, so tell them apart by the counts, not the names.
    await expect(page.getByRole('tab', { name: /^Saved \(1\)/ })).toBeVisible();
    await expect(page.getByRole('article', { name: dallasActivity })).toBeVisible();
    await page.getByRole('tab', { name: /^Completed \(0\)/ }).click();
    await expect(page.getByRole('article')).toHaveCount(0); // Austin's completed activity is not mixed in

    await page.getByRole('tab', { name: /Austin, TX/ }).click();
    await expect(page.getByText('In Austin, TX (not where you are now)')).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Saved \(0\)/ })).toBeVisible(); // Dallas's saved one is not here
    await page.getByRole('tab', { name: /^Completed \(1\)/ }).click();
    const done = page.getByRole('article', { name: austinActivity });
    await expect(done.getByText('Went at sunset, would go again.')).toBeVisible();
  });
});

test.describe('Social: public ratings and event attendance', () => {
  const PASSWORD = 'trail-mix-42';

  async function setUpProfile(api: { put: Function; patch: Function; post: Function; get: Function }) {
    const cats = await api.get('/api/categories').then((r: { json: () => Promise<{ slug: string }[]> }) => r.json());
    await api.put('/api/profile/location', { data: { mode: 'city', city: 'Austin', state: 'TX' } });
    await api.patch('/api/profile', { data: { hasChildren: false, activityLevel: 'moderate', budgetLevel: 2 } });
    await api.put('/api/profile/preferences', { data: { ratings: Object.fromEntries(cats.map((c: { slug: string }, i: number) => [c.slug, 2 + (i % 3)])) } });
    await api.post('/api/profile/onboarding/complete');
  }

  test('a private rating disappears for others; attending shows on the event, the card and un-doing removes it', async ({ page, baseURL }) => {
    // Robin (in the UI) and Blair (through the API) share Austin.
    await signUp(page, email());
    await setUpProfile(page.request);
    await page.goto('/discover');
    await expect(page.locator('.card h2')).toBeVisible({ timeout: 30_000 });

    // Visiting Activities pulls in the (demo) events; find an activity that has some.
    await page.request.get('/api/activities');
    let eventActivity = 0;
    let eventId = 0;
    await expect
      .poll(
        async () => {
          for (let id = 1; id <= 44; id++) {
            const d = await page.request.get(`/api/activities/${id}`).then((r) => r.json());
            if (d.events?.length) {
              eventActivity = id;
              eventId = d.events[0].id;
              return true;
            }
          }
          return false;
        },
        { timeout: 20_000 },
      )
      .toBe(true);

    const blair = await pwRequest.newContext({ baseURL });
    expect((await blair.post('/api/auth/signup', { data: { email: email(), password: PASSWORD, displayName: 'Blair' } })).ok()).toBe(true);
    await setUpProfile(blair);
    await blair.post(`/api/feed/${eventActivity}/respond`, { data: { action: 'like' } });
    await blair.post(`/api/activities/${eventActivity}/complete`, { data: { rating: 5, wouldRepeat: true } });

    // Public by default: Robin sees Blair's rating.
    await page.goto(`/activities/${eventActivity}`);
    await expect(page.getByText('Ruckreation users:')).toBeVisible();
    await expect(page.getByText('5.0★ (1 rating)')).toBeVisible();
    await expect(page.getByText('Google:')).toHaveCount(0); // no Google rating is stored, so none is averaged in
    await expect(page.getByLabel('What other people said').getByText('Blair', { exact: true })).toBeVisible();

    // Blair hides it: gone from the aggregate and the list.
    await blair.patch(`/api/activities/${eventActivity}/review`, { data: { public: false } });
    await page.reload();
    await expect(page.getByText('no ratings yet')).toBeVisible();
    await expect(page.getByText('Blair')).toHaveCount(0);

    // Event page: declare, see yourself listed, un-declare.
    await page.getByRole('link', { name: /Demo .* event/ }).first().click();
    await expect(page.getByText('No one has said they’re going yet')).toBeVisible();
    await page.getByRole('button', { name: 'I’m going' }).click();
    await expect(page.getByRole('heading', { name: '1 planning to attend' })).toBeVisible();
    await expect(page.getByText('Robin (you)')).toBeVisible();
    await page.getByRole('button', { name: /Cancel/ }).click();
    await expect(page.getByText('No one has said they’re going yet')).toBeVisible();

    // Discover card bar: absent at zero, present once Blair declares.
    // Skip cards (through the API) until the event activity is the one on screen.
    for (let i = 0; i < 60; i++) {
      const f = await page.request.get('/api/feed').then((r) => r.json());
      if (f.status !== 'ready' || f.card.activityId === eventActivity) break;
      await page.request.post(`/api/feed/${f.card.activityId}/respond`, { data: { action: 'pass' } });
    }
    await page.goto('/discover');
    await expect(page.locator('.card h2')).toBeVisible();
    await expect(page.locator('.attend-bar')).toHaveCount(0);
    await blair.put(`/api/events/${eventId}/attendance`);
    await page.reload();
    await expect(page.locator('.attend-bar')).toContainText('1 person planning to attend');
    await blair.delete(`/api/events/${eventId}/attendance`);
    await page.reload();
    await expect(page.locator('.attend-bar')).toHaveCount(0);
    await blair.dispose();
  });
});

test.describe('Password reset and account deletion', () => {
  test('forgot-password shows the same confirmation, and a bad reset link explains itself', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await page.getByLabel('Email').fill('nobody@example.com');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByRole('status')).toContainText('If that email has an account');

    await page.goto('/reset-password');
    await expect(page.getByRole('heading', { name: 'This link isn’t valid' })).toBeVisible();

    await page.goto('/reset-password?token=' + 'x'.repeat(43));
    await expect(page).toHaveURL(/\/reset-password$/); // the token is taken out of the address bar
    await page.getByLabel('New password', { exact: true }).fill('short');
    await page.getByLabel('Confirm new password').fill('short');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('alert')).toContainText('at least');
    await page.getByLabel('New password', { exact: true }).fill('a long enough pass');
    await page.getByLabel('Confirm new password').fill('a long enough pass');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('alert')).toContainText('invalid or has expired');

    // The success screen (the server's side is covered by unit tests, since e2e has no inbox).
    await page.route('**/api/auth/reset', (route) => route.fulfill({ status: 204 }));
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
    await page.getByRole('link', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('deleting your account asks for the password, signs you out, and the login stops working', async ({ page, context }) => {
    await context.clearPermissions();
    const address = email();
    await signUp(page, address);
    await page.request.put('/api/profile/location', { data: { mode: 'city', city: 'Austin', state: 'TX' } });
    // Finish onboarding through the API so the Profile tab is reachable.
    const cats = await page.request.get('/api/categories').then((r) => r.json());
    await page.request.patch('/api/profile', { data: { hasChildren: false, activityLevel: 'moderate', budgetLevel: 2 } });
    await page.request.put('/api/profile/preferences', { data: { ratings: Object.fromEntries(cats.map((c: { slug: string }) => [c.slug, 3])) } });
    await page.request.post('/api/profile/onboarding/complete');
    await page.goto('/profile');

    await page.getByRole('button', { name: 'Delete my account…' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('your ratings, including any shown to other users')).toBeVisible();
    await dialog.getByLabel('Enter your password to confirm').fill('wrong-password');
    await dialog.getByRole('button', { name: 'Delete everything' }).click();
    await expect(dialog.getByRole('alert')).toContainText('isn’t right');

    await dialog.getByLabel('Enter your password to confirm').fill('trail-mix-42');
    await dialog.getByRole('button', { name: 'Delete everything' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel('Email').fill(address);
    await page.getByLabel('Password').fill('trail-mix-42');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toContainText('Wrong email or password');
  });
});
