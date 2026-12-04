import { ApiFailure } from "@/lib/errors";
import { DEFAULT_LOCALE, TMDB_LANGUAGE, type Locale } from "@/lib/i18n/config";
import { GENRES } from "@/lib/genres";
import { normalizeTitle } from "@/lib/match";
import type {
  DiscoverFilters,
  DiscoverResponse,
  MovieDetails,
  MovieAvailability,
  MovieSummary,
  Offer,
  ProvidersResponse,
  SearchResponse,
  Trailer,
} from "@/lib/types";
import { DEFAULT_REGION } from "@/lib/regions";
import { MAX_PAGE, type DiscoverSort } from "@/lib/validation";

const TMDB_API = "https://api.themoviedb.org/3";
const TMDB_SITE = "https://www.themoviedb.org";
const TMDB_IMAGES = "https://image.tmdb.org/t/p/";
const LANGUAGE = TMDB_LANGUAGE.fr;
const ENGLISH = TMDB_LANGUAGE.en;
const REVALIDATE_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 8_000;

const CAST_LIMIT = 4;

const IMAGE_SIZES = { poster: "w342", logo: "w92" } as const;

const OFFER_TYPES = [
  ["flatrate", "FLATRATE"],
  ["free", "FREE"],
  ["ads", "ADS"],
  ["rent", "RENT"],
  ["buy", "BUY"],
] as const;

type TmdbMovie = {
  id?: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  poster_path?: string | null;
  vote_average?: number;
  vote_count?: number;
  adult?: boolean;
  overview?: string;
  runtime?: number | null;
  genres?: { id?: number; name?: string }[];
  credits?: {
    cast?: { name?: string; order?: number }[];
    crew?: { name?: string; job?: string }[];
  };
  videos?: { results?: TmdbVideo[] };
  "watch/providers"?: { results?: Record<string, TmdbRegionProviders | undefined> };
};

type TmdbVideo = {
  key?: string;
  name?: string;
  site?: string;
  type?: string;
  official?: boolean;
  iso_639_1?: string;
  published_at?: string;
};

type TmdbProvider = { provider_id?: number; provider_name?: string; logo_path?: string | null };

type TmdbRegionProviders = { link?: string } & Partial<
  Record<(typeof OFFER_TYPES)[number][0], TmdbProvider[]>
>;

type TmdbPage = { page?: number; total_pages?: number; results?: TmdbMovie[] };

export const MISSING_KEY_MESSAGE =
  "TMDB_API_KEY is not set on the server (a v4 read access token is required)";

/** A v4 read access token is a JWT: it travels in a header, so it never ends up in a cached URL. */
function readToken(): string | null {
  const token = process.env.TMDB_API_KEY?.trim();
  return token?.includes(".") ? token : null;
}

export function isTmdbConfigured(): boolean {
  return readToken() !== null;
}

export function imageUrl(path: string | null | undefined, kind: keyof typeof IMAGE_SIZES) {
  if (!path || !/^\/[\w.-]+$/.test(path)) return null;
  return `${TMDB_IMAGES}${IMAGE_SIZES[kind]}${path}`;
}

const LOGO_FILE = /^[\w-]{8,64}\.(png|jpg)$/;

/** The bytes of a provider logo, or `null` for an unusable file name or a failed download. */
export async function fetchProviderLogo(
  file: string,
): Promise<{ body: ArrayBuffer; type: string } | null> {
  if (!LOGO_FILE.test(file)) return null;
  try {
    const response = await fetch(`${TMDB_IMAGES}${IMAGE_SIZES.logo}/${file}`, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      next: { revalidate: REVALIDATE_SECONDS },
    });
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !type.startsWith("image/")) return null;
    return { body: await response.arrayBuffer(), type };
  } catch {
    return null;
  }
}

