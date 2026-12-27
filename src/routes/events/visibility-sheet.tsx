import { useState } from 'react';
import { PageSheet, SheetActions, SheetFailure } from '@/components/page-sheet';
import { useAnnounce } from '@/lib/announce';
import { type EventVisibility, setEventVisibility } from '@/lib/event-audience';
import {
  type AudienceChoice,
  AudienceField,
  type AudienceOrganization,
  audienceReady,
  sameAudience,
} from '@/routes/events/audience-field';
import type { ClubEvent } from '@/types/domain';

/**
 * Who can see an event, changed from its page (the owner, 2026-11-06): by
 * whoever may change it, and by an org admin of its organization on an
 * imported event too, which has no form of theirs to change it on.
 */

export function choiceFrom(visibility: EventVisibility, hostId: string | null): AudienceChoice {
  return {
    audience: visibility.audience === 'followers' ? 'organizations' : visibility.audience,
    groups: visibility.groups ?? [],
    organizations:
      visibility.audience === 'followers' && hostId
        ? [hostId]
        : visibility.organizations.map((o) => o.id),
    people: (visibility.invitees ?? []).map((m) => ({ ...m, photoAlt: null })),
  };
}

export function VisibilitySheet({
  event,
  visibility,
  organizations,
  onCancel,
  onSaved,
}: {
  event: Pick<ClubEvent, 'id' | 'title' | 'seriesId' | 'organizationId'>;
  visibility: EventVisibility;
  /** Whose members it can be for: the organizations they are an org admin of. */
  organizations: AudienceOrganization[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const announce = useAnnounce();
  const [initial] = useState(() => choiceFrom(visibility, event.organizationId));
  const [choice, setChoice] = useState<AudienceChoice>(initial);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Organizations already chosen stay listed, whoever chose them.
  const offered = [
    ...organizations,
    ...visibility.organizations
      .filter((o) => !organizations.some((mine) => mine.id === o.id))
      .map((o) => ({ id: o.id, name: o.name })),
  ];
  const changed = !sameAudience(choice, initial);

  function save() {
    if (busy || !changed || !audienceReady(choice)) return;
    setBusy(true);
    void setEventVisibility(event.id, {
      audience: choice.audience,
      groups: choice.groups,
      organizations: choice.organizations,
      people: choice.people.map((p) => p.id),
    }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setFailure(result.error);
        return;
      }
      announce(
        result.value > 0
          ? `Saved. ${result.value === 1 ? '1 person was' : `${result.value} people were`} told they’re invited.`
          : 'Saved.',
      );
      onSaved();
    });
  }

  return (
    <PageSheet
      title="Who can see it"
      closeLabel="Close without changing"
      onClose={onCancel}
      bodyClassName="pb-4"
      footer={
        <SheetActions
          onCancel={onCancel}
          onConfirm={save}
          confirmLabel={busy ? 'Saving…' : 'Save'}
          disabled={busy || !changed || !audienceReady(choice)}
        />
      }
    >
      <p className="mt-1 text-[0.875rem] text-ink2 leading-[1.5]">
        {event.title}
        {event.seriesId ? ', and its later dates' : ''}
      </p>
      <AudienceField
        value={choice}
        onChange={(next) => {
          setChoice(next);
          setFailure(null);
        }}
        organizations={offered}
        labelClassName="sr-only"
        hintClassName="mt-2 text-[0.8125rem] text-grey leading-[1.45]"
      />
      <SheetFailure message={failure} />
    </PageSheet>
  );
}
