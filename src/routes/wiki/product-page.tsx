import { ExternalLink, History, Pencil } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAccount } from '@/lib/account';
import {
  type EquipmentRow,
  type EquipmentTextField,
  FIELD_LABELS,
  groupSlug,
  kindsOf,
  makerPath,
  missingFields,
  siteName,
  sourceLinks,
  useEquipment,
  useEquipmentIndex,
  useEquipmentMakers,
  useEquipmentRole,
  useMySuggestions,
  withdrawSuggestion,
} from '@/lib/equipment';
import { usePhotoUrl } from '@/lib/photos';
import { cn } from '@/lib/utils';
import { EventDescription } from '@/routes/events/rich-text';
import { WikiBreadcrumbs } from '@/routes/wiki/breadcrumbs';

/**
 * One product of the equipment wiki, from the research sheet's row of the
 * same id: what it is, its facts, its price as its source gives it, who it
 * suits, what is not known yet, and where all of it came from.
 *
 * Every section is drawn only when it has something in it, and what is
 * missing is said once, in its own box, rather than as a column of dashes.
 */
export default function EquipmentProductPage() {
  const { id } = useParams<{ id: string }>();
  const { value, loading, error } = useEquipment(id);
  // The group's kinds, for the breadcrumb's menu: the same read as the lists.
  const index = useEquipmentIndex();
  const role = useEquipmentRole();
  const canEdit = role === 'editor';
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const picture = usePhotoUrl(value?.row.photo_path);
  // The maker's page, by its name (20261217160000).
  const makers = useEquipmentMakers();
  const maker = makers.value?.find((m) => m.name === value?.row.manufacturer) ?? null;

  if (loading && !value) {
    return (
      <p role="status" className="px-6 py-10 text-center text-[0.875rem] text-grey">
        Loading…
      </p>
    );
  }
  if (error || !value) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[0.875rem] text-ink2">{error ?? 'No such product.'}</p>
        <Link
          to="/chat?segment=wiki"
          className="mt-4 inline-block font-bold font-head text-[0.9375rem] text-emphasis"
        >
          Back to the wiki
        </Link>
      </div>
    );
  }

  const { row, category } = value;
  const missing = missingFields(row);
  const sources = sourceLinks(row.source_urls).filter((url) => url !== row.product_url);
  const facts = factRows(row);
  const specs = specRows(row);

  return (
    <div className="flex-1 overflow-y-auto">
      <article className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-8 md:px-6">
        <WikiBreadcrumbs
          trail={
            category
              ? [
                  {
                    label: category.groupName,
                    to: `/chat/wiki/g/${groupSlug(category.groupName)}`,
                    menu: kindsOf(index.value?.categories ?? [], category.groupName),
                  },
                  { label: category.name, to: `/chat/wiki/c/${category.id}` },
                ]
              : []
          }
        />
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="mt-0.5 font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
              {row.model}
            </h1>
            <p className="mt-0.5 text-[0.875rem] text-ink2">
              {/* No EQ number: it means nothing to a member (the owner,
                  2026-12-03). It stays in the address and on the Edit screen. */}
              by{' '}
              {maker ? (
                <Link
                  to={makerPath(maker.slug)}
                  className="font-semibold text-emphasis hover:underline"
                >
                  {row.manufacturer}
                </Link>
              ) : (
                <b className="font-semibold text-ink">{row.manufacturer}</b>
              )}
            </p>
          </div>

          {/* Edit for every member, as on any wiki (the owner, 2026-12-03): an
              editor's saves, anybody else's is a suggestion an editor reads
              first. History is the editors'. Off to the right of the title,
              out of the way of reading (the owner, 2026-12-03). */}
          {role !== null ? (
            <div className="flex shrink-0 items-center gap-1.5 pt-1">
              <Link
                to={`/chat/wiki/${row.id}/edit`}
                className="flex min-h-[40px] items-center gap-1.5 rounded-full border border-line bg-paper px-3.5 font-bold font-head text-[0.8125rem] text-ink2 transition-colors hover:bg-tint"
              >
                <Pencil aria-hidden="true" className="h-4 w-4" />
                Edit
              </Link>
              {canEdit ? (
                <Link
                  to={`/chat/wiki/${row.id}/history`}
                  aria-label="History"
                  title="History"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-paper text-ink2 transition-colors hover:bg-tint"
                >
                  <History aria-hidden="true" className="h-4 w-4" />
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>

        {row.hidden_at ? (
          <p className="mt-3 rounded-[12px] bg-tint px-3.5 py-2.5 text-[0.8125rem] text-ink2">
            Hidden: only administrators, org admins and mentors see this page.
          </p>
        ) : null}

        <MySuggestions equipmentId={row.id} memberId={memberId} />

        <div className="mt-4 overflow-hidden rounded-[14px] border border-line bg-paper">
          {picture ? (
            <img
              src={picture}
              alt={row.photo_alt || `${row.manufacturer} ${row.model}`}
              className="max-h-[320px] w-full border-line border-b bg-white object-contain"
            />
          ) : null}
          <dl className="divide-y divide-line">
            {facts.map(([label, text]) => (
              <div key={label} className="grid grid-cols-[38%_1fr] gap-3 px-3.5 py-2.5">
                <dt className="font-semibold text-[0.8125rem] text-grey">{label}</dt>
                <dd className="text-[0.875rem] text-ink [overflow-wrap:anywhere]">{text}</dd>
              </div>
            ))}
          </dl>
        </div>

        {row.summary.trim() ? (
          <EventDescription
            html=""
            text={row.summary}
            className="mt-4 text-[0.9375rem] text-ink leading-[1.55] [&_a]:font-semibold [&_a]:text-emphasis [&_a]:underline [&_li]:ml-5 [&_li]:mt-1 [&_ol]:mt-2 [&_ol]:list-decimal [&_p:first-child]:mt-0 [&_p]:mt-2.5 [&_strong]:font-bold [&_ul]:mt-2 [&_ul]:list-disc"
          />
        ) : null}

        {row.suits.trim() ? (
          <Section title="Who it suits">
            <p>{row.suits}</p>
          </Section>
        ) : null}

        {row.price.trim() || row.price_source.trim() ? (
          <Section title="Price">
            {row.price.trim() ? <p className="font-semibold text-ink">{row.price}</p> : null}
            <p className="mt-1 text-[0.8125rem] text-grey">
              {[
                row.currency && !row.price.includes(row.currency) ? row.currency : null,
                row.price_source ? `Source: ${row.price_source}` : null,
                row.prices_checked_on ? `checked ${checkedOn(row.prices_checked_on)}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </Section>
        ) : null}

        {specs.length > 0 ? (
          <Section title="Specifications">
            <dl className="divide-y divide-line rounded-[12px] border border-line">
              {specs.map(([label, text]) => (
                <div key={label} className="grid grid-cols-[38%_1fr] gap-3 px-3.5 py-2.5">
                  <dt className="font-semibold text-[0.8125rem] text-grey">{label}</dt>
                  <dd className="text-[0.875rem] text-ink [overflow-wrap:anywhere]">{text}</dd>
                </div>
              ))}
            </dl>
          </Section>
        ) : null}

        {row.notes.trim() ? (
          <Section title="Notes">
            <p className="whitespace-pre-line">{row.notes}</p>
          </Section>
        ) : null}

        {missing.length > 0 ? (
          <section
            aria-labelledby="missing-heading"
            className="mt-5 rounded-[12px] border border-[#E9D79A] bg-[#FFF7DF] px-3.5 py-3 text-[#4A3B0B]"
          >
            <h2 id="missing-heading" className="font-bold font-head text-[0.875rem]">
              Not known yet
            </h2>
            <p className="mt-1 text-[0.8125rem]">{missing.join(' · ')}</p>
            {role !== null ? (
              <Link
                to={`/chat/wiki/${row.id}/edit`}
                className="mt-1.5 inline-block font-semibold text-[0.8125rem] underline"
              >
                Add what you know
              </Link>
            ) : null}
          </section>
        ) : null}

        {row.product_url || sources.length > 0 ? (
          <Section title="Links">
            <ul className="space-y-1.5">
              {row.product_url ? (
                <li>
                  <OutLink href={row.product_url}>
                    Product page ({siteName(row.product_url)})
                  </OutLink>
                </li>
              ) : null}
              {sources.map((url) => (
                <li key={url}>
                  <OutLink href={url}>Source: {siteName(url)}</OutLink>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        <p className="mt-6 border-line border-t pt-3 text-[0.75rem] text-grey leading-snug">
          From the makers' and sellers' own pages. Prices and details change: check with the maker
          or a dealer before you buy.
        </p>
      </article>
    </div>
  );
}

/**
 * What became of the viewer's own suggestions for this product: waiting (and
 * a way to take it back), added, or not added with the editor's words. Only
 * the viewer sees theirs; the editors' list is /chat/wiki/suggestions.
 */
function MySuggestions({
  equipmentId,
  memberId,
}: {
  equipmentId: string;
  memberId: string | null;
}) {
  const mine = useMySuggestions(equipmentId, memberId);
  const [busy, setBusy] = useState(false);
  const shown = (mine.value ?? []).filter(
    // A decided one says so for a fortnight, then makes way.
    (s) =>
      s.status === 'waiting' || Date.now() - Date.parse(s.decidedAt ?? s.createdAt) < 14 * 864e5,
  );
  if (shown.length === 0) return null;
  return (
    <div className="mt-3 space-y-2">
      {shown.map((s) => {
        const fields = Object.keys(s.fields)
          .map((f) => (FIELD_LABELS[f] ?? f).toLowerCase())
          .join(', ');
        return (
          <div
            key={s.id}
            role="status"
            className={cn(
              'rounded-[12px] px-3.5 py-2.5 text-[0.8125rem]',
              s.status === 'approved'
                ? 'bg-[#E7F4EC] text-[#1D4D2E]'
                : s.status === 'declined'
                  ? 'bg-tint text-ink2'
                  : 'bg-[#FFF7DF] text-[#4A3B0B]',
            )}
          >
            {s.status === 'waiting' ? (
              <>
                Your suggestion ({fields}) is waiting for an administrator, org admin or mentor.{' '}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void withdrawSuggestion(s.id).then(() => {
                      setBusy(false);
                      mine.reload();
                    });
                  }}
                  className="font-semibold underline disabled:opacity-60"
                >
                  Take it back
                </button>
              </>
            ) : s.status === 'approved' ? (
              <>Thank you: your suggestion ({fields}) is on the page.</>
            ) : (
              <>
                Your suggestion ({fields}) was not added
                {s.decisionNote ? `: "${s.decisionNote}"` : '.'}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h2 className="mb-1.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
        {title}
      </h2>
      <div className="text-[0.9375rem] text-ink leading-[1.5]">{children}</div>
    </section>
  );
}

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-semibold text-[0.875rem] text-emphasis underline [overflow-wrap:anywhere]"
    >
      {children}
      <ExternalLink aria-hidden="true" className="h-3.5 w-3.5 flex-none" />
    </a>
  );
}

/** The facts box: what it is, at a glance. */
function factRows(row: EquipmentRow): [string, string][] {
  // "20.6" gets its unit; "20.6 (w/o battery)" is kept as written, with it.
  const unit = (text: string, u: string) =>
    !text.trim()
      ? ''
      : /^[\d.,\s–-]+$/.test(text.trim())
        ? `${text.trim()} ${u}`
        : `${text.trim()} (${u})`;
  const weight = [unit(row.weight_kg, 'kg'), unit(row.weight_lb, 'lb')].filter(Boolean).join(' / ');
  const out: [string, string][] = [
    ['Type', row.sub_type],
    ['Propulsion', row.propulsion],
    ['E-assist', row.e_assist],
    [
      'Price',
      row.price_usd !== null ? `$${Math.round(row.price_usd).toLocaleString('en-US')}` : '',
    ],
    ['Weight', weight],
    ['Max rider weight', row.max_rider_weight],
    ['Made in', row.country],
  ];
  return out.filter(([, text]) => text.trim() && !/^n\/a$/i.test(text.trim()));
}

const SPEC_FIELDS: EquipmentTextField[] = [
  'motor',
  'battery',
  'top_speed',
  'range_text',
  'wheel_size',
  'gearing',
  'brakes',
  'frame',
  'length_text',
  'width_text',
  'height_text',
  'seat_height',
  'transport',
];

/** Everything else measured or named, in the order a buyer reads it. */
function specRows(row: EquipmentRow): [string, string][] {
  return SPEC_FIELDS.flatMap((field) => {
    const text = row[field].trim();
    return text ? [[FIELD_LABELS[field] ?? field, text] as [string, string]] : [];
  });
}

/** "November 2026": a check is a month's news, not a day's. */
function checkedOn(date: string): string {
  const [year, month] = date.split('-').map(Number);
  if (!year || !month) return date;
  return new Date(Date.UTC(year, month - 1, 15)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
