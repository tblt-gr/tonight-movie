/** TMDB movie genres with their French names, as `MovieDetails.genres` spells them. */
export const GENRES = [
  { id: 28, name: "Action" },
  { id: 12, name: "Aventure" },
  { id: 16, name: "Animation" },
  { id: 35, name: "Comédie" },
  { id: 80, name: "Crime" },
  { id: 99, name: "Documentaire" },
  { id: 18, name: "Drame" },
  { id: 10751, name: "Familial" },
  { id: 14, name: "Fantastique" },
  { id: 36, name: "Histoire" },
  { id: 27, name: "Horreur" },
  { id: 10402, name: "Musique" },
  { id: 9648, name: "Mystère" },
  { id: 10749, name: "Romance" },
  { id: 878, name: "Science-Fiction" },
  { id: 10770, name: "Téléfilm" },
  { id: 53, name: "Thriller" },
  { id: 10752, name: "Guerre" },
  { id: 37, name: "Western" },
] as const;

export const MAX_GENRES = GENRES.length;

/** Ids of the known genres among `names`; unknown names are ignored. */
export function genreIds(names: readonly string[]): number[] {
  return GENRES.filter((genre) => names.includes(genre.name)).map((genre) => genre.id);
}

export type GenreState = "neutral" | "included" | "excluded";

export function genreState(
  name: string,
  genres: readonly string[],
  excluded: readonly string[],
): GenreState {
  if (excluded.includes(name)) return "excluded";
  return genres.includes(name) ? "included" : "neutral";
}

/** The lists after one click on `name`: neutral, then included, then excluded, then neutral. */
export function cycleGenre(
  name: string,
  genres: readonly string[],
  excluded: readonly string[],
): { genres: string[]; excludedGenres: string[] } {
  const state = genreState(name, genres, excluded);
  const otherGenres = genres.filter((genre) => genre !== name);
  const otherExcluded = excluded.filter((genre) => genre !== name);
  return {
    genres: state === "neutral" ? [...otherGenres, name] : otherGenres,
    excludedGenres: state === "included" ? [...otherExcluded, name] : otherExcluded,
  };
}
