import { describe, expect, it } from 'vitest';
import { FakePlacesClient } from '../server/places/fake.ts';
import { GooglePlacesClient, PlacesApiError, SEARCH_FIELD_MASK, parseGooglePlace } from '../server/places/google.ts';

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

  it('asks only for the fields it uses, and stays out of the pricier Atmosphere fields', () => {
    for (const f of ['rating', 'userRatingCount', 'priceLevel', 'location', 'photos', 'businessStatus']) {
      expect(SEARCH_FIELD_MASK).toContain(`places.${f}`);
    }
    expect(SEARCH_FIELD_MASK).toContain('places.websiteUri'); // same billing tier as rating, so free to add
    expect(SEARCH_FIELD_MASK).not.toMatch(/editorialSummary|reviews|generativeSummary|PhoneNumber|regularOpeningHours/);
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

  it('parses places into our shape, including price levels and the first photo', async () => {
    const { fn } = mockFetch(() => json({ places: [GOOD, { ...GOOD, id: 'x2', priceLevel: 'PRICE_LEVEL_FREE', photos: undefined }, { ...GOOD, id: 'x3', priceLevel: undefined }] }));
    const out = await new GooglePlacesClient(KEY, fn).searchText({ query: 'q', latitude: 0, longitude: 0, radiusM: 1000 });
    expect(out[0]).toEqual({
      googlePlaceId: 'ChIJabc',
      name: 'Rainey Paddle Co',
      address: '1 Rainey St, Austin, TX 78701, USA',
      latitude: 30.26,
      longitude: -97.73,
      rating: 4.6,
      reviewCount: 321,
      priceLevel: 2,
      photoName: 'places/ChIJabc/photos/AbC123',
      websiteUrl: 'https://raineypaddle.example/',
      types: ['point_of_interest'],
      businessStatus: 'OPERATIONAL',
    });
    expect(out[1]).toMatchObject({ priceLevel: 0, photoName: null });
    expect(out[2].priceLevel).toBeNull();
  });

  it('only keeps http(s) website links', () => {
    expect(parseGooglePlace({ ...GOOD, websiteUri: 'javascript:alert(1)' })!.websiteUrl).toBeNull();
    expect(parseGooglePlace({ ...GOOD, websiteUri: undefined })!.websiteUrl).toBeNull();
    expect(parseGooglePlace({ ...GOOD, websiteUri: 'http://a.example/x' })!.websiteUrl).toBe('http://a.example/x');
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

  describe('photos', () => {
    const imageResponse = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });

    it('resolves the photo URL with the key, then downloads it WITHOUT the key', async () => {
      const { fn, calls } = mockFetch((c) =>
        c.url.startsWith('https://places.googleapis.com/') ? json({ photoUri: 'https://lh3.googleusercontent.com/abc' }) : imageResponse(),
      );
      const photo = await new GooglePlacesClient(KEY, fn).getPhoto('places/ChIJabc/photos/AbC123', 800);
      expect(photo.contentType).toBe('image/jpeg');
      expect([...photo.bytes]).toEqual([1, 2, 3]);

      expect(calls[0].url).toBe('https://places.googleapis.com/v1/places/ChIJabc/photos/AbC123/media?maxWidthPx=800&skipHttpRedirect=true');
      expect(calls[0].url).not.toContain(KEY);
      expect((calls[0].init!.headers as Record<string, string>)['X-Goog-Api-Key']).toBe(KEY);
      // The second request goes to Google's image host and must not carry the key anywhere.
      expect(calls[1].url).toBe('https://lh3.googleusercontent.com/abc');
      expect(JSON.stringify(calls[1].init ?? {})).not.toContain(KEY);
    });

    it('rejects photo references that are not Places photo names', async () => {
      const { fn, calls } = mockFetch(() => imageResponse());
      const client = new GooglePlacesClient(KEY, fn);
      for (const bad of ['../../etc/passwd', 'http://evil.example/x', 'places/a/photos/b/../../c', 'places/a/photos/']) {
        await expect(client.getPhoto(bad, 800)).rejects.toBeInstanceOf(PlacesApiError);
      }
      expect(calls).toHaveLength(0);
    });

    it('refuses non-https photo locations and non-image responses', async () => {
      let mode: 'http' | 'html' = 'http';
      const { fn } = mockFetch((c) =>
        c.url.startsWith('https://places.googleapis.com/')
          ? json({ photoUri: mode === 'http' ? 'http://insecure.example/p' : 'https://cdn.example/p' })
          : new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      );
      const client = new GooglePlacesClient(KEY, fn);
      await expect(client.getPhoto('places/a/photos/b', 400)).rejects.toThrow(/Unexpected photo location/);
      mode = 'html';
      await expect(client.getPhoto('places/a/photos/b', 400)).rejects.toThrow(/Photo download failed/);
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
});
