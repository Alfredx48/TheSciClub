import { Plus, Zap } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PhotoViewer } from '@/components/photo-viewer';
import { QuadFriendlyIcon } from '@/components/quad-friendly-icon';
import { type Equipment, reportEquipment } from '@/lib/organization-extras';
import { usePhotoUrls } from '@/lib/photos';
import { ORGANIZATION_HEADING } from '@/routes/events/organization-heading';

const FIRST_SHOWN = 4;

/**
 * What can be used there (20261223100000). Any member adds to it, with
 * pictures, under their name, so others know whom to ask.
 */
export function OrganizationEquipment({
  organizationId,
  equipment,
  canAdd,
}: {
  organizationId: string;
  equipment: readonly Equipment[];
  canAdd: boolean;
}) {
  const [all, setAll] = useState(false);
  if (equipment.length === 0 && !canAdd) return null;
  const shown =
    all || equipment.length <= FIRST_SHOWN + 2 ? equipment : equipment.slice(0, FIRST_SHOWN);
  const here = `/events/organizations/${organizationId}/equipment`;
  return (
    <section aria-labelledby="org-equipment-heading">
      <h2 id="org-equipment-heading" className={ORGANIZATION_HEADING}>
        Equipment you can use there
      </h2>
      {equipment.length === 0 ? (
        <p className="text-[0.9375rem] text-ink2">Nothing listed yet. Seen some? Add it.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5">
          {shown.map((item) => (
            <One key={item.id} item={item} editPath={`${here}/${item.id}`} />
          ))}
        </ul>
      )}
      {equipment.length > shown.length ? (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className="mt-2.5 min-h-[44px] w-full rounded-[14px] bg-tint px-3.5 font-bold text-[0.875rem] text-emphasis hover:bg-line"
        >
          Show all {equipment.length}
        </button>
      ) : null}
      {canAdd ? (
        <Link
          to={`${here}/new`}
          className="mt-2.5 flex min-h-[46px] items-center justify-center gap-1.5 rounded-[13px] border-[1.6px] border-emphasis bg-paper font-bold font-head text-[0.875rem] text-emphasis"
        >
          <Plus aria-hidden="true" className="h-[18px] w-[18px]" />
          Add equipment
        </Link>
      ) : null}
    </section>
  );
}

function One({ item, editPath }: { item: Equipment; editPath: string }) {
  const urls = usePhotoUrls(item.photos.map((photo) => photo.path));
  const [open, setOpen] = useState<number | null>(null);
  const pictures = item.photos.flatMap(({ path, alt }) => {
    const url = urls.get(path);
    return url ? [{ url, alt }] : [];
  });
  const [first] = pictures;
  const viewed = open === null ? undefined : pictures[open];
  const names = [item.kind, item.about].filter(Boolean);
  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-[14px] border border-line bg-paper">
      {first ? (
        <button
          type="button"
          onClick={() => {
            setOpen(0);
          }}
          aria-label={`See ${item.name} large`}
          className="relative block h-32 w-full bg-tint"
        >
          <img src={first.url} alt={first.alt} className="h-full w-full object-cover" />
          {pictures.length > 1 ? (
            <span className="absolute right-1.5 bottom-1.5 rounded-full bg-plate px-2 py-0.5 text-[0.75rem] text-white">
              {pictures.length} pictures
            </span>
          ) : null}
        </button>
      ) : item.picture_url ? (
        <img
          src={item.picture_url}
          alt=""
          loading="lazy"
          className="h-32 w-full bg-white object-contain"
        />
      ) : (
        <p className="grid h-32 place-items-center bg-tint text-[0.8125rem] text-ink2">
          No picture yet
        </p>
      )}
      <div className="flex grow flex-col border-line border-t px-3 pt-2.5 pb-1.5">
        <h3 className="font-bold text-[0.9375rem] text-ink leading-snug [overflow-wrap:anywhere]">
          {item.name}
        </h3>
        {names.map((words) => (
          <p
            key={words}
            className="mt-0.5 text-[0.8125rem] text-ink2 leading-[1.4] [overflow-wrap:anywhere]"
          >
            {words}
          </p>
        ))}
        {/* Only what is known and so: "no" and "not known" both say nothing. */}
        {item.e_assist === 'yes' || item.e_assist === 'option' ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-[0.8125rem] text-ink">
            <Zap aria-hidden="true" className="h-4 w-4 flex-none" />
            {item.e_assist === 'yes' ? 'E-assist' : 'E-assist as an option'}
          </p>
        ) : null}
        {item.quad_friendly === 'yes' || item.quad_friendly === 'option' ? (
          <p className="mt-1.5 flex items-center gap-1.5 text-[0.8125rem] text-ink">
            <QuadFriendlyIcon className="h-4 w-4 flex-none" />
            {item.quad_friendly === 'yes' ? 'Quad friendly' : 'Quad friendly as an option'}
          </p>
        ) : null}
        {!first && item.picture_url ? (
          <p className="mt-1.5 text-[0.75rem] text-ink2">Picture of the model</p>
        ) : null}
        <div className="mt-auto pt-1">
          {item.added_by_name ? (
            <p className="text-[0.75rem] text-ink2">
              Added by{' '}
              {item.added_by ? (
                <Link
                  to={`/peers/${item.added_by}`}
                  className="font-semibold text-emphasis underline underline-offset-2"
                >
                  {item.added_by_name}
                </Link>
              ) : (
                item.added_by_name
              )}
            </p>
          ) : null}
          {item.can_change ? (
            <Link
              to={editPath}
              aria-label={`Change ${item.name}`}
              className="inline-flex min-h-[40px] items-center font-bold text-[0.8125rem] text-emphasis underline underline-offset-2"
            >
              Change
            </Link>
          ) : (
            <Report item={item} />
          )}
        </div>
      </div>
      {viewed && open !== null ? (
        <PhotoViewer
          url={viewed.url}
          label={viewed.alt || item.name}
          title={item.name}
          index={open}
          count={pictures.length}
          onStep={(by) => {
            setOpen(Math.min(pictures.length - 1, Math.max(0, open + by)));
          }}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
    </li>
  );
}

function Report({ item }: { item: Equipment }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (sent) {
    return (
      <p role="status" className="py-2 text-[0.8125rem] text-ink2">
        Reported to the club's administrators.
      </p>
    );
  }
  if (!open) {
    return (
      <button
        type="button"
        aria-label={`Report ${item.name}`}
        onClick={() => {
          setOpen(true);
        }}
        className="min-h-[40px] text-[0.8125rem] text-ink2 underline underline-offset-2"
      >
        Report
      </button>
    );
  }
  return (
    <div className="pb-2">
      <label className="block font-bold text-[0.8125rem] text-ink">
        What is wrong? (optional)
        <textarea
          rows={2}
          maxLength={500}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
          className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-2.5 py-2 font-normal text-[1rem] text-ink"
        />
      </label>
      <button
        type="button"
        onClick={() => {
          void reportEquipment(item.id, note).then((done) => {
            if (done.ok) setSent(true);
            else setFailure(done.error);
          });
        }}
        className="mt-1.5 min-h-[44px] w-full rounded-[11px] bg-destructive font-bold text-[0.875rem] text-white"
      >
        Send report
      </button>
      {failure ? (
        <p role="alert" className="mt-1.5 text-[0.8125rem] text-destructive">
          {failure}
        </p>
      ) : null}
    </div>
  );
}
