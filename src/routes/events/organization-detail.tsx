import { ChevronRight, MessagesSquare, Pencil } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { OwnBack } from '@/components/back-line';
import { MemberAvatar } from '@/components/member-avatar';
import { useAccount } from '@/lib/account';
import { useEvents } from '@/lib/events';
import { useOrganizationGrants } from '@/lib/grants';
import { useWithDescriptions } from '@/lib/organization-descriptions';
import { useOrganizationFollows } from '@/lib/organization-follows';
import { organizationHandles } from '@/lib/organization-handles';
import {
  fetchOrganizationMembers,
  JOINED_VIA_LABEL,
  type OrganizationMember,
  useMyDenial,
  useOrganizationChat,
  useOrganizationMemberCount,
} from '@/lib/organization-members';
import { useOrganizationPage } from '@/lib/organization-page';
import { useRecordOrganizationView } from '@/lib/organization-page-stats';
import { useMyOrganizations } from '@/lib/organization-representatives';
import { useOrganizations } from '@/lib/organizations';
import { averageRating, type StarChoice, useReviews } from '@/lib/reviews';
import { backLabel, backToEvents } from '@/routes/events/back';
import { isPastEvent } from '@/routes/events/filters';
import { FollowButton } from '@/routes/events/follow-button';
import { dateTileParts } from '@/routes/events/format';
import {
  KnowMore,
  LeadPhoto,
  OrganizationContact,
  OrganizationEquipment,
  OrganizationGallery,
  OrganizationGoodToKnow,
  OrganizationVideos,
  OrganizationWhere,
  ReachThem,
} from '@/routes/events/organization-about';
import { OrganizationAddMembers } from '@/routes/events/organization-add-members';
import { OrganizationBadge } from '@/routes/events/organization-badge';
import { OrganizationGrants } from '@/routes/events/organization-grants';
import { ORGANIZATION_HEADING } from '@/routes/events/organization-heading';
import { OrganizationJoinSetting } from '@/routes/events/organization-join-setting';
import { OrganizationMemberRemove } from '@/routes/events/organization-member-remove';
import { OrganizationPageStatsCard } from '@/routes/events/organization-page-stats';
import { organizationTown, placesOf } from '@/routes/events/organization-places';
import { OrganizationReviewSetting } from '@/routes/events/organization-review-setting';
import { OrganizationReviews } from '@/routes/events/organization-reviews';
import { OrganizationRsvpSetting } from '@/routes/events/organization-rsvp-setting';
import { OrganizationSports, SportBox } from '@/routes/events/organization-sports';
import { OrganizationSummarySetting } from '@/routes/events/organization-summary-setting';
import { PlaceContact } from '@/routes/events/place-contact';
import { EventDescription } from '@/routes/events/rich-text';
import { ShareOrganizationButton } from '@/routes/events/share-event';
import { ReviewsList } from '@/routes/reviews/reviews-section';
import { Stars } from '@/routes/reviews/stars';
import type { ClubEvent, Organization } from '@/types/domain';

const UPCOMING_SHOWN = 5;
/** Past events: the latest 3 (the owner, 2026-11-17), then 10 more, then all. */
const PAST_FIRST = 3;
const PAST_MORE = 10;

/**
 * One organization, from `orgPage()` in the mock: who they are, the members who
 * name them, and what they have coming up.
 *
 * Public in the schema but reached from inside the shell here, so the member
 * list is a normal read of `browse_members`. If this page is ever also served
 * to somebody with no account, that section is the part that has to go — the
 * events and the description are already public, the people are not.
 */
