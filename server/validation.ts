import { z } from 'zod';
import {
  ACTIVITY_LEVELS,
  CHILD_AGE_RANGES,
  DISPLAY_NAME_MAX,
  MAX_RATING,
  MIN_RATING,
  PASSWORD_MAX,
  PASSWORD_MIN,
} from '../shared/constants.ts';

// Deliberately simple: something@something.tld, no spaces.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const email = z
  .string({ error: 'Email is required' })
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .regex(EMAIL_RE, 'Enter a valid email address');

export const password = z
  .string({ error: 'Password is required' })
  .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `Password must be at most ${PASSWORD_MAX} characters`);

export const displayName = z
  .string({ error: 'Name is required' })
  .trim()
  .min(1, 'Name is required')
  .max(DISPLAY_NAME_MAX, `Name must be at most ${DISPLAY_NAME_MAX} characters`);

export const signupBody = z.object({ email, password, displayName, inviteCode: z.string().max(100).optional() });
export const forgotBody = z.object({ email });
export const resetBody = z.object({ token: z.string({ error: 'This reset link is invalid' }).min(20).max(200), password });
export const verifyBody = z.object({ token: z.string({ error: 'This confirmation link is invalid' }).min(20).max(200) });
export const deleteAccountBody = z.object({ password: z.string({ error: 'Enter your password to confirm' }).min(1, 'Enter your password to confirm') });

// Login checks shape only; the length rule is for new passwords.
export const loginBody = z.object({
  email: z.string({ error: 'Email is required' }).trim().toLowerCase().min(1, 'Email is required'),
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required'),
});

const activityValues = ACTIVITY_LEVELS.map((a) => a.value) as [string, ...string[]];
const rangeValues = CHILD_AGE_RANGES.map((r) => r.value) as [string, ...string[]];

export const profilePatchBody = z
  .object({
    displayName: displayName.optional(),
    hasChildren: z.boolean().optional(),
    childAgeRanges: z.array(z.enum(rangeValues)).max(rangeValues.length).optional(),
    activityLevel: z.enum(activityValues).optional(),
    budgetLevel: z.number().int().min(1).max(4).optional(),
  })
  .strict();

export const locationBody = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('device'),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  z.object({
    mode: z.literal('city'),
    city: z.string().trim().min(1, 'Pick a city'),
    state: z.string().trim().length(2, 'Use a 2-letter state code'),
  }),
]);

export const preferencesBody = z.object({
  ratings: z.record(z.string(), z.number().int().min(MIN_RATING).max(MAX_RATING)),
});

/** Turn a ZodError into { message, fields } for the API's error shape. */
export function describeZodError(err: z.ZodError): { error: string; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  return { error: Object.values(fields)[0] ?? 'Invalid request', fields };
}
