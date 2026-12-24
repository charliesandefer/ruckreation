import { describe, expect, it } from 'vitest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { DETAILS_FIELDS_BASIC, DETAILS_FIELDS_RATINGS, GooglePlacesClient, PlacesApiError, SEARCH_FIELD_MASK, parseGooglePlace } from '../server/places/google.ts';

const KEY = 'AIza-SECRET-TEST-KEY';

interface Call {
  url: string;
  init?: RequestInit;
}
function mockFetch(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fn, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const GOOD = {
  id: 'ChIJabc',
  displayName: { text: 'Rainey Paddle Co' },
  formattedAddress: '1 Rainey St, Austin, TX 78701, USA',
  location: { latitude: 30.26, longitude: -97.73 },
  rating: 4.6,
  userRatingCount: 321,
  priceLevel: 'PRICE_LEVEL_MODERATE',
  types: ['point_of_interest'],
  businessStatus: 'OPERATIONAL',
  photos: [{ name: 'places/ChIJabc/photos/AbC123' }],
  websiteUri: 'https://raineypaddle.example/',
};

describe('Google Places client', () => {
  it('sends the key and field mask as headers, never in the URL', async () => {
    const { fn, calls } = mockFetch(() => json({ places: [GOOD] }));
    await new GooglePlacesClient(KEY, fn).searchText({ query: 'kayak rentals in Austin, TX', latitude: 30.27, longitude: -97.74, radiusM: 30_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://places.googleapis.com/v1/places:searchText');
    expect(calls[0].url).not.toContain(KEY);
    const headers = calls[0].init!.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe(KEY);
    expect(headers['X-Goog-FieldMask']).toBe(SEARCH_FIELD_MASK);
  });

  it('searches ask only for what screening needs (types are used in memory to check the fit, never stored): no addresses, prices, photos or websites', () => {
    for (const f of ['id', 'displayName', 'location', 'rating', 'userRatingCount', 'businessStatus', 'types']) {
      expect(SEARCH_FIELD_MASK).toContain(`places.${f}`);
    }
    expect(SEARCH_FIELD_MASK).not.toMatch(/formattedAddress|priceLevel|photos|websiteUri|editorialSummary|reviews|PhoneNumber|OpeningHours/);
  });

  it('biases the search to a circle around the area, capped at the API maximum', async () => {
    const { fn, calls } = mockFetch(() => json({ places: [] }));
    const client = new GooglePlacesClient(KEY, fn);
    await client.searchText({ query: 'q', latitude: 1, longitude: 2, radiusM: 80_000 });
    const body = JSON.parse(calls[0].init!.body as string);
    expect(body.textQuery).toBe('q');
    expect(body.locationBias.circle).toEqual({ center: { latitude: 1, longitude: 2 }, radius: 50_000 });
    expect(body.pageSize).toBe(20);
  });

  it('parses places into the in-memory screening shape (nothing here is stored but id and coordinates)', async () => {
    const { fn } = mockFetch(() => json({ places: [GOOD] }));
    const out = await new GooglePlacesClient(KEY, fn).searchText({ query: 'q', latitude: 0, longitude: 0, radiusM: 1000 });
    expect(out[0]).toEqual({
      googlePlaceId: 'ChIJabc',
      name: 'Rainey Paddle Co',
      latitude: 30.26,
      longitude: -97.73,
      rating: 4.6,
      reviewCount: 321,
      businessStatus: 'OPERATIONAL',
      types: ['point_of_interest'],
    });
  });

  it('skips malformed entries and treats a missing rating as null', () => {
    expect(parseGooglePlace({ id: 'a' })).toBeNull();
    expect(parseGooglePlace({ ...GOOD, location: undefined })).toBeNull();
    expect(parseGooglePlace({ ...GOOD, displayName: undefined })).toBeNull();
    expect(parseGooglePlace({ ...GOOD, rating: undefined, userRatingCount: undefined })).toMatchObject({ rating: null, reviewCount: 0 });
  });

  it('returns no places when Google returns an empty body', async () => {
    const { fn } = mockFetch(() => json({}));
    expect(await new GooglePlacesClient(KEY, fn).searchText({ query: 'q', latitude: 0, longitude: 0, radiusM: 1 })).toEqual([]);
  });

  it('turns API errors into a PlacesApiError that does not contain the key', async () => {
    const { fn } = mockFetch(() => json({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 403));
    const err = await new GooglePlacesClient(KEY, fn)
      .searchText({ query: 'q', latitude: 0, longitude: 0, radiusM: 1 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(PlacesApiError);
    expect(err.status).toBe(403);
    expect(`${err.message} ${err.stack}`).not.toContain(KEY);
  });

  describe('live details', () => {
    it('looks one place up by id with the key in a header and only the fields asked for', async () => {
      const { fn, calls } = mockFetch(() => json(GOOD));
      const d = await new GooglePlacesClient(KEY, fn).getDetails('ChIJabc', { ratings: true });
      expect(d).toEqual({
        name: 'Rainey Paddle Co',
        address: '1 Rainey St, Austin, TX 78701, USA',
        rating: 4.6,
        reviewCount: 321,
        websiteUrl: 'https://raineypaddle.example/',
      });
      expect(calls[0].url).toBe('https://places.googleapis.com/v1/places/ChIJabc');
      expect(calls[0].url).not.toContain(KEY);
      const h = calls[0].init!.headers as Record<string, string>;
      expect(h['X-Goog-Api-Key']).toBe(KEY);
      expect(h['X-Goog-FieldMask']).toBe(DETAILS_FIELDS_RATINGS.join(','));
    });

    it('with ratings off, asks for nothing in the pricier tier and returns no rating', async () => {
      expect(DETAILS_FIELDS_BASIC.join(',')).not.toMatch(/rating|userRatingCount|websiteUri|priceLevel|photos/i);
      const { fn, calls } = mockFetch(() => json({ id: 'ChIJabc', displayName: { text: 'Rainey Paddle Co' } }));
      const d = await new GooglePlacesClient(KEY, fn).getDetails('ChIJabc', { ratings: false });
      expect(d).toMatchObject({ name: 'Rainey Paddle Co', rating: null, reviewCount: 0, websiteUrl: null });
      expect((calls[0].init!.headers as Record<string, string>)['X-Goog-FieldMask']).toBe(DETAILS_FIELDS_BASIC.join(','));
    });

    it('answers null for a place Google no longer has, and only keeps http(s) websites', async () => {
      expect(await new GooglePlacesClient(KEY, mockFetch(() => json({}, 404)).fn).getDetails('gone', { ratings: true })).toBeNull();
      const { fn } = mockFetch(() => json({ ...GOOD, websiteUri: 'javascript:alert(1)' }));
      expect((await new GooglePlacesClient(KEY, fn).getDetails('ChIJabc', { ratings: true }))!.websiteUrl).toBeNull();
    });

    it('rejects ids that could change the request path, and turns errors into PlacesApiError', async () => {
      const { fn, calls } = mockFetch(() => json({ error: { message: 'denied' } }, 403));
      const client = new GooglePlacesClient(KEY, fn);
      for (const bad of ['../x', 'a/b', 'a?b=c', '']) {
        await expect(client.getDetails(bad, { ratings: true })).rejects.toBeInstanceOf(PlacesApiError);
      }
      expect(calls).toHaveLength(0);
      await expect(client.getDetails('ChIJabc', { ratings: true })).rejects.toMatchObject({ status: 403 });
    });
  });
});

describe('fake provider (dev only)', () => {
  it('is deterministic, clearly labeled, and includes a duplicate listing to exercise dedup', async () => {
    const f = new FakePlacesClient();
    const req = { query: 'kayak rentals in Austin, TX', latitude: 30.27, longitude: -97.74, radiusM: 30_000 };
    const a = await f.searchText(req);
    expect(await f.searchText(req)).toEqual(a);
    expect(a.every((p) => p.name.startsWith('Demo '))).toBe(true);
    const dup = a[a.length - 1];
    expect(dup.googlePlaceId.endsWith('-dup')).toBe(true);
    expect(dup.name).toBe(a[0].name);
  });

  it('answers details from the id alone, so nothing needs remembering between calls', async () => {
    const f = new FakePlacesClient();
    const [first] = await f.searchText({ query: 'kayak rentals in Austin, TX', latitude: 30.27, longitude: -97.74, radiusM: 30_000 });
    const d = await new FakePlacesClient().getDetails(first.googlePlaceId, { ratings: true });
    expect(d!.name).toBe(first.name);
    expect(d!.rating).toBe(first.rating);
    expect((await f.getDetails(first.googlePlaceId, { ratings: false }))!.rating).toBeNull();
    expect(await f.getDetails('not-a-fake-id', { ratings: true })).toBeNull();
  });
});