async function tmdbGet<T>(
  path: string,
  params: Record<string, string> = {},
  { notFound = false }: { notFound?: boolean } = {},
): Promise<T> {
  const key = readToken();
  if (!key) throw new ApiFailure("not_configured", 503, MISSING_KEY_MESSAGE);

  const url = new URL(`${TMDB_API}${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const headers = { Accept: "application/json", Authorization: `Bearer ${key}` };

  let response: Response;
  try {
    response = await fetch(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      next: { revalidate: REVALIDATE_SECONDS },
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new ApiFailure("upstream_timeout", 504, "The film service took too long to answer");
    }
    throw new ApiFailure("upstream_error", 502, "The film service is unreachable");
  }

  if (response.status === 404 && notFound) throw new ApiFailure("not_found", 404, "Film not found");
  if (!response.ok) {
    // Status and path only: the operator learns about a revoked token without a secret in the logs.
    console.error("TMDB responded", response.status, path);
    if (response.status === 429) {
      throw new ApiFailure(
        "upstream_error",
        503,
        "The film service is busy, try again shortly",
        30,
      );
    }
    throw new ApiFailure("upstream_error", 502, "The film service failed");
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiFailure("upstream_error", 502, "The film service sent an unreadable answer");
  }
}

function summarize(movie: TmdbMovie): MovieSummary | null {
  if (typeof movie.id !== "number" || !movie.title) return null;
  const year = Number.parseInt(movie.release_date?.slice(0, 4) ?? "", 10);
  return {
    tmdbId: movie.id,
    title: movie.title,
    originalTitle: movie.original_title || null,
    year: Number.isFinite(year) ? year : null,
    poster: imageUrl(movie.poster_path, "poster"),
    rating: movie.vote_count && typeof movie.vote_average === "number" ? movie.vote_average : null,
  };
}

function summarizeAll(movies: TmdbMovie[] | undefined): MovieSummary[] {
  return (movies ?? []).flatMap((movie) => summarize(movie) ?? []);
}

/** Maps TMDB's offers for one country. Prime Video and each Prime Video Channel keep their own provider id. */
export function mapOffers(region: TmdbRegionProviders | undefined): Offer[] {
  if (!region) return [];
  const offers: Offer[] = [];
  for (const [tmdbType, type] of OFFER_TYPES) {
    for (const provider of region[tmdbType] ?? []) {
      if (typeof provider.provider_id !== "number" || !provider.provider_name) continue;
      offers.push({
        id: String(provider.provider_id),
        name: provider.provider_name,
        icon: imageUrl(provider.logo_path, "logo"),
        type,
        url: null,
      });
    }
  }
  return offers;
}

function tmdbPageUrl(link: string | undefined): string | null {
  try {
    return link && new URL(link).origin === TMDB_SITE ? link : null;
  } catch {
    return null;
  }
}

/**
 * The stored name of a genre. Settings and URLs spell genres in French whatever the language
 * of the page, so a known id maps onto that name and only the label is translated.
 */
function genreKey(genre: { id?: number; name?: string }): string | null {
  const known = GENRES.find((candidate) => candidate.id === genre.id);
  return known?.name ?? genre.name ?? null;
}

function uniqueNames(people: { name?: string }[] | undefined): string[] {
  const names = (people ?? []).flatMap((person) => person.name?.trim() || []);
  return [...new Set(names)];
}

const YOUTUBE_KEY = /^[\w-]{6,20}$/;
const VIDEO_TYPES = ["Trailer", "Teaser"];

/**
 * The best YouTube trailer: a trailer before a teaser, then the visitor's language before
 * English, then an official upload, then the most recent one.
 */
export function pickTrailer(
  videos: TmdbVideo[] | undefined,
  lang: Locale = DEFAULT_LOCALE,
): Trailer | null {
  const candidates = (videos ?? []).filter(
    (video): video is TmdbVideo & { key: string } =>
      video.site === "YouTube" &&
      VIDEO_TYPES.includes(video.type ?? "") &&
      YOUTUBE_KEY.test(video.key ?? ""),
  );
  const rank = (video: TmdbVideo) => {
    const language = video.iso_639_1 === lang ? 0 : video.iso_639_1 === "en" ? 1 : 2;
    return [language, VIDEO_TYPES.indexOf(video.type ?? ""), video.official ? 0 : 1];
  };
  candidates.sort((a, b) => {
    const left = rank(a);
    const right = rank(b);
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) return left[index] - right[index];
    }
    return (b.published_at ?? "").localeCompare(a.published_at ?? "");
  });
  const best = candidates[0];
  return best ? { key: best.key, name: best.name?.trim() || null } : null;
}

export function mapMovie(
  movie: TmdbMovie,
  regionCode = DEFAULT_REGION,
  lang: Locale = DEFAULT_LOCALE,
): MovieDetails | null {
  const summary = summarize(movie);
  if (!summary) return null;
  const region = movie["watch/providers"]?.results?.[regionCode];
  const offers = mapOffers(region);
  return {
    ...summary,
    overview: movie.overview?.trim() || null,
    runtime: movie.runtime || null,
    genres: (movie.genres ?? []).flatMap((genre) => genreKey(genre) ?? []),
    directors: uniqueNames(movie.credits?.crew?.filter((member) => member.job === "Director")),
    cast: uniqueNames(
      [...(movie.credits?.cast ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    ).slice(0, CAST_LIMIT),
    offers,
    availabilityStatus: offers.length > 0 ? "verified" : "unknown",
    offersUrl: offers.length > 0 ? tmdbPageUrl(region?.link) : null,
    trailer: pickTrailer(movie.videos?.results, lang),
  };
}

/**
 * Letterboxd names most foreign films by their English title, which TMDB's French
 * results do not carry. Both languages are searched and merged by film id.
 */
export async function searchMovies(title: string, year: number | null): Promise<SearchResponse> {
  const search = (language: string) =>
    tmdbGet<TmdbPage>("/search/movie", {
      query: title,
      language,
      include_adult: "false",
      page: "1",
      ...(year === null ? {} : { year: String(year) }),
    });
  const french = await search(LANGUAGE);
  // The English search only adds the English title of films French does not name that way. A
  // French result that already bears the title in the year asked for settles the match alone.
  const settled =
    year !== null &&
    summarizeAll(french.results).some(
      (movie) =>
        movie.year === year &&
        [movie.title, movie.originalTitle ?? ""]
          .map(normalizeTitle)
          .includes(normalizeTitle(title)),
    );
  const english = settled
    ? ({ results: [] } as TmdbPage)
    : await search(ENGLISH).catch(() => ({ results: [] }) as TmdbPage);
  const englishTitles = new Map(
    (english.results ?? []).flatMap((movie) =>
      typeof movie.id === "number" && movie.title ? [[movie.id, movie.title] as const] : [],
    ),
  );
  const known = new Set<number>();
  const results = summarizeAll(french.results).map((movie) => {
    known.add(movie.tmdbId);
    return { ...movie, englishTitle: englishTitles.get(movie.tmdbId) ?? null };
  });
  for (const movie of summarizeAll(english.results)) {
    if (!known.has(movie.tmdbId)) {
      results.push({ ...movie, englishTitle: movie.title });
    }
  }
  return { results };
}

export async function getMovie(
  id: number,
  lang: Locale = DEFAULT_LOCALE,
  regionCode = DEFAULT_REGION,
): Promise<MovieDetails> {
  const movie = await tmdbGet<TmdbMovie>(
    `/movie/${id}`,
    {
      language: TMDB_LANGUAGE[lang],
      append_to_response: "watch/providers,credits,videos",
      // Without it TMDB only returns videos tagged with the page language, often none.
      include_video_language: `${lang},en,null`,
    },
    { notFound: true },
  );
  // include_adult only filters search and discover, not a direct lookup.
  if (movie.adult) throw new ApiFailure("not_found", 404, "Film not found");
  const details = mapMovie(movie, regionCode, lang);
  if (!details)
    throw new ApiFailure("upstream_error", 502, "The film service sent incomplete data");
  return details;
}

/** Refresh offers without downloading the synopsis, credits or videos again. */
export async function getMovieOffers(
  id: number,
  regionCode = DEFAULT_REGION,
): Promise<MovieAvailability> {
  const data = await tmdbGet<{ results?: Record<string, TmdbRegionProviders> }>(
    `/movie/${id}/watch/providers`,
  );
  const region = data.results?.[regionCode];
  const offers = mapOffers(region);
  return {
    offers,
    availabilityStatus: offers.length > 0 ? "verified" : "unknown",
    offersUrl: offers.length > 0 ? tmdbPageUrl(region?.link) : null,
  };
}

export async function getProviders(
  lang: Locale = DEFAULT_LOCALE,
  regionCode = DEFAULT_REGION,
): Promise<ProvidersResponse> {
  const data = await tmdbGet<{
    results?: (TmdbProvider & { display_priorities?: Record<string, number> })[];
  }>("/watch/providers/movie", { language: TMDB_LANGUAGE[lang], watch_region: regionCode });
  const providers = (data.results ?? [])
    .flatMap((provider) =>
      typeof provider.provider_id === "number" && provider.provider_name
        ? [
            {
              info: {
                id: String(provider.provider_id),
                name: provider.provider_name,
                logo: imageUrl(provider.logo_path, "logo"),
              },
              priority: provider.display_priorities?.[regionCode] ?? Number.MAX_SAFE_INTEGER,
            },
          ]
        : [],
    )
    .sort((a, b) => a.priority - b.priority || a.info.name.localeCompare(b.info.name, "fr"));
  return { providers: providers.map(({ info }) => info) };
}

const MIN_RATING_VOTES = "50";

const DISCOVER_ORDER: Record<DiscoverSort, Record<string, string>> = {
  popularity: { sort_by: "popularity.desc" },
  // Without a vote floor, films with one perfect vote would top the list.
  rating: { sort_by: "vote_average.desc", "vote_count.gte": "300" },
  "rating-asc": { sort_by: "vote_average.asc", "vote_count.gte": "300" },
  year: { sort_by: "primary_release_date.desc" },
  "year-asc": { sort_by: "primary_release_date.asc" },
};

export async function discoverMovies(
  providers: number[],
  maxRuntime: number | null,
  page: number,
  sort: DiscoverSort = "popularity",
  filters: Partial<DiscoverFilters> = {},
  lang: Locale = DEFAULT_LOCALE,
  regionCode = DEFAULT_REGION,
): Promise<DiscoverResponse> {
  const data = await tmdbGet<TmdbPage>("/discover/movie", {
    language: TMDB_LANGUAGE[lang],
    watch_region: regionCode,
    with_watch_providers: providers.join("|"),
    with_watch_monetization_types: "flatrate|free|ads",
    include_adult: "false",
    ...DISCOVER_ORDER[sort],
    page: String(page),
    ...(maxRuntime === null ? {} : { "with_runtime.lte": String(maxRuntime) }),
    ...(filters.minRuntime ? { "with_runtime.gte": String(filters.minRuntime) } : {}),
    // A few votes can average anything: a rating floor needs a vote floor to mean something.
    ...(filters.minRating
      ? { "vote_average.gte": String(filters.minRating), "vote_count.gte": MIN_RATING_VOTES }
      : {}),
    ...(filters.minYear ? { "primary_release_date.gte": `${filters.minYear}-01-01` } : {}),
    ...(filters.maxYear ? { "primary_release_date.lte": `${filters.maxYear}-12-31` } : {}),
    ...(filters.genres?.length ? { with_genres: filters.genres.join("|") } : {}),
    ...(filters.excludedGenres?.length ? { without_genres: filters.excludedGenres.join("|") } : {}),
  });
  return {
    page: data.page ?? page,
    totalPages: Math.min(data.total_pages ?? 0, MAX_PAGE),
    results: summarizeAll(data.results),
  };
}

/**
 * The films a provider streams with its subscription, most popular first. Horror and
 * documentaries are left out and a vote floor drops obscure titles: the home page shows
 * these to every visitor.
 */
export async function popularOnProvider(
  providerId: number,
  lang: Locale = DEFAULT_LOCALE,
): Promise<MovieSummary[]> {
  const data = await tmdbGet<TmdbPage>("/discover/movie", {
    language: TMDB_LANGUAGE[lang],
    watch_region: DEFAULT_REGION,
    with_watch_providers: String(providerId),
    with_watch_monetization_types: "flatrate",
    include_adult: "false",
    sort_by: "popularity.desc",
    "vote_count.gte": "100",
    without_genres: "27|99",
  });
  return summarizeAll(data.results);
}
