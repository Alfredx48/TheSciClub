import type { ReactNode } from 'react';
import { LINK } from './shell';

function Steps({
  heading,
  steps,
  numbered,
  children,
}: {
  heading: string;
  steps: readonly string[];
  numbered?: boolean;
  children?: ReactNode;
}) {
  const List = numbered ? 'ol' : 'ul';
  return (
    <div className="rounded-2xl border border-line bg-paper p-5 sm:p-6">
      <h2 className="font-bold font-display text-[1.375rem]">{heading}</h2>
      {steps.length > 0 && (
        <List className={`mt-3 grid gap-2 pl-5 ${numbered ? 'list-decimal' : 'list-disc'}`}>
          {steps.map((step) => (
            <li key={step} className="pl-1">
              {step}
            </li>
          ))}
        </List>
      )}
      {children}
    </div>
  );
}

/** How to begin, and how to stay safe. What is medical is left to a medical source. */
export function FirstSteps({
  start,
  safety,
}: {
  start: readonly string[];
  safety: readonly string[];
}) {
  return (
    <section id="start" className="mt-14 grid gap-3 sm:mt-16 md:grid-cols-2">
      <Steps heading="Getting started" steps={start} numbered={start.length > 1} />
      <Steps heading="Stay safe" steps={safety}>
        <p className={safety.length > 0 ? 'mt-4 border-line border-t pt-4' : ''}>
          Read about{' '}
          <a href="https://msktc.org/sci/factsheets/skincare" className={LINK}>
            your skin
          </a>{' '}
          and{' '}
          <a href="https://msktc.org/sci/factsheets/autonomic-dysreflexia" className={LINK}>
            autonomic dysreflexia
          </a>
          , and ask your doctor what to watch for.
        </p>
      </Steps>
    </section>
  );
}
