import { Search, X } from 'lucide-react';
import { useRef } from 'react';

interface Props {
  id?: string;
  /** What it is called where nothing beside it says so. */
  label?: string;
  words: string;
  placeholder: string;
  onWords: (words: string) => void;
  /** Its look: on the page, or over the map. */
  className: string;
}

/** A search box with its own X: a phone's browser has none. */
export function SearchField({ id, label, words, placeholder, onWords, className }: Props) {
  const box = useRef<HTMLInputElement>(null);
  return (
    <span className="relative block">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-ink2"
      />
      <input
        ref={box}
        id={id}
        type="search"
        enterKeyHint="search"
        aria-label={label}
        value={words}
        onChange={(event) => {
          onWords(event.target.value);
        }}
        onKeyDown={(event) => {
          // It has been searching all along: the key only puts a phone's keyboard away.
          if (event.key === 'Enter') box.current?.blur();
          // Empties the box first, before Escape closes the full screen map under it.
          if (event.key === 'Escape' && words) {
            event.stopPropagation();
            onWords('');
          }
        }}
        placeholder={placeholder}
        className={`${className} h-12 w-full border bg-paper pr-12 pl-11 text-[1.0625rem] text-ink placeholder:text-ink2 [&::-webkit-search-cancel-button]:hidden`}
      />
      {words && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onWords('');
          }}
          className="absolute top-0.5 right-0.5 grid h-11 w-11 place-items-center rounded-full text-ink hover:bg-tint"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      )}
    </span>
  );
}
