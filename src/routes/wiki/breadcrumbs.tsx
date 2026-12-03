import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';

export interface Crumb {
  label: string;
  to: string;
  /** What sits under this step, offered as a menu: a group's kinds. */
  menu?: readonly { label: string; to: string }[];
}

/**
 * Where a wiki page sits, each step above it a link: Wiki › Handcycles ›
 * Attachable handcycles (the owner, 2026-12-01: "from hand Cycles up to the
 * wiki"). The page itself is its heading, so it is not repeated here.
 *
 * A step with a menu opens it on hover (the owner, 2026-12-03: "a hovered
 * drop-down menu when you hover the hand Cycles bread crumb"), and from the
 * arrow beside it, which is how a phone or a keyboard opens it: a phone has
 * no hover, and its tap on the name still goes to the group.
 */
export function WikiBreadcrumbs({ trail }: { trail: readonly Crumb[] }) {
  const steps: Crumb[] = [{ label: 'Wiki', to: '/chat?segment=wiki' }, ...trail];
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-0.5 font-semibold text-[0.78125rem] uppercase tracking-[0.08em]">
        {steps.map((step, index) => (
          <Fragment key={step.to}>
            {index > 0 ? (
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 flex-none text-grey" />
            ) : null}
            <li className="relative">
              {step.menu && step.menu.length > 0 ? (
                <CrumbWithMenu step={step} menu={step.menu} />
              ) : (
                <Link to={step.to} className="text-emphasis hover:underline">
                  {step.label}
                </Link>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}

/** How long the pointer may be off the step and its menu before it closes. */
const CLOSE_DELAY_MS = 200;

function CrumbWithMenu({ step, menu }: { step: Crumb; menu: NonNullable<Crumb['menu']> }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const box = useRef<HTMLSpanElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { pathname } = useLocation();

  const cancelClose = () => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = null;
  };
  const closeSoon = () => {
    cancelClose();
    closing.current = setTimeout(() => {
      setOpen(false);
    }, CLOSE_DELAY_MS);
  };

  // A new page closes it; so do Escape and a press anywhere else.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the path is what changes.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  // A close still waiting when the step goes away is dropped with it.
  useEffect(
    () => () => {
      if (closing.current) clearTimeout(closing.current);
    },
    [],
  );

  return (
    <span
      ref={box}
      className="inline-flex items-center"
      // Hover only from a mouse: a touch "hover" would open it and then
      // follow the link underneath in the same tap.
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return;
        cancelClose();
        setOpen(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') closeSoon();
      }}
    >
      <Link to={step.to} className="text-emphasis hover:underline">
        {step.label}
      </Link>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`${step.label}: show its kinds`}
        data-target="small"
        onClick={() => {
          setOpen((was) => !was);
        }}
        className="-my-1 ml-0.5 grid h-6 w-6 place-items-center rounded-full text-emphasis hover:bg-tint"
      >
        <ChevronDown
          aria-hidden="true"
          className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <ul
          id={menuId}
          className="absolute top-full left-0 z-30 mt-1 min-w-[15rem] rounded-[12px] border border-line bg-paper py-1.5 normal-case tracking-normal shadow-[0_8px_24px_rgba(16,42,76,0.14)]"
        >
          {menu.map((item) => {
            const here = pathname === item.to;
            return (
              <li key={item.to}>
                <Link
                  to={item.to}
                  aria-current={here ? 'page' : undefined}
                  onClick={() => {
                    setOpen(false);
                  }}
                  className={cn(
                    'block px-3.5 py-2 font-semibold text-[0.875rem] hover:bg-tint',
                    here ? 'text-emphasis' : 'text-ink',
                  )}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </span>
  );
}
