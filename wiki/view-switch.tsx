import { List, MapPin } from 'lucide-react';
import { type RefObject, useEffect, useRef } from 'react';

const VIEWS = [
  { list: true, name: 'List', icon: List },
  { list: false, name: 'Map', icon: MapPin },
] as const;

interface Props {
  asList: boolean;
  onChange: (asList: boolean) => void;
  /** True right after it was pressed: the list and the map each have one, and the other one takes over. */
  pressed: RefObject<boolean>;
}

/** Map or list, as in the club's app: the one showing is its icon, the other its icon and its word. */
export function ViewSwitch({ asList, onChange, pressed }: Props) {
  const now = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    now.current?.focus({ preventScroll: true });
  }, [pressed]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: Safari lays out a fieldset in a wrapping row too narrow, as in the app's own.
    <div
      role="group"
      aria-label="Show as"
      className="flex rounded-full border border-line bg-paper p-0.5 shadow"
    >
      {VIEWS.map(({ list, name, icon: Icon }) => (
        <button
          key={name}
          ref={list === asList ? now : null}
          type="button"
          aria-pressed={list === asList}
          aria-label={name}
          onClick={() => {
            if (list === asList) return;
            pressed.current = true;
            onChange(list);
          }}
          className={`flex h-10 items-center gap-1.5 rounded-full font-bold ${list === asList ? 'w-11 justify-center bg-navy text-white' : 'px-3.5 text-emphasis hover:bg-tint'}`}
        >
          <Icon aria-hidden="true" className="h-5 w-5" />
          {list !== asList && name}
        </button>
      ))}
    </div>
  );
}
