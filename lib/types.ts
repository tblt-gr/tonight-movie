export type OfferType = "FLATRATE" | "FREE" | "ADS" | "RENT" | "BUY" | string;

export type Offer = {
  id: string;
  name: string;
  icon: string | null;
  type: OfferType;
  url: string | null;
};

export type Film = {
  rank: number;
  title: string;
  year: number | null;
  letterboxdUrl: string;
  runtime: number | null;
  rating: number | null;
  genres: string[];
  tmdbId: number | null;
  justwatchId: string | null;
  justwatchUrl: string | null;
  poster: string | null;
  offers: Offer[];
  matchScore: number;
  availabilityStatus: "verified" | "unknown";
};

export type Provider = { name: string; icon: string | null };

export type ApiErrorCode =
  | "bad_request"
  | "not_found"
  | "rate_limited"
  | "not_configured"
  | "upstream_error"
  | "upstream_timeout"
  | "internal";

export type ApiError = { error: { code: ApiErrorCode; message: string } };

export type MovieSummary = {
  tmdbId: number;
  title: string;
  /** Original-language title, `null` when TMDB has none. */
  originalTitle: string | null;
  /** English title, the one Letterboxd uses for most foreign films; absent outside a search. */
  englishTitle?: string | null;
  year: number | null;
  poster: string | null;
  /** TMDB average on a 0–10 scale, `null` while the film has no votes. */
  rating: number | null;
};

/** A YouTube video: `key` is its id, checked against a strict pattern before it is exposed. */
export type Trailer = { key: string; name: string | null };

export type MovieDetails = MovieSummary & {
  overview: string | null;
  runtime: number | null;
  genres: string[];
  /** Directors, as TMDB credits them. */
  directors: string[];
  /** Top-billed cast, at most `CAST_LIMIT` names. */
  cast: string[];
  offers: Offer[];
  /** `unknown` renders as À vérifier: TMDB has no usable French offer data. */
  availabilityStatus: "verified" | "unknown";
  /** TMDB page crediting JustWatch, where the visitor can open the offers. */
  offersUrl: string | null;
  /** `null` when TMDB lists no YouTube trailer or teaser. */
  trailer: Trailer | null;
};

export type MovieAvailability = Pick<MovieDetails, "offers" | "availabilityStatus" | "offersUrl">;

export type SearchResponse = { results: MovieSummary[] };

export type ProviderInfo = { id: string; name: string; logo: string | null };

export type ProvidersResponse = { providers: ProviderInfo[] };

export type DiscoverResponse = {
  page: number;
  totalPages: number;
  results: MovieSummary[];
};

/** Optional narrowing of a discover call, on top of the providers and the maximum runtime. */
export type DiscoverFilters = {
  minRuntime: number | null;
  /** Minimum TMDB rating on a 0–10 scale. */
  minRating: number | null;
  minYear: number | null;
  maxYear: number | null;
  /** TMDB genre ids, a film matches when it has any of them. */
  genres: number[];
  /** TMDB genre ids a film must not have. */
  excludedGenres: number[];
};
