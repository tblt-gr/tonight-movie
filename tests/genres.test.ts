import { describe, expect, it } from "vitest";
import { cycleGenre, genreState } from "@/lib/genres";

describe("genre states", () => {
  it("cycles a genre from neutral to included to excluded and back", () => {
    const included = cycleGenre("Horreur", [], []);
    expect(included).toEqual({ genres: ["Horreur"], excludedGenres: [] });
    const excluded = cycleGenre("Horreur", included.genres, included.excludedGenres);
    expect(excluded).toEqual({ genres: [], excludedGenres: ["Horreur"] });
    expect(cycleGenre("Horreur", excluded.genres, excluded.excludedGenres)).toEqual({
      genres: [],
      excludedGenres: [],
    });
  });

  it("leaves the other genres where they are", () => {
    expect(cycleGenre("Drame", ["Comédie", "Drame"], ["Western"])).toEqual({
      genres: ["Comédie"],
      excludedGenres: ["Western", "Drame"],
    });
  });

  it("reads the state of a genre", () => {
    expect(genreState("Drame", ["Drame"], [])).toBe("included");
    expect(genreState("Drame", [], ["Drame"])).toBe("excluded");
    expect(genreState("Drame", ["Comédie"], ["Horreur"])).toBe("neutral");
  });
});
