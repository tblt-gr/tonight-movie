import { availabilityOn, collator, streamingOffers, STREAM_TYPES } from "@/lib/catalog";
import { normalizeTitle } from "@/lib/match";
import type { StoredFilm } from "@/lib/storage/schema";
import type { MovieDetails, MovieSummary } from "@/lib/types";
import { FIRST_YEAR } from "@/lib/draw-state";
import { GENRES } from "@/lib/genres";
import { MAX_RUNTIME } from "@/lib/validation";

export const PAGE_SIZE = 30;

/** Films looked up per round trip when a page is not full yet. */
export const LOOKUP_BATCH = 12;

export type BrowseSort = "rank" | "rating" | "runtime" | "title" | "year";
export type BrowseOrder = "asc" | "desc";
export type BrowseView = "grid" | "list";
export type BrowseMode = "lists" | "services";

/** `all` ignores availability; any other chosen service is a provider id. */
export const SERVICE_ANY = "all";

/** Any-service browsing includes outside subscriptions, with the visitor's services first. */
export function offersForCard(
  film: Pick<MovieDetails, "offers" | "availabilityStatus">,
  services: ReadonlySet<string>,
  selected: readonly string[],
) {
  if (film.availabilityStatus !== "verified") return [];
  return streamingOffers(film, services)
    .filter(
      (offer) =>
        selected.includes(SERVICE_ANY) || services.has(offer.id) || selected.includes(offer.id),
    )
    .slice(0, 3);
}

/** « Any service » and specific services exclude each other: the last choice made wins. */
export function exclusiveAnyService(previous: readonly string[], next: readonly string[]) {
  if (!next.includes(SERVICE_ANY)) return [...next];
  return previous.includes(SERVICE_ANY) ? next.filter((id) => id !== SERVICE_ANY) : [SERVICE_ANY];
}

const MAX_SERVICES = 20;

export type BrowseFilters = {
  query: string;
  minDuration: number | null;
  maxDuration: number | null;
  minRating: number | null;
  minYear: number | null;
  maxYear: number | null;
  /** Chosen services; empty means any of the visitor's own. */
  services: string[];
  /** Genre names; a film matches when it has any of them. */
  genres: string[];
  /** Genre names a film must not have. */
  excludedGenres: string[];
  /** A saved list id or the services source; empty follows the draw settings. */
  source: string;
  hideSeen: boolean;
  sort: BrowseSort;
  order: BrowseOrder;
  view: BrowseView;
};

export const DEFAULT_FILTERS: BrowseFilters = {
  query: "",
  minDuration: null,
  maxDuration: null,
  minRating: null,
  minYear: null,
  maxYear: null,
  services: [],
  genres: [],
  excludedGenres: [],
  source: "",
  hideSeen: false,
  sort: "rank",
  order: "desc",
  view: "grid",
};

const LIST_SORTS: BrowseSort[] = ["rank", "rating", "runtime", "year", "title"];
// Runtime is ordered locally over loaded results; TMDB cannot sort by runtime.
const SERVICES_SORTS: BrowseSort[] = ["rank", "rating", "runtime", "year"];

export const defaultOrder = (sort: BrowseSort): BrowseOrder =>
  sort === "runtime" || sort === "title" ? "asc" : "desc";

export type SortChoice = { sort: BrowseSort; order: BrowseOrder };

/** One entry per sort and direction, the default direction first. */
export const sortChoices = (mode: BrowseMode): SortChoice[] =>
  (mode === "lists" ? LIST_SORTS : SERVICES_SORTS).flatMap((sort): SortChoice[] => {
    const order = defaultOrder(sort);
    // The source's own order is not reversible.
    if (sort === "rank") return [{ sort, order }];
    return [
      { sort, order },
      { sort, order: order === "asc" ? "desc" : "asc" },
    ];
  });

const MAX_QUERY = 100;

/** Invalid or unknown values fall back to the defaults so a stale link still opens. */
const duration = (raw: string | null) => {
  const value = raw !== null && /^\d{1,3}$/.test(raw) ? Number(raw) : null;
  return value !== null && value >= 1 && value <= MAX_RUNTIME ? value : null;
};

const year = (raw: string | null) => {
  const value = raw !== null && /^\d{4}$/.test(raw) ? Number(raw) : null;
  return value !== null && value >= FIRST_YEAR && value <= new Date().getFullYear() ? value : null;
};

const genreNames = (raw: string | null) =>
  (raw ?? "").split(",").filter((name) => GENRES.some((genre) => genre.name === name));

