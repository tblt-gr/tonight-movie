"use client";

import { Check, ChevronDown, X } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { useI18n } from "@/components/I18nProvider";
import { GENRES, cycleGenre, genreState } from "@/lib/genres";

type Lists = { genres: string[]; excludedGenres: string[] };

type Props = Lists & { onChange: (next: Lists) => void };

const GAP = 4;
const PREFERRED_HEIGHT = 360;

/**
 * Where the panel goes: under the button, or above it when there is more room there. The
 * panel is fixed to the viewport because the draw's filter panel scrolls and would clip it.
 */
function placeUnder(button: HTMLElement): CSSProperties {
  const rect = button.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - GAP * 2;
  const above = rect.top - GAP * 2;
  const under = below >= PREFERRED_HEIGHT || below >= above;
  return {
    left: rect.left,
    width: rect.width,
    maxHeight: Math.min(PREFERRED_HEIGHT, under ? below : above),
    ...(under ? { top: rect.bottom + GAP } : { bottom: window.innerHeight - rect.top + GAP }),
  };
}

/** One field for the genre filter: each genre cycles neutral, included, excluded. */
export function GenrePicker({ genres, excludedGenres, onChange }: Props) {
  const { t } = useI18n();
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const [announcement, setAnnouncement] = useState("");

  useLayoutEffect(() => {
    if (!open) return;
    const follow = () => buttonRef.current && setPlace(placeUnder(buttonRef.current));
    follow();
    // Capture catches the scroll of any container, such as the draw's filter panel.
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function close(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const summary =
    [
      genres.length > 0 ? t.filters.genresIncluded(genres.length) : null,
      excludedGenres.length > 0 ? t.filters.genresExcluded(excludedGenres.length) : null,
    ]
      .filter(Boolean)
      .join(" · ") || t.filters.genresAll;

  function focusRow(index: number) {
    const count = GENRES.length;
    rowRefs.current[(index + count) % count]?.focus();
  }

  function onRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    setOpen(true);
    const index = event.key === "ArrowDown" ? 0 : GENRES.length - 1;
    // The rows render with the panel: wait for them before moving focus.
    requestAnimationFrame(() => focusRow(index));
  }

  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = rowRefs.current.findIndex((row) => row === document.activeElement);
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: GENRES.length - 1,
    };
    if (event.key in moves) {
      event.preventDefault();
      focusRow(moves[event.key]);
    }
  }

  return (
    <div
      className="genre-picker"
      ref={rootRef}
      onKeyDown={onRootKeyDown}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <span id={`${ids}-label`} className="genre-picker-label">
        {t.filters.genres}
      </span>
      <button
        ref={buttonRef}
        type="button"
        className="genre-picker-button"
        aria-labelledby={`${ids}-label ${ids}-summary`}
        aria-expanded={open}
        aria-controls={`${ids}-panel`}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onButtonKeyDown}
      >
        <span id={`${ids}-summary`}>{summary}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      <div
        id={`${ids}-panel`}
        className="genre-picker-panel"
        hidden={!open}
        // Takes the focus of a click on its own text or border, so that click does not close it.
        tabIndex={-1}
        style={place}
        onKeyDown={onPanelKeyDown}
      >
        <ul
          className="genre-picker-list"
          aria-labelledby={`${ids}-label`}
          aria-describedby={`${ids}-help`}
        >
          {GENRES.map((genre, index) => {
            const state = genreState(genre.name, genres, excludedGenres);
            const name = t.genres[genre.name] ?? genre.name;
            return (
              <li key={genre.id}>
                <button
                  ref={(row) => {
                    rowRefs.current[index] = row;
                  }}
                  type="button"
                  className="genre-picker-row"
                  data-state={state}
                  aria-label={`${name}, ${t.filters.genreState[state]}`}
                  onClick={() => {
                    const next = cycleGenre(genre.name, genres, excludedGenres);
                    const nextState = genreState(genre.name, next.genres, next.excludedGenres);
                    setAnnouncement(`${name}, ${t.filters.genreState[nextState]}`);
                    onChange(next);
                  }}
                >
                  <span className="genre-picker-mark" aria-hidden="true">
                    {state === "included" && <Check />}
                    {state === "excluded" && <X />}
                  </span>
                  <span className="genre-picker-name">{name}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <p id={`${ids}-help`} className="genre-picker-help">
          {t.filters.genresHelp}
        </p>
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
