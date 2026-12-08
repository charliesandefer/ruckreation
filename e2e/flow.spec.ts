import { expect, test, type Page } from '@playwright/test';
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
  await expect(page.getByText('Near Austin, TX')).toBeVisible();
  await page.getByRole('link', { name: 'Activities' }).click();
  await expect(page.getByRole('heading', { name: 'No activities yet' })).toBeVisible();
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
  await expect(page.getByText('Near your current location')).toBeVisible();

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
