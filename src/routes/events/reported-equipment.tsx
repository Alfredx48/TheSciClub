import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useReportedEquipment } from '@/lib/organization-extras';
import { EventGallery } from '@/routes/events/event-gallery';

/** Equipment on organizations' pages that somebody reported, for the Reports tab. */
export function ReportedEquipment() {
  const { reported, settle } = useReportedEquipment();
  const [failure, setFailure] = useState<string | null>(null);
  if (reported.length === 0) return null;

  function decide(id: string, remove: boolean) {
    setFailure(null);
    void settle(id, remove).then((done) => {
      if (!done.ok) setFailure(done.error);
    });
  }

  return (
    <section aria-label="Reported equipment" className="mb-5">
      <h2 className="mb-2.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
        Reported equipment ({reported.length})
      </h2>
      <ul className="flex flex-col gap-2.5">
        {reported.map((item) => {
          const [first, ...rest] = item.photos;
          return (
            <li
              key={item.equipment_id}
              className="rounded-[14px] border border-line bg-paper p-3.5"
            >
              <p className="font-bold text-[0.9375rem] text-ink">{item.name}</p>
              <p className="text-[0.78125rem] text-grey">
                <Link
                  to={`/events/organizations/${item.organization_id}`}
                  className="font-semibold text-emphasis underline underline-offset-2"
                >
                  {item.organization_name}
                </Link>
                {item.added_by_name ? ` · Added by ${item.added_by_name}` : ''} · {item.reports}{' '}
                {item.reports === 1 ? 'report' : 'reports'}
              </p>
              {item.about ? (
                <p className="mt-1 whitespace-pre-wrap text-[0.875rem] text-ink">{item.about}</p>
              ) : null}
              {first ? (
                <EventGallery path={first.path} alt={first.alt} more={rest} className="mt-2" />
              ) : null}
              {item.notes.map((note) => (
                <p key={note} className="mt-1.5 text-[0.8125rem] text-ink2">
                  Reported: {note}
                </p>
              ))}
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    decide(item.equipment_id, false);
                  }}
                  className="min-h-[44px] rounded-[11px] border-[1.6px] border-line font-bold text-[0.875rem] text-ink2"
                >
                  Leave it up
                </button>
                <button
                  type="button"
                  onClick={() => {
                    decide(item.equipment_id, true);
                  }}
                  className="min-h-[44px] rounded-[11px] bg-destructive font-bold text-[0.875rem] text-white"
                >
                  Remove it
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {failure ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
          {failure}
        </p>
      ) : null}
    </section>
  );
}