export default function OrganizationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const back = backToEvents(location);
  const { byId, loading, organizations } = useOrganizations();
  const listed = id ? byId.get(id) : undefined;
  const alone = useMemo(() => (listed ? [listed] : []), [listed]);
  const [described] = useWithDescriptions(alone);
  const page = useOrganizationPage(listed);
  const handles = useMemo(() => organizationHandles(organizations), [organizations]);
  const follows = useOrganizationFollows();
  const { events } = useEvents({ organizationId: id ?? '00000000-0000-0000-0000-000000000000' });
  const { grants } = useOrganizationGrants(id);
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const [additions, setAdditions] = useState(0);
  const [allUpcoming, setAllUpcoming] = useState(false);
  const [pastShown, setPastShown] = useState(PAST_FIRST);
  // Read here, as the rating shows under the name too (the owner, 2026-11-16).
  const reviews = useReviews({ kind: 'organization', id: id ?? '' });
  const [stars, setStars] = useState<StarChoice>(null);
  const [reviewsRead, setReviewsRead] = useState(0);
  const count = useOrganizationMemberCount(id, additions);
  const denial = useMyDenial(id, memberId);
  const chat = useOrganizationChat(id, memberId);
  const mine = useMyOrganizations(memberId);
  const seesMembers =
    account.status === 'member' && (account.isAdmin || (id !== undefined && mine.ids.has(id)));
  const [roster, setRoster] = useState<OrganizationMember[] | null>(null);
  // A visit, once per visit; an org admin's own are left out by the database.
  useRecordOrganizationView(listed ? listed.id : null, memberId !== null);

  const readRoster = useCallback(() => {
    if (!id) return;
    void fetchOrganizationMembers(id).then((result) => {
      if (result.ok) setRoster(result.value);
    });
  }, [id]);
  const isMember = id !== undefined && follows.following.has(id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: joining or leaving changes the list.
  useEffect(readRoster, [readRoster, isMember]);

  const membersChanged = useCallback(() => {
    readRoster();
    setAdditions((n) => n + 1);
  }, [readRoster]);
  const everythingChanged = useCallback(() => {
    membersChanged();
    setReviewsRead((n) => n + 1);
  }, [membersChanged]);

  const organization = id ? (byId.get(id) ?? null) : null;

  if (loading) {
    return (
      <p role="status" className="px-6 py-10 text-center text-[0.875rem] text-grey">
        Loading…
      </p>
    );
  }
  if (!organization) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="text-[0.875rem] text-ink2">No such organization.</p>
        <button
          type="button"
          onClick={() => {
            void navigate(back);
          }}
          className="mt-4 font-bold font-head text-[0.9375rem] text-emphasis"
        >
          Back to Events
        </button>
      </div>
    );
  }

  // The next few, so the rest of the page is not a long scroll away (the owner,
  // 2026-11-01).
  const upcoming = events
    .filter(
      (event) =>
        (event.organizationId === organization.id || event.cohostIds.includes(organization.id)) &&
        !isPastEvent(event),
    )
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const hiddenUpcoming = allUpcoming ? 0 : Math.max(0, upcoming.length - UPCOMING_SHOWN);
  const past = events
    .filter(
      (event) =>
        (event.organizationId === organization.id || event.cohostIds.includes(organization.id)) &&
        isPastEvent(event),
    )
    .sort((a, b) => b.startTime.localeCompare(a.startTime));
  const hiddenPast = Math.max(0, past.length - pastShown);
  const rated = averageRating(reviews.reviews);
  const goTo = (part: string) => {
    const section = document.getElementById(part);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    section?.focus({ preventScroll: true });
  };
  const jumps: { to: string; label: ReactNode }[] = [
    ...(upcoming.length > 0
      ? [{ to: 'org-upcoming-heading', label: `${upcoming.length} upcoming` }]
      : []),
    ...(past.length > 0
      ? [
          {
            to: 'org-past-heading',
            label: `${past.length} past ${past.length === 1 ? 'event' : 'events'}`,
          },
        ]
      : []),
    ...(memberId && (rated.count > 0 || reviews.options?.canReview)
      ? [
          {
            to: 'org-reviews',
            label:
              rated.count > 0 ? (
                <>
                  <Stars value={rated.average} />
                  <span>
                    <b>{rated.average}</b> · {rated.count}{' '}
                    {rated.count === 1 ? 'review' : 'reviews'}
                  </span>
                </>
              ) : (
                'Reviews'
              ),
          },
        ]
      : []),
    ...(roster && roster.length > 0
      ? [
          {
            to: 'org-members-heading',
            label: `${count ?? roster.length} ${(count ?? roster.length) === 1 ? 'member' : 'members'}`,
          },
        ]
      : []),
  ];
  const openEvent = (eventId: string) => {
    void navigate(`/events/${eventId}`);
  };

  const words = page?.about ?? described?.description;
  // After what they do there, as on the wiki; first where there is no more than this.
  const about = words ? (
    <section aria-labelledby="org-about-heading">
      <h2 id="org-about-heading" className={ORGANIZATION_HEADING}>
        About
      </h2>
      {/* The small Markdown events use: paragraphs, bold, lists, links. */}
      <EventDescription
        html=""
        text={words}
        className="text-[1.0625rem] text-ink leading-[1.5] [&_a]:font-semibold [&_a]:text-emphasis [&_a]:underline [&_a]:[overflow-wrap:anywhere] [&_li]:mt-1 [&_li]:ml-5 [&_ol]:mt-2 [&_ol]:list-decimal [&_p:first-child]:mt-0 [&_p]:mt-3 [&_strong]:font-bold [&_ul]:mt-2 [&_ul]:list-disc"
      />
    </section>
  ) : null;

  return (
    <div className="flex-1 overflow-y-auto">
      {follows.error && (
        <p className="px-4 py-2 text-sm text-danger-ink" role="alert">
          {follows.error}
        </p>
      )}
      <div className="bg-plate px-4 pt-2 pb-5 text-white">
        <div className="mx-auto w-full max-w-[var(--events-measure)]">
          {/* Share across from Back, as on an event (the owner, 2026-11-03). */}
          <div className="flex items-center justify-between gap-2">
            <OwnBack to={back} label={backLabel(location)} spacer>
              <button
                type="button"
                onClick={() => {
                  void navigate(back);
                }}
                className="block pb-3 text-[#B9CADF] text-[0.875rem]"
              >
                ← {backLabel(location)}
              </button>
            </OwnBack>
            {/* Edit beside Share, for those who may change it (the owner,
                2026-12-10: "add one for org and club admins"). */}
            <div className="flex flex-none items-center">
              {seesMembers ? (
                <Link
                  // Whoever runs the organization: nothing on their page is captured.
                  data-trial-sensitive=""
                  to={`/events/organizations/${organization.id}/edit`}
                  aria-label={`Edit ${organization.name}`}
                  className="-mt-2.5 inline-flex min-h-11 flex-none items-center gap-1.5 rounded-full px-3 text-[#B9CADF] text-[0.8125rem] hover:bg-white/10"
                >
                  <Pencil aria-hidden="true" className="h-[14px] w-[14px]" />
                  Edit
                </Link>
              ) : null}
              <ShareOrganizationButton id={organization.id} name={organization.name} />
            </div>
          </div>

          <div className="flex items-center gap-[13px]">
            <OrganizationBadge organization={organization} size="lg" />
            <span className="min-w-0">
              <h1 className="font-bold font-display text-[1.75rem] leading-[1.1] [overflow-wrap:anywhere] sm:text-[2.25rem]">
                {organization.name}
              </h1>
              <span className="mt-1.5 block text-[0.9375rem] text-white/85 [overflow-wrap:anywhere]">
                {[
                  organizationTown(organization),
                  placesOf(organization).length > 1
                    ? `${placesOf(organization).length} locations`
                    : null,
                  handles.has(organization.id) ? `@${handles.get(organization.id) ?? ''}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
          </div>

          {/* What a member does here first: join it, talk with its members, and
              get to its events, reviews and people further down. */}
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            {denial === null && !follows.unavailable ? (
              <FollowButton
                onNavy
                following={follows.following.has(organization.id)}
                requested={follows.requested.has(organization.id)}
                onToggle={() => {
                  follows.toggle(organization.id);
                }}
                className="min-h-12 px-6 text-[1rem]"
              />
            ) : null}
            {chat ? (
              <Link
                to={`/chat/t/${chat}`}
                className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white/15 px-5 font-bold font-head text-[1rem] text-white hover:bg-white/25"
              >
                <MessagesSquare aria-hidden="true" className="h-[1.1em] w-[1.1em] flex-none" />
                Group chat
              </Link>
            ) : null}
          </div>
          {jumps.length > 0 ? (
            <ul className="mt-2 flex flex-wrap items-center gap-x-4">
              {jumps.map(({ to, label }) => (
                <li key={to}>
                  <button
                    type="button"
                    onClick={() => {
                      goTo(to);
                    }}
                    className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] text-white underline decoration-white/40 underline-offset-4 hover:decoration-white"
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {count !== null && !roster?.length ? (
            <p className="mt-1 text-[0.9375rem] text-white/85">
              <b className="text-white">{count}</b> {count === 1 ? 'member' : 'members'}
            </p>
          ) : null}

          {page?.lead ? <p className="mt-4 text-[1.125rem] leading-[1.45]">{page.lead}</p> : null}
          {page ? <SportBox page={page} /> : null}
          {page ? <ReachThem page={page} /> : null}

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {(page?.sports ? [] : organization.tags).map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-plate-chip px-2.5 py-[5px] font-semibold text-[#DDE7F3] text-[0.7375rem]"
              >
                {tag}
              </span>
            ))}
            {organization.canInvite ? (
              <span className="rounded-full bg-[#3A2F12] px-2.5 py-[5px] font-semibold text-gold-hi text-[0.7375rem]">
                Can issue invites
              </span>
            ) : null}
          </div>
          {page?.photos ? (
            <div className="-mx-4 mt-5 -mb-5 overflow-hidden sm:mx-0 sm:mb-0 sm:rounded-2xl">
              <LeadPhoto page={page} />
            </div>
          ) : null}
        </div>
      </div>

      <div className="mx-auto w-full max-w-[calc(var(--events-measure)+2rem)] px-4 pb-5">
        {denial !== null ? (
          <div
            data-trial-no-capture="true"
            role="status"
            className="mt-4 rounded-[14px] border border-line bg-paper p-3.5"
          >
            <p className="font-bold text-[0.9375rem] text-ink">
              {organization.name} declined your membership
            </p>
            <p className="mt-1 text-[0.875rem] text-ink2 leading-[1.5]">{denial}</p>
          </div>
        ) : null}

        {page ? null : about}
        {page ? <OrganizationGallery page={page} /> : null}
        {page ? <OrganizationVideos page={page} /> : null}
        {page ? <OrganizationSports page={page} /> : null}
        {page ? <OrganizationGoodToKnow page={page} /> : null}

        {upcoming.length > 0 ? (
          <section aria-labelledby="org-upcoming-heading">
            <h2 id="org-upcoming-heading" tabIndex={-1} className={ORGANIZATION_HEADING}>
              Upcoming events
            </h2>
            {upcoming.slice(0, upcoming.length - hiddenUpcoming).map((event) => (
              <EventRow key={event.id} event={event} onOpen={openEvent} />
            ))}
            {hiddenUpcoming > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setAllUpcoming(true);
                }}
                className="min-h-[44px] w-full rounded-[14px] bg-tint px-3.5 font-bold text-[0.875rem] text-emphasis hover:bg-line"
              >
                {hiddenUpcoming} more
              </button>
            ) : null}
          </section>
        ) : null}

        <OrganizationGrants
          grants={grants}
          organizationName={organization.name}
          following={follows.following.has(organization.id)}
        />

        <OrganizationWhere page={{ ...page, places: page?.places ?? ownPlaces(organization) }} />

        {(organization.places ?? []).some((place) => Boolean(place.note ?? place.url)) ? (
          <section aria-labelledby="org-locations-heading">
            <h2 id="org-locations-heading" className={ORGANIZATION_HEADING}>
              Who to contact at each location
            </h2>
            <div className="space-y-2">
              {(organization.places ?? [])
                .filter((place) => Boolean(place.note ?? place.url))
                .map((place) => (
                  <PlaceContact key={place.id} place={place} />
                ))}
            </div>
          </section>
        ) : null}

        {page ? <OrganizationEquipment page={page} /> : null}
        {page ? about : null}
        {page ? <OrganizationContact page={page} /> : null}
        {page ? <KnowMore page={page} /> : null}

        {past.length > 0 ? (
          <section aria-labelledby="org-past-heading">
            <h2 id="org-past-heading" tabIndex={-1} className={ORGANIZATION_HEADING}>
              Past events
            </h2>
            {past.slice(0, pastShown).map((event) => (
              <EventRow key={event.id} event={event} onOpen={openEvent} withYear />
            ))}
            {hiddenPast > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setPastShown(
                    pastShown === PAST_FIRST ? PAST_FIRST + PAST_MORE : Number.POSITIVE_INFINITY,
                  );
                }}
                className="min-h-[44px] w-full rounded-[14px] bg-tint px-3.5 font-bold text-[0.875rem] text-emphasis hover:bg-line"
              >
                {pastShown === PAST_FIRST && hiddenPast > PAST_MORE
                  ? `Show ${PAST_MORE} more`
                  : `Show all ${past.length} past events`}
              </button>
            ) : null}
          </section>
        ) : null}

        {/* Below the events (the owner, 2026-11-16). */}
        {memberId ? (
          <ReviewsList
            id="org-reviews"
            heading={ORGANIZATION_HEADING}
            target={{ kind: 'organization', id: organization.id }}
            pageName={organization.name}
            state={reviews}
            stars={stars}
            onStars={setStars}
          />
        ) : null}

        {seesMembers ? (
          <>
            <OrganizationPageStatsCard organizationId={organization.id} allowed={seesMembers} />
            <OrganizationSummarySetting
              organizationId={organization.id}
              summary={organization.summary ?? null}
            />
            <OrganizationJoinSetting
              organizationId={organization.id}
              needed={organization.joinsNeedApproval === true}
              onChanged={everythingChanged}
            />
            <OrganizationRsvpSetting
              organizationId={organization.id}
              collects={organization.collectsRsvps === true}
            />
            <OrganizationReviewSetting
              organizationId={organization.id}
              allowed={organization.anonymousReviews !== false}
            />
            <OrganizationReviews
              key={reviewsRead}
              organizationId={organization.id}
              onChanged={membersChanged}
            />
          </>
        ) : null}

        {roster && roster.length > 0 ? (
          <>
            <h2 id="org-members-heading" tabIndex={-1} className={ORGANIZATION_HEADING}>
              Members
            </h2>
            <ul
              data-trial-no-capture="true"
              className="rounded-[14px] border border-line bg-paper px-3.5"
            >
              {roster.map((member) => (
                <li key={member.id} className="border-line border-b last:border-b-0">
                  <Link
                    to={`/peers/${member.id}`}
                    className="flex items-center gap-2.5 pt-2.5 pb-1"
                  >
                    <MemberAvatar
                      id={member.id}
                      displayName={member.displayName}
                      photoPath={member.photoPath}
                      photoAlt={member.photoAlt}
                    />
                    <span className="min-w-0">
                      <span className="block font-bold text-[0.9375rem] text-ink">
                        {member.displayName}
                      </span>
                      {member.joinedVia ? (
                        <span className="block text-[0.78125rem] text-grey">
                          {JOINED_VIA_LABEL[member.joinedVia]}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                  {seesMembers && member.id !== memberId && member.joinedVia !== 'org_admin' ? (
                    <OrganizationMemberRemove
                      organizationId={organization.id}
                      member={member}
                      onRemoved={everythingChanged}
                    />
                  ) : (
                    <div className="h-1.5" />
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {seesMembers ? (
          <OrganizationAddMembers
            organizationId={organization.id}
            exclude={new Set(roster?.map((member) => member.id))}
            onAdded={everythingChanged}
          />
        ) : null}

        {organization.canInvite ? (
          <p className="mt-5 rounded-r-[11px] border-gold border-l-[3px] bg-gold-lt px-3.5 py-3 text-gold-ink text-[0.7875rem] leading-[1.5]">
            {organization.name} can invite people to the club by email.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The directory's own places, for an organization with none from the wiki. */
const ownPlaces = (organization: Organization) =>
  (organization.places ?? [])
    .filter(({ address, note, url }) => address && !(note ?? url))
    .map(({ label, address, city, state }) => ({
      ...(label ? { name: label } : {}),
      town: [city, state].filter(Boolean).join(', '),
      address: address ?? '',
    }));

function EventRow({
  event,
  onOpen,
  withYear = false,
}: {
  event: ClubEvent;
  onOpen: (id: string) => void;
  /** A past one says its year, as the tile does not. */
  withYear?: boolean;
}) {
  const tile = dateTileParts(event.startTime, event.timezone);
  const year = withYear ? new Date(event.startTime).getFullYear().toString() : null;
  return (
    <button
      type="button"
      onClick={() => {
        onOpen(event.id);
      }}
      className="mb-[11px] flex w-full items-center gap-3 rounded-[14px] border border-line bg-paper p-3.5 text-left"
    >
      <span className="block w-[46px] flex-none rounded-[12px] bg-tint py-1.5 text-center">
        <span className="block font-extrabold font-head text-[1.1875rem] text-emphasis leading-[1.15]">
          {tile.day}
        </span>
        <span className="block font-extrabold text-[0.625rem] text-ink2 tracking-[0.09em]">
          {tile.mon}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-extrabold font-head text-[0.90625rem] text-ink leading-[1.25]">
          {event.title}
        </span>
        <span className="block text-[0.78125rem] text-grey">
          {[year, [event.city, event.city ? event.state : null].filter(Boolean).join(', ')]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <ChevronRight className="h-[19px] w-[19px] flex-none text-grey" />
    </button>
  );
}
