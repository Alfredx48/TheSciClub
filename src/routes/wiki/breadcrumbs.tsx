import { ChevronRight } from 'lucide-react';
import { Fragment } from 'react';
import { Link } from 'react-router-dom';

/**
 * Where a wiki page sits, each step above it a link: Wiki › Handcycles ›
 * Attachable handcycles (the owner, 2026-12-01: "from hand Cycles up to the
 * wiki"). The page itself is its heading, so it is not repeated here.
 */
export function WikiBreadcrumbs({ trail }: { trail: readonly { label: string; to: string }[] }) {
  const steps = [{ label: 'Wiki', to: '/chat?segment=wiki' }, ...trail];
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-0.5 font-semibold text-[0.78125rem] uppercase tracking-[0.08em]">
        {steps.map((step, index) => (
          <Fragment key={step.to}>
            {index > 0 ? (
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 flex-none text-grey" />
            ) : null}
            <li>
              <Link to={step.to} className="text-emphasis hover:underline">
                {step.label}
              </Link>
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}