export function parseFilters(params: URLSearchParams): BrowseFilters {
  const rating = params.get("rating");
  const services = [
    ...new Set((params.get("service") ?? "").split(",").filter((id) => /^(all|\d{1,6})$/.test(id))),
  ].slice(0, MAX_SERVICES);
  const sort = params.get("sort");
  return {
    query: (params.get("q") ?? "").slice(0, MAX_QUERY),
    minDuration: duration(params.get("minduration")),
    maxDuration: duration(params.get("duration")),
    minRating: rating !== null && /^[1-9](\.5)?$/.test(rating) ? Number(rating) : null,
    minYear: year(params.get("from")),
    maxYear: year(params.get("until")),
    services,
    genres: genreNames(params.get("genres")),
    excludedGenres: genreNames(params.get("nogenres")),
    source: /^[\w-]{1,64}$/.test(params.get("source") ?? "") ? params.get("source")! : "",
    hideSeen: params.get("seen") === "1",
    sort: LIST_SORTS.includes(sort as BrowseSort) ? (sort as BrowseSort) : DEFAULT_FILTERS.sort,
    order:
      params.get("order") === "asc" || params.get("order") === "desc"
        ? (params.get("order") as BrowseOrder)
        : defaultOrder(sort as BrowseSort),
    view: params.get("view") === "list" ? "list" : "grid",
  };
}

/** The query string (without `?`) holding only what differs from the defaults. */
export function serializeFilters(filters: BrowseFilters): string {
  const params = new URLSearchParams();
  if (filters.query) params.set("q", filters.query);
  if (filters.minDuration !== null) params.set("minduration", String(filters.minDuration));
  if (filters.maxDuration !== null) params.set("duration", String(filters.maxDuration));
  if (filters.minRating !== null) params.set("rating", String(filters.minRating));
  if (filters.minYear !== null) params.set("from", String(filters.minYear));
  if (filters.maxYear !== null) params.set("until", String(filters.maxYear));
  if (filters.services.length > 0) params.set("service", filters.services.join(","));
  if (filters.genres.length > 0) params.set("genres", filters.genres.join(","));
  if (filters.excludedGenres.length > 0) params.set("nogenres", filters.excludedGenres.join(","));
  if (filters.source) params.set("source", filters.source);
  if (filters.hideSeen) params.set("seen", "1");
  if (filters.sort !== DEFAULT_FILTERS.sort) params.set("sort", filters.sort);
  if (filters.order !== defaultOrder(filters.sort)) params.set("order", filters.order);
  if (filters.view !== DEFAULT_FILTERS.view) params.set("view", filters.view);
  return params.toString();
}

/** `failed` is a lookup that did not answer: the film stays visible and flagged. */
export type DetailState = MovieDetails | "failed";

export type Verdict = { verdict: "show" | "hide" | "pending"; uncertain: boolean };

const SHOW: Verdict = { verdict: "show", uncertain: false };
const FLAGGED: Verdict = { verdict: "show", uncertain: true };
const HIDE: Verdict = { verdict: "hide", uncertain: false };
const PENDING: Verdict = { verdict: "pending", uncertain: false };

const hasStream = (detail: MovieDetails, providerId: string) =>
  detail.offers.some((offer) => STREAM_TYPES.has(offer.type) && offer.id === providerId);

/** An unknown year passes here; it is judged again once the details are known. */
const inYears = (value: number | null, filters: BrowseFilters) =>
  value === null ||
  ((filters.minYear === null || value >= filters.minYear) &&
    (filters.maxYear === null || value <= filters.maxYear));

/**
 * Whether an imported film belongs in the results. A weak match, a failed lookup or an
 * unknown offer is never counted as available: it is hidden when the visitor filters on
 * services, and shown flagged (`uncertain`) when any service will do.
 */
