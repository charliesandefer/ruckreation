import type { ActivitiesResponse, ActivityDetail, CityResult, EventView, FeedAction, FeedState, Me, SocialFeedResponse } from '../../shared/constants.ts';

export interface ReviewBody {
  rating?: number;
  wouldRepeat?: boolean;
  public?: boolean;
  /** Empty text removes the comment. */
  comment?: string;
}

export class ApiError extends Error {
  status: number;
  fields: Record<string, string>;
  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, data.fields);
  return data as T;
}

export type ProfilePatch = Partial<{
  displayName: string;
  hasChildren: boolean;
  childAgeRanges: string[];
  activityLevel: string;
  budgetLevel: number;
}>;

export type LocationInput =
  | { mode: 'device'; latitude: number; longitude: number }
  | { mode: 'city'; city: string; state: string };

export const api = {
  me: () => request<Me>('GET', '/api/auth/me'),
  signupInfo: () => request<{ inviteOnly: boolean }>('GET', '/api/auth/signup-info'),
  signup: (body: { email: string; password: string; displayName: string; inviteCode?: string }) => request<Me>('POST', '/api/auth/signup', body),
  login: (body: { email: string; password: string }) => request<Me>('POST', '/api/auth/login', body),
  forgotPassword: (email: string) => request<{ message: string }>('POST', '/api/auth/forgot', { email }),
  resetPassword: (token: string, password: string) => request<void>('POST', '/api/auth/reset', { token, password }),
  deleteAccount: (password: string) => request<void>('DELETE', '/api/auth/account', { password }),
  verifyEmail: (token: string) => request<void>('POST', '/api/auth/verify-email', { token }),
  resendVerification: () => request<{ message: string }>('POST', '/api/auth/resend-verification'),
  report: (body: { userId: number; reason: string; activityId?: number; note?: string }) => request<{ ok: true }>('POST', '/api/reports', body),
  logout: () => request<void>('POST', '/api/auth/logout'),
  updateProfile: (patch: ProfilePatch) => request<Me>('PATCH', '/api/profile', patch),
  setLocation: (loc: LocationInput) => request<Me>('PUT', '/api/profile/location', loc),
  setPreferences: (ratings: Record<string, number>) => request<Me>('PUT', '/api/profile/preferences', { ratings }),
  completeOnboarding: () => request<Me>('POST', '/api/profile/onboarding/complete'),
  uploadAvatar: (file: File) => {
    const fd = new FormData();
    fd.append('avatar', file);
    return request<Me>('POST', '/api/profile/avatar', fd);
  },
  removeAvatar: () => request<Me>('DELETE', '/api/profile/avatar'),
  feed: () => request<FeedState>('GET', '/api/feed'),
  respond: (activityId: number, action: FeedAction) =>
    request<FeedState>('POST', `/api/feed/${activityId}/respond`, { action }),
  activities: () => request<ActivitiesResponse>('GET', '/api/activities'),
  completeActivity: (id: number, review: ReviewBody = {}) =>
    request<ActivitiesResponse>('POST', '/api/activities/' + id + '/complete', review),
  reviewActivity: (id: number, review: ReviewBody) =>
    request<ActivitiesResponse>('PATCH', '/api/activities/' + id + '/review', review),
  activityDetail: (id: number) => request<ActivityDetail>('GET', '/api/activities/' + id),
  placeNotAMatch: (activityId: number, placeId: number) =>
    request<{ ok: true }>('POST', `/api/activities/${activityId}/places/${placeId}/not-a-match`),
  social: (opts: { scope: 'all' | 'city'; before?: string | null }) =>
    request<SocialFeedResponse>('GET', `/api/social?scope=${opts.scope}${opts.before ? `&before=${encodeURIComponent(opts.before)}` : ''}`),
  event: (id: number) => request<EventView>('GET', '/api/events/' + id),
  attendEvent: (id: number) => request<EventView>('PUT', '/api/events/' + id + '/attendance'),
  leaveEvent: (id: number) => request<EventView>('DELETE', '/api/events/' + id + '/attendance'),
  searchCities: (q: string) => request<CityResult[]>('GET', `/api/cities?q=${encodeURIComponent(q)}`),
};

export function getDevicePosition(timeoutMs = 10000): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error("This browser can't share its location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? 'Location permission was denied.'
              : err.code === err.TIMEOUT
                ? 'Getting your location took too long.'
                : "Your location isn't available right now.",
          ),
        ),
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 5 * 60 * 1000 },
    );
  });
}
