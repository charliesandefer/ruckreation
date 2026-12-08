/** A business as returned by a Places provider, before it touches the database. */
export interface RawPlace {
  googlePlaceId: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  rating: number | null;
  reviewCount: number;
  /** Google's scale: 0 free, 1 inexpensive, 2 moderate, 3 expensive, 4 very expensive; null = unknown. */
  priceLevel: number | null;
  photoName: string | null;
  /** The business's own website (http/https only), if Google has one. */
  websiteUrl: string | null;
  types: string[];
  businessStatus: string | null;
}

export interface SearchRequest {
  query: string;
  latitude: number;
  longitude: number;
  radiusM: number;
}

export interface PhotoResult {
  bytes: Buffer;
  contentType: string;
}

/** The only surface the rest of the app touches Google (or the fake) through. */
export interface PlacesClient {
  searchText(req: SearchRequest): Promise<RawPlace[]>;
  getPhoto(photoName: string, maxWidthPx: number): Promise<PhotoResult>;
}