export function classifyListFilm(
  film: StoredFilm,
  detail: DetailState | undefined,
  filters: BrowseFilters,
  services: ReadonlySet<string>,
): Verdict {
  if (filters.hideSeen && film.seen) return HIDE;
  if (filters.query && !normalizeTitle(film.title).includes(normalizeTitle(filters.query))) {
    return HIDE;
  }
  if (!inYears(film.year, filters)) return HIDE;
  const anyService = filters.services.includes(SERVICE_ANY);
  const unsure = anyService ? FLAGGED : HIDE;
  if (film.confidence === null) return PENDING;
  if (film.confidence < 1 || film.tmdbId === null) return unsure;
  // The stored facts judge duration, rating and year, so a film they rule out is never looked up.
  const known = typeof detail === "object" ? detail : film.facts;
  if (known) {
    if (filters.minDuration !== null || filters.maxDuration !== null) {
      if (known.runtime === null) return HIDE;
      if (filters.minDuration !== null && known.runtime < filters.minDuration) return HIDE;
      if (filters.maxDuration !== null && known.runtime > filters.maxDuration) return HIDE;
    }
    if (filters.minRating !== null && (known.rating === null || known.rating < filters.minRating)) {
      return HIDE;
    }
    if (film.year === null && !inYears(known.year, filters)) return HIDE;
  }
  if (detail === undefined) return PENDING;
  if (detail === "failed") return unsure;

  if (filters.genres.length > 0 && !filters.genres.some((name) => detail.genres.includes(name))) {
    return HIDE;
  }
  if (filters.excludedGenres.some((name) => detail.genres.includes(name))) return HIDE;

  if (anyService) return detail.availabilityStatus === "unknown" ? FLAGGED : SHOW;
  if (detail.availabilityStatus === "unknown") return unsure;
  const onService =
    filters.services.length === 0
      ? availabilityOn(detail, services) === "available"
      : filters.services.some((id) => hasStream(detail, id));
  return onService ? SHOW : HIDE;
}

export type Shown = { film: StoredFilm; detail?: MovieDetails; uncertain: boolean };

export type ListPlan = {
  shown: Shown[];
  /** Films to look up next, in walking order. */
  pending: StoredFilm[];
  /** The page is full. */
  done: boolean;
  /** Every film was judged and no further results remain. */
  exhausted: boolean;
  /** Films with enough data to order, or already judged when the order is known. */
  judged: number;
  total: number;
  /** Missing sorting facts must be loaded before the first page can be ordered. */
  full: boolean;
};

const factSort = (sort: BrowseSort): sort is "runtime" | "rating" =>
  sort === "runtime" || sort === "rating";

const missingFacts = (film: StoredFilm, details: ReadonlyMap<number, DetailState>) =>
  !film.facts &&
  film.confidence === 1 &&
  film.tmdbId !== null &&
  details.get(film.tmdbId) === undefined;

/** Unmatched films and failed lookups cannot supply facts, so neither holds up the order. */
export const needsFullSort = (
  sort: BrowseSort,
  films: StoredFilm[],
  details: ReadonlyMap<number, DetailState> = new Map(),
) => factSort(sort) && films.some((film) => missingFacts(film, details));

/** Stored facts and loaded details order the source before any availability lookup. */
function walkOrder(
  films: StoredFilm[],
  details: ReadonlyMap<number, DetailState>,
  sort: BrowseSort,
  order: BrowseOrder,
): StoredFilm[] {
  if (sort === "title") {
    const sign = order === "asc" ? 1 : -1;
    return [...films].sort((a, b) => sign * collator.compare(a.title, b.title));
  }
  if (sort === "year")
    return [...films].sort((a, b) => nullsLast(a.year, b.year, order === "asc" ? 1 : -1));
  if (factSort(sort)) {
    const value = (film: StoredFilm) => {
      const detail = film.tmdbId === null ? undefined : details.get(film.tmdbId);
      return typeof detail === "object" ? detail[sort] : film.facts?.[sort];
    };
    return [...films].sort((a, b) => nullsLast(value(a), value(b), order === "asc" ? 1 : -1));
  }
  return films;
}

/** Walk only far enough to fill the requested page, with bounded lookups. */
export function planListPage(
  films: StoredFilm[],
  details: ReadonlyMap<number, DetailState>,
  filters: BrowseFilters,
  services: ReadonlySet<string>,
  limit: number,
  batch: number,
): ListPlan {
  const shown: Shown[] = [];
  const pending: StoredFilm[] = [];
  if (needsFullSort(filters.sort, films, details)) {
    const missing = films.filter(
      (film) =>
        missingFacts(film, details) &&
        classifyListFilm(film, undefined, filters, services).verdict === "pending",
    );
    // Complete the order before checking offers: one missing fact must not refresh every film.
    if (missing.length > 0) {
      return {
        shown,
        pending: missing.slice(0, batch),
        done: false,
        exhausted: false,
        judged: films.length - missing.length,
        total: films.length,
        full: true,
      };
    }
  }
  const ordered = walkOrder(films, details, filters.sort, filters.order);
  let walked = 0;
  const publish = (done: boolean, exhausted: boolean): ListPlan => {
    const sorted = sortShown(shown, filters.sort, filters.order);
    return {
      shown: sorted,
      pending,
      done,
      exhausted,
      judged: Math.max(0, walked - pending.length),
      total: ordered.length,
      full: false,
    };
  };
  for (const film of ordered) {
    if (pending.length === 0 && shown.length >= limit) {
      return publish(true, false);
    }
    if (pending.length >= batch) break;
    walked++;
    const detail = film.tmdbId === null ? undefined : details.get(film.tmdbId);
    const { verdict, uncertain } = classifyListFilm(film, detail, filters, services);
    if (verdict === "pending") pending.push(film);
    else if (verdict === "show" && pending.length === 0) {
      shown.push({ film, detail: typeof detail === "object" ? detail : undefined, uncertain });
    }
  }
  const walkedAll = pending.length < batch;
  return publish(pending.length === 0, pending.length === 0 && walkedAll);
}

