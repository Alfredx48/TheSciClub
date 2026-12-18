import { useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  type EquipmentMaker,
  type MakerChanges,
  makerPath,
  saveMaker,
  useCanEditEquipment,
  useEquipmentMakers,
  useEquipmentRole,
} from '@/lib/equipment';
import { preparePhoto } from '@/lib/image';
import { uploadPhoto, usePhotoUrl } from '@/lib/photos';

/**
 * Changing a maker of the equipment wiki: its name, site, country and a few
 * words about it. The wiki's editors only; `equipment_maker_save` refuses
 * anybody else. Giving it another maker's name puts the two together, which
 * is how a second spelling is tidied away.
 */
export default function EquipmentMakerEditPage() {
  const { slug } = useParams<{ slug: string }>();
  const makers = useEquipmentMakers();
  const role = useEquipmentRole();
  const canEdit = useCanEditEquipment();
  const maker = makers.value?.find((m) => m.slug === slug) ?? null;

  if (role === null || (makers.loading && !makers.value)) {
    return (
      <p role="status" className="px-6 py-10 text-center text-[0.875rem] text-grey">
        Loading…
      </p>
    );
  }
  if (!canEdit) {
    return (
      <p className="px-6 py-10 text-center text-[0.875rem] text-ink2">
        Only the club's administrators, org admins and mentors change makers.
      </p>
    );
  }
  if (!maker) {
    return (
      <p className="px-6 py-10 text-center text-[0.875rem] text-ink2">
        {makers.error ?? 'No such maker.'}
      </p>
    );
  }
  return <MakerForm maker={maker} others={makers.value ?? []} />;
}

const INPUT =
  'min-h-[44px] w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3 text-[0.9375rem] text-ink outline-none focus:border-emphasis';

