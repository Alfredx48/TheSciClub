import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useRsvpSheet } from '@/components/rsvp-sheet';
import { useAccount } from '@/lib/account';
import { useOwnRsvp } from '@/lib/chat/club-links';
import { isEventOver } from '@/lib/event-over';
import { setRsvp, useEvents } from '@/lib/events';
import { useOrganizations } from '@/lib/organizations';
import { EventCard } from '@/routes/events/event-card';
import type { RsvpStatus } from '@/types/domain';

export default function SharedEventCard({ eventId }: { eventId: string }) {
  const navigate = useNavigate();
  const { userId } = useAccount();
  const memberId = userId ?? null;
  const read = useEvents({ id: eventId });
  const own = useOwnRsvp(eventId, memberId);
  const { byId } = useOrganizations();
  const { saved, sheet } = useRsvpSheet(memberId);
  const [failure, setFailure] = useState<string | null>(null);
  const event = read.events.find((found) => found.id === eventId) ?? read.events[0];
  if (!event || own.status === undefined) return null;
  const organization = event.organizationId ? (byId.get(event.organizationId) ?? null) : null;

  const answer = (next: RsvpStatus | null) => {
    if (!memberId) return;
    setFailure(null);
    void setRsvp(event.id, memberId, next).then((result) => {
      if (!result.ok) {
        setFailure(result.error ?? 'Could not save that.');
        return;
      }
      own.set(next);
      // The going count comes from the database.
      read.reload?.();
      saved(event, next, answer);
    });
  };

  return (
    <div className="mt-2 text-left text-ink">
      <EventCard
        event={event}
        status={own.status}
        organization={organization}
        past={isEventOver(event)}
        attached
        inMessage
        onOpen={() => {
          void navigate(`/events/${event.id}`);
        }}
        onOpenOrganization={(id) => {
          void navigate(`/events/organizations/${id}`);
        }}
        onOpenMember={(id) => {
          void navigate(`/peers/${id}`);
        }}
        onRsvp={answer}
      />
      {failure ? (
        <p role="alert" className="mt-1.5 text-[0.78125rem] text-danger">
          {failure}
        </p>
      ) : null}
      {/* The sheet places itself in the app's frame, as it does on Events.
          Drawn here, a card that is `relative` (Home's, above its stretched
          link) held it inside the card (2026-11-25). */}
      {sheet ? createPortal(sheet, appFrame()) : null}
    </div>
  );
}

/** Where a sheet is drawn: the app's frame, or the page while there is none. */
function appFrame(): Element {
  return document.querySelector('.app-shell') ?? document.body;
}
