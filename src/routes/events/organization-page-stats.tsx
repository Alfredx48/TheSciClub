import { Eye } from 'lucide-react';
import { useOrganizationPageStats } from '@/lib/organization-page-stats';

// People, not members: beside the organization's member count, "members" would read as its own.
const visits = (count: number, people: number) =>
  `${count} ${count === 1 ? 'visit' : 'visits'} by ${people} ${people === 1 ? 'person' : 'people'}`;

/** "Dec 10, 2026". */
function day(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * Whether counting began within the last 30 days: then "Last 30 days" would
 * claim more than was counted, and the all-time line would say the same.
 */
export function countedUnder30Days(since: string | null, now = new Date()): boolean {
  if (!since) return true;
  const began = new Date(`${since}T12:00:00`).getTime();
  return now.getTime() - began < 30 * 86_400_000;
}

/**
 * How often the page was visited, and who joined and left, for the club's
 * administrators and the organization's org admins (the owner, 2026-12-10).
 * Nothing while loading or when the counts cannot be read.
 */
export function OrganizationPageStatsCard({
  organizationId,
  allowed,
}: {
  organizationId: string;
  allowed: boolean;
}) {
  const stats = useOrganizationPageStats(organizationId, allowed);
  if (!allowed || !stats) return null;
  return (
    <section
      aria-labelledby="org-stats-heading"
      className="mt-5 rounded-[14px] border border-line bg-paper p-3.5 text-[0.8125rem] text-ink2 leading-[1.5]"
    >
      <h2 id="org-stats-heading" className="flex items-center gap-1.5 font-bold text-ink">
        <Eye className="h-[15px] w-[15px]" aria-hidden="true" />
        Page visits
      </h2>
      <p className="mt-1">Last 7 days: {visits(stats.visits7, stats.visitors7)}</p>
      {countedUnder30Days(stats.countingSince) ? (
        <p>
          {stats.countingSince ? `Since ${day(stats.countingSince)}` : 'Last 30 days'}:{' '}
          {visits(stats.visitsAll, stats.visitorsAll)}
        </p>
      ) : (
        <p>Last 30 days: {visits(stats.visits30, stats.visitors30)}</p>
      )}
      {stats.countingSince && !countedUnder30Days(stats.countingSince) ? (
        <p>
          Since {day(stats.countingSince)}: {visits(stats.visitsAll, stats.visitorsAll)}
        </p>
      ) : null}
      <p className="mt-2">
        In the last 30 days, {stats.joined30} {stats.joined30 === 1 ? 'member' : 'members'} joined
        and {stats.left30} left.
      </p>
      <p className="mt-2 text-[0.75rem] text-grey">
        Only its org admins and the club's administrators see this. Visits by its org admins are not
        counted.
      </p>
    </section>
  );
}
