import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { OwnBack } from '@/components/back-line';
import { useAnnounce } from '@/lib/announce';
import type { MorePhotoChange } from '@/lib/events';
import {
  type Equipment,
  type Known,
  MAX_EQUIPMENT_PHOTOS,
  removeEquipment,
  saveEquipment,
  useOrganizationExtras,
} from '@/lib/organization-extras';
import { useOrganizations } from '@/lib/organizations';
import { MorePicturesField } from '@/routes/events/more-pictures-field';

const LABEL = 'mt-5 block font-bold text-[0.875rem] text-ink';
const HINT = 'mt-0.5 text-[0.78125rem] text-ink2 leading-[1.45]';
const FIELD =
  'mt-1.5 min-h-[46px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 font-normal text-[1rem] text-ink outline-none focus:border-emphasis';

/** Adding equipment to an organization's page, or changing it (20261223100000). */
export default function EquipmentFormPage() {
  const { id = '', equipmentId = 'new' } = useParams<{ id: string; equipmentId: string }>();
  const back = `/events/organizations/${id}`;
  const { byId, loading } = useOrganizations();
  const extras = useOrganizationExtras(id);
  const organization = byId.get(id);
  const item = extras.equipment.find((one) => one.id === equipmentId);
  const adding = equipmentId === 'new';

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[var(--events-measure)] px-4 pt-6 pb-10">
        {loading || extras.loading ? (
          <p role="status" className="py-8 text-center text-[0.875rem] text-grey">
            Loading…
          </p>
        ) : organization && (adding || item?.can_change) ? (
          <Form
            key={equipmentId}
            organizationId={id}
            organizationName={organization.name}
            item={item}
            back={back}
          />
        ) : (
          <>
            <p className="text-[0.9375rem] text-ink2">
              {organization ? 'You can’t change this one.' : 'No such organization.'}
            </p>
            <Link
              to={organization ? back : '/events'}
              className="mt-4 inline-flex min-h-[44px] items-center font-bold text-emphasis underline underline-offset-2"
            >
              Back
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

function Choice({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Known;
  onChange: (value: Known) => void;
}) {
  return (
    <label className={LABEL}>
      {label}
      <select
        value={value ?? ''}
        onChange={(e) => {
          onChange((e.target.value || null) as Known);
        }}
        className={FIELD}
      >
        <option value="">Not sure</option>
        <option value="yes">Yes</option>
        <option value="option">As an option</option>
        <option value="no">No</option>
      </select>
    </label>
  );
}

function Form({
  organizationId,
  organizationName,
  item,
  back,
}: {
  organizationId: string;
  organizationName: string;
  item: Equipment | undefined;
  back: string;
}) {
  const navigate = useNavigate();
  const announce = useAnnounce();
  const [name, setName] = useState(item?.name ?? '');
  const [kind, setKind] = useState(item?.kind ?? '');
  const [about, setAbout] = useState(item?.about ?? '');
  const [eAssist, setEAssist] = useState<Known>(item?.e_assist ?? null);
  const [quadFriendly, setQuadFriendly] = useState<Known>(item?.quad_friendly ?? null);
  const [photos, setPhotos] = useState<MorePhotoChange[]>(
    (item?.photos ?? []).map((photo) => ({ kind: 'keep', ...photo })),
  );
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  function settle(work: Promise<{ ok: true } | { ok: false; error: string }>, said: string) {
    setSaving(true);
    setFailure(null);
    void work.then((done) => {
      setSaving(false);
      if (done.ok) {
        announce(said);
        void navigate(back, { replace: true });
      } else setFailure(done.error);
    });
  }

  return (
    <>
      <OwnBack to={back} label={organizationName}>
        {null}
      </OwnBack>
      <p className="font-bold text-[0.8125rem] text-ink2">{organizationName}</p>
      <h1 className="mt-1 font-bold font-display text-[1.5rem] text-ink leading-tight">
        {item ? 'Change equipment' : 'Add equipment'}
      </h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          settle(
            saveEquipment(organizationId, item?.id ?? null, {
              name,
              kind,
              about,
              eAssist,
              quadFriendly,
              photos,
            }),
            'The equipment is saved.',
          );
        }}
      >
        <label className={LABEL}>
          Name
          <input
            value={name}
            maxLength={120}
            onChange={(e) => {
              setName(e.target.value);
            }}
            placeholder="For example, Top End Force 3"
            className={FIELD}
          />
        </label>
        <MorePicturesField
          value={photos}
          onChange={setPhotos}
          max={MAX_EQUIPMENT_PHOTOS}
          label="Pictures (optional)"
          hint={`Up to ${MAX_EQUIPMENT_PHOTOS}, best of the one they have there. Please ask before sharing a picture of somebody.`}
          addLabel="Add pictures"
          labelClassName={LABEL}
          hintClassName={HINT}
          fieldClassName={FIELD}
        />
        <label className={LABEL}>
          Kind (optional)
          <input
            value={kind}
            maxLength={80}
            onChange={(e) => {
              setKind(e.target.value);
            }}
            placeholder="For example, beach wheelchair"
            className={FIELD}
          />
        </label>
        <Choice label="E-assist" value={eAssist} onChange={setEAssist} />
        <Choice label="Quad friendly" value={quadFriendly} onChange={setQuadFriendly} />
        <label className={LABEL}>
          Good to know (optional)
          <textarea
            rows={3}
            maxLength={500}
            value={about}
            onChange={(e) => {
              setAbout(e.target.value);
            }}
            placeholder="Sizes, how to book it, what it was like"
            className={FIELD}
          />
        </label>
        {item ? null : (
          <p className={`mt-4 ${HINT}`}>Your name shows beside it, so members can ask you.</p>
        )}
        <button
          type="submit"
          disabled={saving || name.trim() === ''}
          className="mt-4 flex min-h-12 w-full items-center justify-center rounded-[13px] bg-action font-bold font-head text-[0.9375rem] text-white disabled:opacity-50"
        >
          {saving ? 'Saving…' : item ? 'Save' : 'Add it'}
        </button>
      </form>
      {item ? (
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            if (removing) settle(removeEquipment(item.id), 'The equipment is off the page.');
            else setRemoving(true);
          }}
          className="mt-3 min-h-[44px] w-full font-semibold text-[0.875rem] text-destructive"
        >
          {removing ? 'Press again to take it off the page' : 'Take it off the page'}
        </button>
      ) : null}
      {failure ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive leading-[1.45]">
          {failure}
        </p>
      ) : null}
    </>
  );
}
