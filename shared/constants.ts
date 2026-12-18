// Shared between server and client. The server seeds `categories` from this list
// and validates input against it; adding a category later is an insert, not a schema change.

export const CATEGORIES = [
  { slug: 'nature_parks', name: 'Nature & parks' },
  { slug: 'outdoor_adventure', name: 'Outdoor adventure' },
  { slug: 'sports_spectating', name: 'Sports (spectating)' },
  { slug: 'fitness_participating', name: 'Fitness & sports (participating)' },
  { slug: 'restaurants', name: 'Restaurants' },
  { slug: 'coffee_dessert', name: 'Coffee & dessert' },
  { slug: 'bars_nightlife', name: 'Bars & nightlife' },
  { slug: 'live_music', name: 'Live music' },
  { slug: 'movies_theater', name: 'Movies & theater' },
  { slug: 'history_museums', name: 'History & museums' },
  { slug: 'art_galleries', name: 'Art & galleries' },
  { slug: 'classes_workshops', name: 'Classes & workshops' },
  { slug: 'shopping_markets', name: 'Shopping & markets' },
  { slug: 'spa_wellness', name: 'Spa & wellness' },
  { slug: 'family_games', name: 'Family & games' },
] as const;

export const RATING_LABELS = ['Not for me', 'Meh', 'It’s fine', 'Like it', 'Love it'] as const;
export const MIN_RATING = 0;
export const MAX_RATING = 4;

export const ACTIVITY_LEVELS = [
  { value: 'sedentary', label: 'Sedentary', hint: 'Mostly sitting; short walks at most' },
  { value: 'light', label: 'Light', hint: 'Easy walks, casual outings' },
  { value: 'moderate', label: 'Moderate', hint: 'Hikes, bike rides, hours on your feet' },
  { value: 'very_active', label: 'Very active', hint: 'Long hikes, climbing, endurance stuff' },
] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number]['value'];

export const CHILD_AGE_RANGES = [
  { value: '0-1', label: 'Under 2' },
  { value: '2-4', label: '2–4' },
  { value: '5-8', label: '5–8' },
  { value: '9-12', label: '9–12' },
  { value: '13-17', label: '13–17' },
] as const;
export type ChildAgeRange = (typeof CHILD_AGE_RANGES)[number]['value'];

export const BUDGET_LEVELS = [
  { value: 1, label: '$', hint: 'Free or cheap' },
  { value: 2, label: '$$', hint: 'Moderate' },
  { value: 3, label: '$$$', hint: 'Pricey is fine' },
  { value: 4, label: '$$$$', hint: 'Treat yourself' },
] as const;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const DISPLAY_NAME_MAX = 50;

export type ProfileLocation =
  | { mode: 'device'; latitude: number; longitude: number; updatedAt: string }
  | { mode: 'city'; latitude: number; longitude: number; city: string; state: string; updatedAt: string };

export interface Profile {
  displayName: string;
  avatarUrl: string | null;
  location: ProfileLocation | null;
  hasChildren: boolean | null;
  childAgeRanges: ChildAgeRange[];
  activityLevel: ActivityLevel | null;
  budgetLevel: number | null;
  /** category slug -> rating 0..4; a missing key means "not rated yet". */
  preferences: Record<string, number>;
  onboardingCompleted: boolean;
}

export interface Me {
  /** `emailVerified` is false only for new accounts that haven't opened their link yet. */
  user: { id: number; email: string; createdAt: string; emailVerified: boolean };
  profile: Profile;
}

export interface CityResult {
  name: string;
  state: string;
  latitude: number;
  longitude: number;
}

// --- Discover feed ------------------------------------------------------------------------

/** Every activity template has a stock photo in client/public/activity-photos (credits in client/src/photoCredits.json). */
export const activityPhotoUrl = (templateId: string) => `/activity-photos/${templateId}.jpg`;

export type FeedAction = 'like' | 'pass' | 'done';

export interface FeedCard {
  activityId: number;
  name: string;
  /** Roughly two sentences: what the activity is, then the featured business. */
  description: string;
  categories: string[];
  distanceMiles: number;
  /** 1..4, shown as $..$$$$ */
  priceLevel: number;
  photoUrl: string;
  /** The featured business, looked up live from Google; null when that lookup wasn't possible. */
  place: { name: string; rating: number | null; reviewCount: number } | null;
  /** The upcoming event with the most people planning to attend; null when nobody is. */
  attendance: { eventId: number; eventTitle: string; startsAt: string; count: number } | null;
}

export type FeedState =
  | { status: 'ready'; card: FeedCard; remaining: number; area: string }
  | { status: 'empty'; area: string }
  | { status: 'preparing'; area: string }
  | { status: 'unavailable'; reason: 'no-provider' | 'capacity' | 'failed' | 'no-location'; area?: string };

// --- Activities tab -----------------------------------------------------------------------

export interface ActivityPlace {
  placeId: number;
  name: string;
  /** From the user's saved location; null if they have none. */
  distanceMiles: number | null;
  rating: number | null;
  reviewCount: number;
  /** Looked up live from Google for this response, never stored. Own website when known, else Google Maps. */
  link: string;
  mapsUrl: string;
}

export interface ActivityEvent {
  id: number;
  title: string;
  startsAt: string;
  endsAt: string | null;
  venueName: string | null;
  source: string;
  sourceUrl: string;
  /** People who said they're going. */
  attendeeCount: number;
  /** Whether the signed-in user is one of them. */
  attending: boolean;
}

export interface ActivityItem {
  activityId: number;
  name: string;
  blurb: string | null;
  categories: string[];
  /** Typical cost tier from the catalog, 1..4. */
  priceLevel: number;
  photoUrl: string;
  savedAt: string;
  completedAt: string | null;
  /** Completed activities only. null = not rated yet. */
  rating: number | null;
  wouldRepeat: boolean | null;
  /** Whether other users can see this review. Defaults to true. */
  reviewPublic: boolean;
  events: ActivityEvent[];
}

export interface ActivitiesResponse {
  saved: ActivityItem[];
  completed: ActivityItem[];
}

// --- Social (Stage 4) ---------------------------------------------------------------------

/** All another user ever sees of someone: never an email or location. */
export interface PublicUser {
  id: number;
  displayName: string;
  avatarUrl: string | null;
}

export interface CommunityRating {
  /** Mean of other users' public star ratings, 1 decimal; null with no ratings. */
  average: number | null;
  count: number;
  /** Share (0-100) of public "would try again" answers that were yes; null with none. */
  wouldRepeatPercent: number | null;
}

export interface PublicReview {
  user: PublicUser;
  rating: number | null;
  wouldRepeat: boolean | null;
  reviewedAt: string | null;
}

export interface ActivityDetail {
  activityId: number;
  name: string;
  blurb: string | null;
  categories: string[];
  priceLevel: number;
  photoUrl: string;
  /** Other Ruckreation users' public ratings (the viewer's own are excluded). */
  community: CommunityRating;
  reviews: PublicReview[];
  /** The viewer's own relationship to the activity, or null if they haven't saved it. */
  mine: { completed: boolean; rating: number | null; wouldRepeat: boolean | null; public: boolean } | null;
  places: ActivityPlace[];
  events: ActivityEvent[];
}

export interface EventView extends ActivityEvent {
  activityId: number;
  activityName: string;
  past: boolean;
  /** Up to 100 of the people going, the viewer first. `attendeeCount` is the full number. */
  attendees: PublicUser[];
}
