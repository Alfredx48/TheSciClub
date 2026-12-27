import { PageSheet, SheetActions } from '@/components/page-sheet';
import { useAnnounce } from '@/lib/announce';
import { ConnectFields, ConnectMissing, useConnectForm } from '@/routes/peers/connect-form';

/**
 * An org admin or a partner introduces the member whose profile this is to
 * one or more others, in a new group or one they have (20261106020000).
 */
export function IntroduceSheet({
  member,
  onCancel,
  onSent,
}: {
  member: { id: string; displayName: string };
  onCancel: () => void;
  onSent: () => void;
}) {
  const announce = useAnnounce();
  const form = useConnectForm(member);

  function send() {
    void form.submit().then((done) => {
      if (!done) return;
      announce(done.summary);
      onSent();
    });
  }

  return (
    <PageSheet
      title={`Introduce ${member.displayName}`}
      closeLabel="Close without introducing"
      onClose={onCancel}
      bodyClassName="pb-4"
      footer={
        <>
          <ConnectMissing form={form} className="mb-2" />
          <SheetActions
            onCancel={onCancel}
            onConfirm={send}
            confirmLabel={form.actionLabel}
            disabled={form.busy || form.missing !== null}
          />
        </>
      }
    >
      <p className="mt-1.5 text-[0.9375rem] text-ink2 leading-[1.5]">
        Everyone is added to a group conversation right away, and told you connected them. Anybody
        in it can leave.
      </p>
      <ConnectFields form={form} />
    </PageSheet>
  );
}