const nullsLast = (a: number | null | undefined, b: number | null | undefined, sign: 1 | -1) => {
  if (a == null) return b == null ? 0 : 1;
  if (b == null) return -1;
  return (a - b) * sign;
};

type SortValues = {
  title: string;
  year: number | null;
  rating?: number | null;
  runtime?: number | null;
};

/** Missing values stay last in both directions; stable ties retain the source order. */
export function compareBrowseFilms(
  a: SortValues,
  b: SortValues,
  sort: BrowseSort,
  order: BrowseOrder,
): number {
  if (sort === "title") return (order === "asc" ? 1 : -1) * collator.compare(a.title, b.title);
  if (sort === "rank") return 0;
  return nullsLast(a[sort], b[sort], order === "asc" ? 1 : -1);
}

export function sortShown(
  items: Shown[],
  sort: BrowseSort,
  order: BrowseOrder = defaultOrder(sort),
): Shown[] {
  const values = ({ film, detail }: Shown): SortValues => ({
    title: film.title,
    year: film.year ?? detail?.year ?? null,
    rating: detail ? detail.rating : film.facts?.rating,
    runtime: detail ? detail.runtime : film.facts?.runtime,
  });
  return [...items].sort((a, b) => compareBrowseFilms(values(a), values(b), sort, order));
}

const titleYear = (title: string, year: number | null) => `${normalizeTitle(title)}|${year ?? ""}`;

export type SeenIndex = { ids: Set<number>; titles: Set<string> };

export function seenIndex(films: StoredFilm[]): SeenIndex {
  const index: SeenIndex = { ids: new Set(), titles: new Set() };
  for (const film of films) {
    if (!film.seen) continue;
    if (film.tmdbId !== null) index.ids.add(film.tmdbId);
    index.titles.add(titleYear(film.title, film.year));
  }
  return index;
}

/** Same rule as the draw: a TMDB id or an equal normalized title and year means seen. */
export function isSeen(
  seen: SeenIndex,
  film: { tmdbId: number | null; title: string; year: number | null },
): boolean {
  return (
    (film.tmdbId !== null && seen.ids.has(film.tmdbId)) ||
    seen.titles.has(titleYear(film.title, film.year))
  );
}

export function filterGlobalResults(
  results: MovieSummary[],
  seen: SeenIndex,
  hideSeen: boolean,
): MovieSummary[] {
  if (!hideSeen) return results;
  return results.filter((movie) => !isSeen(seen, movie));
}

export type GlobalShown = { movie: MovieSummary; detail?: MovieDetails; uncertain: boolean };

export type GlobalPlan = {
  shown: GlobalShown[];
  /** Films to look up before the page can go on, in result order. */
  pending: MovieSummary[];
  /** Results remain past the ones judged. */
  rest: boolean;
};

/**
 * TMDB discover matches the providers through any offer, rent and buy included, and the
 * streaming types through any provider: a film rented on a chosen service and streamed
 * elsewhere passes. Its details settle it. A failed lookup or unknown offers stay, flagged.
 */
export function planGlobalPage(
  results: MovieSummary[],
  details: ReadonlyMap<number, DetailState>,
  seen: SeenIndex,
  hideSeen: boolean,
  providers: ReadonlySet<string>,
  limit: number,
): GlobalPlan {
  const shown: GlobalShown[] = [];
  const pending: MovieSummary[] = [];
  const candidates = filterGlobalResults(results, seen, hideSeen);
  let judged = 0;
  for (const movie of candidates) {
    if (shown.length + pending.length >= limit) break;
    judged++;
    const detail = details.get(movie.tmdbId);
    if (detail === undefined) pending.push(movie);
    // Nothing past a film still being looked up is shown, so the order never shifts.
    else if (pending.length > 0) continue;
    else if (detail === "failed") shown.push({ movie, uncertain: true });
    else if (detail.availabilityStatus === "unknown")
      shown.push({ movie, detail, uncertain: true });
    else if (availabilityOn(detail, providers) === "available") {
      shown.push({ movie, detail, uncertain: false });
    }
  }
  return { shown, pending, rest: judged < candidates.length };
}
