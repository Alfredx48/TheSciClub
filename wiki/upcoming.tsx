import { useState } from 'react';
import { clockWords, dayOf, monthOf, rangeWords, shortDay, weekdayWords } from './dates';
import { type CalendarEvent, calendarOf } from './events';
import type { Organization } from './organizations';
import { HEADING, LINK } from './shell';

const FEW = 4;

function EventRow({ title, days, more, end, time, place, link }: CalendarEvent) {
  const [next = '', ...later] = days;
  return (
    <li className="flex gap-4 py-4">
      <div
        aria-hidden="true"
        className="grid h-16 w-16 shrink-0 content-center rounded-xl bg-navy text-center text-white"
      >
        <span className="font-bold text-[0.9375rem] leading-tight">{monthOf(next)}</span>
        <span className="font-bold font-display text-[1.625rem] leading-none">{dayOf(next)}</span>
      </div>
      <div className="min-w-0">
        <h3 className="font-bold text-[1.125rem] leading-snug [overflow-wrap:anywhere]">
          {link ? (
            <a href={link} className={LINK}>
              {title}
            </a>
          ) : (
            title
          )}
        </h3>
        <p className="mt-0.5">
          {end
            ? rangeWords(next, end)
            : [weekdayWords(next), time && clockWords(time)].filter(Boolean).join(', ')}
        </p>
        {place && <p className="text-ink2 [overflow-wrap:anywhere]">{place}</p>}
        {later.length > 0 && !end && (
          <p className="text-ink2">
            Also {later.slice(0, 3).map(shortDay).join(', ')}
            {(more ?? later.length > 3) && '…'}
          </p>
        )}
      </div>
    </li>
  );
}

/** What is next on the organization's own calendar. */
export function Upcoming({ organization, day }: { organization: Organization; day: string }) {
  const [all, setAll] = useState(false);
  const calendar = calendarOf(organization, day);
  if (!calendar) return null;
  const { events, link } = calendar;
  const shown = all || events.length <= FEW + 1 ? events : events.slice(0, FEW);
  return (
    <section id="events">
      <h2 className={HEADING}>Upcoming events</h2>
      <div className="mt-4 rounded-2xl border border-line bg-paper px-5 sm:px-6">
        <ul className="divide-y divide-line">
          {shown.map((event) => (
            <EventRow
              key={`${event.title} ${event.days[0] ?? ''} ${event.time ?? ''}`}
              {...event}
            />
          ))}
        </ul>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-6">
        {shown.length < events.length && (
          <button
            type="button"
            onClick={() => {
              setAll(true);
            }}
            className={`${LINK} min-h-11`}
          >
            Show all {events.length} events
          </button>
        )}
        <a href={link} className={`${LINK} inline-flex min-h-11 items-center`}>
          Their full calendar
        </a>
      </div>
      <p className="text-ink2">From their own website. Check there before you go.</p>
    </section>
  );
}