function MakerForm({
  maker,
  others,
}: {
  maker: EquipmentMaker;
  others: readonly EquipmentMaker[];
}) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState({
    name: maker.name,
    website: maker.website,
    country: maker.country,
    about: maker.about,
  });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = { name: useId(), website: useId(), country: useId(), about: useId() };
  // Its logo (20261217180000): uploaded at once, saved with the rest.
  const [logoPath, setLogoPath] = useState<string | null>(maker.logoPath);
  const [uploading, setUploading] = useState(false);
  const logoUrl = usePhotoUrl(logoPath);
  const fileInput = useRef<HTMLInputElement>(null);

  const chooseLogo = async (file: File) => {
    setUploading(true);
    setProblem(null);
    const prepared = await preparePhoto(file, 400, '#FFFFFF');
    const path = `equipment/makers/${maker.slug}/${crypto.randomUUID()}.${prepared.ext}`;
    const { error } = await uploadPhoto(path, prepared.blob);
    setUploading(false);
    if (error) {
      setProblem(`The logo was not uploaded: ${error.message}`);
      return;
    }
    setLogoPath(path);
  };

  const name = draft.name.trim();
  const mergesInto = others.find(
    (m) => m.slug !== maker.slug && m.name.toLowerCase() === name.toLowerCase(),
  );

  const save = async () => {
    if (!name) {
      setProblem('A maker needs a name.');
      return;
    }
    let website = draft.website.trim();
    if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
    const after = {
      ...draft,
      name,
      website,
      country: draft.country.trim(),
      about: draft.about.trim(),
    };
    const changes: MakerChanges = {};
    for (const key of ['name', 'website', 'country', 'about'] as const) {
      if (after[key] !== maker[key]) changes[key] = after[key];
    }
    if (logoPath !== maker.logoPath) changes.logo_path = logoPath;
    if (Object.keys(changes).length === 0) {
      void navigate(makerPath(maker.slug), { replace: true });
      return;
    }
    setSaving(true);
    setProblem(null);
    const result = await saveMaker(maker.slug, changes);
    setSaving(false);
    if (!result.ok) {
      setProblem(result.error);
      return;
    }
    void navigate(makerPath(result.slug), { replace: true });
  };

  const label = 'mb-1 block font-semibold text-[0.8125rem] text-ink2';

  return (
    <div className="flex-1 overflow-y-auto">
      <form
        className="mx-auto w-full max-w-[720px] space-y-4 px-4 pt-3 pb-10 md:px-6"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div>
          <h1 className="font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
            Edit {maker.name}
          </h1>
          <p className="mt-1 text-[0.8125rem] text-grey leading-snug">
            A new name changes it on every one of its products, and each product's history keeps the
            old one.
          </p>
        </div>

        <div>
          <label htmlFor={ids.name} className={label}>
            Name <span className="text-grey">(required)</span>
          </label>
          <input
            id={ids.name}
            value={draft.name}
            required
            maxLength={120}
            onChange={(e) => {
              setDraft((was) => ({ ...was, name: e.target.value }));
            }}
            className={INPUT}
          />
          {mergesInto ? (
            <p className="mt-1.5 rounded-[10px] bg-[#FFF7DF] px-3 py-2 text-[0.8125rem] text-[#4A3B0B] leading-snug">
              {mergesInto.name} is already listed. Saving puts the two together: this maker's
              products move to {mergesInto.name}, and this page goes.
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor={ids.website} className={label}>
            Website
          </label>
          <input
            id={ids.website}
            type="url"
            inputMode="url"
            value={draft.website}
            maxLength={300}
            placeholder="https://"
            onChange={(e) => {
              setDraft((was) => ({ ...was, website: e.target.value }));
            }}
            className={INPUT}
          />
        </div>
        <div>
          <label htmlFor={ids.country} className={label}>
            Country
          </label>
          <input
            id={ids.country}
            value={draft.country}
            maxLength={80}
            onChange={(e) => {
              setDraft((was) => ({ ...was, country: e.target.value }));
            }}
            className={INPUT}
          />
        </div>
        <div>
          <label htmlFor={ids.about} className={label}>
            About
          </label>
          <textarea
            id={ids.about}
            value={draft.about}
            maxLength={2000}
            rows={4}
            onChange={(e) => {
              setDraft((was) => ({ ...was, about: e.target.value }));
            }}
            className={`${INPUT} py-2.5`}
          />
        </div>
        <div>
          <span className={label}>Logo</span>
          <div className="flex items-center gap-3">
            <span className="grid h-20 w-20 flex-none place-items-center overflow-hidden rounded-[14px] border border-line bg-white">
              {logoUrl ? (
                <img src={logoUrl} alt="" className="h-full w-full object-contain" />
              ) : (
                <span className="text-[0.75rem] text-grey">None</span>
              )}
            </span>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void chooseLogo(file);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInput.current?.click()}
                className="min-h-[40px] rounded-full bg-tint px-4 font-bold font-head text-[0.875rem] text-ink2 hover:bg-line disabled:opacity-60"
              >
                {uploading ? 'Uploading…' : logoPath ? 'Replace logo' : 'Add a logo'}
              </button>
              {logoPath ? (
                <button
                  type="button"
                  onClick={() => {
                    setLogoPath(null);
                  }}
                  className="min-h-[40px] rounded-full px-4 font-bold font-head text-[0.875rem] text-destructive hover:bg-tint"
                >
                  Remove
                </button>
              ) : null}
            </div>
          </div>
          <p className="mt-1.5 text-[0.78125rem] text-grey leading-snug">
            Kept by the club, so a reader's phone never contacts the maker's site.
          </p>
        </div>

        {problem ? (
          <p role="alert" className="text-[0.875rem] text-destructive">
            {problem}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={saving || uploading}
            className="min-h-[48px] rounded-full bg-action px-6 font-bold font-head text-[0.9375rem] text-white hover:bg-action-hi disabled:opacity-60"
          >
            {saving
              ? 'Saving…'
              : mergesInto
                ? `Put together with ${mergesInto.name}`
                : 'Save changes'}
          </button>
          <Link
            to={makerPath(maker.slug)}
            className="font-bold font-head text-[0.9375rem] text-emphasis"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
