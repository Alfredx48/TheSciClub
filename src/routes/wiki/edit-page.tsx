import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  changedFields,
  type EquipmentChanges,
  type EquipmentRow,
  FIELD_LABELS,
  saveEquipment,
  suggestEquipment,
  useEquipment,
  useEquipmentIndex,
  useEquipmentMakers,
  useEquipmentRole,
} from '@/lib/equipment';
import { preparePhoto } from '@/lib/image';
import { uploadPhoto, usePhotoUrl } from '@/lib/photos';

/**
 * Adding a product to the equipment wiki, or changing one (2026-12-01).
 * Administrators, org admins and mentors; `equipment_save` refuses anybody else and
 * keeps the product as it was before every change.
 *
 * Every field is the source's words, kept as text: "27-40 km (280 Wh)" is a
 * range, not a number. The one number is the price in US dollars, which the
 * category pages use for their price ranges.
 */

type Draft = Record<string, string | boolean>;

const GROUPS: { title: string; fields: string[]; hint?: string }[] = [
  {
    title: 'What it is',
    fields: ['manufacturer', 'model', 'sub_type', 'propulsion', 'e_assist', 'country'],
  },
  {
    title: 'Price',
    fields: ['price', 'currency', 'price_usd', 'price_source', 'prices_checked_on'],
    hint: 'The price as the source writes it, and the same in US dollars for the category ranges.',
  },
  {
    title: 'Specifications',
    fields: [
      'weight_kg',
      'weight_lb',
      'max_rider_weight',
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
    ],
  },
  { title: 'Who it suits', fields: ['suits', 'transport', 'notes'] },
  {
    title: 'Links',
    fields: ['product_url', 'source_urls'],
    hint: 'Several sources can go in one field, separated by "; ".',
  },
];

const LONG = new Set(['notes', 'suits', 'gearing', 'source_urls', 'transport']);
const REQUIRED = new Set(['manufacturer', 'model', 'category_id']);

function draftOf(row: EquipmentRow | null, category: string | null): Draft {
  const draft: Draft = {
    category_id: row?.category_id ?? category ?? '',
    summary: row?.summary ?? '',
  };
  for (const group of GROUPS) {
    for (const field of group.fields) {
      const value = row ? (row as unknown as Record<string, unknown>)[field] : null;
      draft[field] = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    }
  }
  draft.photo_alt = row?.photo_alt ?? '';
  draft.hidden = row ? row.hidden_at !== null : false;
  return draft;
}

/** The draft as the server's fields: a price number or nothing, a date or nothing. */
function toFields(draft: Draft): EquipmentChanges {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(draft)) {
    if (key === 'hidden') out.hidden = value;
    else if (key === 'price_usd') {
      const n = Number(String(value).replace(/[$,\s]/g, ''));
      out.price_usd = String(value).trim() && Number.isFinite(n) ? n : null;
    } else if (key === 'prices_checked_on') out.prices_checked_on = String(value) || null;
    else out[key] = typeof value === 'string' ? value.trim() : value;
  }
  return out;
}

export default function EquipmentEditPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const adding = id === undefined;
  const product = useEquipment(adding ? undefined : id);
  const index = useEquipmentIndex();
  // The makers listed, offered as the maker is typed (20261217160000).
  const makers = useEquipmentMakers();
  const role = useEquipmentRole();

  // Any other member edits too, as a suggestion (20261203230000), but adds
  // nothing: a new product is an editor's.
  if (role === 'member' && adding) {
    return (
      <p className="px-6 py-10 text-center text-[0.875rem] text-ink2">
        Only the club's administrators, org admins and mentors add products. You can suggest a
        change to any product that is here.
      </p>
    );
  }
  if (
    role === null ||
    (!adding && product.loading && !product.value) ||
    (index.loading && !index.value)
  ) {
    return (
      <p role="status" className="px-6 py-10 text-center text-[0.875rem] text-grey">
        Loading…
      </p>
    );
  }
  if (!adding && !product.value) {
    return (
      <p className="px-6 py-10 text-center text-[0.875rem] text-ink2">
        {product.error ?? 'No such product.'}
      </p>
    );
  }
  return (
    <EditForm
      key={product.value?.row.updated_at ?? 'new'}
      row={product.value?.row ?? null}
      categories={index.value?.categories ?? []}
      makers={(makers.value ?? []).map((m) => m.name)}
      startCategory={params.get('category')}
      suggest={role === 'member'}
    />
  );
}

function EditForm({
  row,
  categories,
  makers,
  startCategory,
  suggest,
}: {
  row: EquipmentRow | null;
  categories: { id: string; name: string; groupName: string }[];
  /** The makers' names, offered for Maker. A new one adds a maker when saved. */
  makers: readonly string[];
  startCategory: string | null;
  /** A member who is not an editor: Save sends a suggestion, and the
      category, the picture and hiding are not offered. */
  suggest: boolean;
}) {
  const navigate = useNavigate();
  const [start] = useState(() => draftOf(row, startCategory));
  const [draft, setDraft] = useState<Draft>(start);
  const [note, setNote] = useState('');
  const [photoPath, setPhotoPath] = useState<string | null>(row?.photo_path ?? null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const photoUrl = usePhotoUrl(photoPath);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const set = (field: string, value: string | boolean) => {
    setDraft((was) => ({ ...was, [field]: value }));
  };

  const missingRequired = [...REQUIRED].filter((field) => !String(draft[field] ?? '').trim());

  const save = async () => {
    if (missingRequired.length > 0) {
      setProblem(`Fill in ${missingRequired.map((f) => FIELD_LABELS[f] ?? f).join(', ')} first.`);
      return;
    }
    const before = row ? toFields(start) : {};
    const after = toFields(draft);
    const changes = changedFields(before, after) as EquipmentChanges;
    if ((row?.photo_path ?? null) !== photoPath) changes.photo_path = photoPath;
    if (row && Object.keys(changes).length === 0) {
      void navigate(`/chat/wiki/${row.id}`, { replace: true });
      return;
    }
    setSaving(true);
    setProblem(null);
    if (suggest && row) {
      // The product page then says it is waiting (useMySuggestions).
      const sent = await suggestEquipment(row.id, changes, note);
      setSaving(false);
      if (!sent.ok) {
        setProblem(sent.error);
        return;
      }
      void navigate(`/chat/wiki/${row.id}`, { replace: true });
      return;
    }
    const result = await saveEquipment(row?.id ?? null, changes);
    setSaving(false);
    if (!result.ok) {
      setProblem(result.error);
      return;
    }
    void navigate(`/chat/wiki/${result.id}`, { replace: true });
  };

  const choosePhoto = async (file: File) => {
    if (!row) return;
    setUploading(true);
    setProblem(null);
    const prepared = await preparePhoto(file, 1200, '#FFFFFF');
    const path = `equipment/${row.id}/${crypto.randomUUID()}.${prepared.ext}`;
    const { error } = await uploadPhoto(path, prepared.blob);
    setUploading(false);
    if (error) {
      setProblem(`The picture was not uploaded: ${error.message}`);
      return;
    }
    setPhotoPath(path);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <form
        className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-10 md:px-6"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h1 className="font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
          {row
            ? suggest
              ? `Suggest a change to ${row.model}`
              : `Edit ${row.model}`
            : 'Add a product'}
        </h1>
        <p className="mt-1 text-[0.8125rem] text-grey leading-snug">
          {suggest
            ? 'Change whatever you know is wrong or missing. An administrator, org admin or mentor looks at it before it shows, and this page will say what happened.'
            : row
              ? `${row.id}. Every change is kept: the history can put back any earlier version.`
              : 'It gets the next number after the last one. Add a picture once it is saved.'}
        </p>

        {suggest ? null : (
          <Group title="Category">
            <label className="block">
              <span className="mb-1 block font-semibold text-[0.8125rem] text-ink2">
                Category <span className="text-grey">(required)</span>
              </span>
              <select
                value={String(draft.category_id)}
                onChange={(e) => {
                  set('category_id', e.target.value);
                }}
                className={INPUT}
              >
                <option value="">Choose one…</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.groupName}: {c.name}
                  </option>
                ))}
              </select>
            </label>
          </Group>
        )}

        {GROUPS.map((group) => (
          <Group key={group.title} title={group.title} hint={group.hint}>
            {group.fields.map((field) => (
              <Field
                key={field}
                field={field}
                options={field === 'manufacturer' ? makers : undefined}
                value={String(draft[field] ?? '')}
                onChange={(value) => {
                  set(field, value);
                }}
              />
            ))}
            {group.title === 'Price' ? (
              <button
                type="button"
                onClick={() => {
                  set('prices_checked_on', new Date().toISOString().slice(0, 10));
                }}
                className="font-semibold text-[0.8125rem] text-emphasis underline"
              >
                I checked the prices today
              </button>
            ) : null}
          </Group>
        ))}

        <Group
          title="Summary"
          hint="A few sentences on what it is and who it is for. Optional; **bold**, lists and links work."
        >
          <textarea
            aria-label="Summary"
            value={String(draft.summary)}
            onChange={(e) => {
              set('summary', e.target.value);
            }}
            rows={5}
            className={`${INPUT} py-2.5`}
          />
        </Group>

        {suggest ? (
          <Group
            title="Where this comes from"
            hint="Optional: how you know, or a link to the maker's page. Only the editors read it."
          >
            <textarea
              aria-label="Where this comes from"
              value={note}
              maxLength={500}
              onChange={(e) => {
                setNote(e.target.value);
              }}
              rows={3}
              className={`${INPUT} py-2.5`}
            />
          </Group>
        ) : null}

        {row && !suggest ? (
          <Group
            title="Picture"
            hint="Kept by the club, so a reader's phone never contacts the maker's site."
          >
            {photoUrl ? (
              <img
                src={photoUrl}
                alt=""
                className="mb-2 max-h-[220px] w-full rounded-[12px] border border-line bg-white object-contain"
              />
            ) : (
              <p className="mb-2 text-[0.8125rem] text-grey">No picture yet.</p>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void choosePhoto(file);
              }}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInput.current?.click()}
                className="min-h-[40px] rounded-full bg-tint px-4 font-bold font-head text-[0.875rem] text-ink2 hover:bg-line disabled:opacity-60"
              >
                {uploading ? 'Uploading…' : photoPath ? 'Replace picture' : 'Add a picture'}
              </button>
              {photoPath ? (
                <button
                  type="button"
                  onClick={() => {
                    setPhotoPath(null);
                  }}
                  className="min-h-[40px] rounded-full px-4 font-bold font-head text-[0.875rem] text-destructive hover:bg-tint"
                >
                  Remove picture
                </button>
              ) : null}
            </div>
            {row.photo_found_at && !photoPath ? (
              <p className="mt-2 text-[0.78125rem] text-grey [overflow-wrap:anywhere]">
                The research found one at {row.photo_found_at}
              </p>
            ) : null}
            <Field
              field="photo_alt"
              value={String(draft.photo_alt)}
              onChange={(value) => {
                set('photo_alt', value);
              }}
            />
          </Group>
        ) : null}

        {row && !suggest ? (
          <Group title="Shown to members">
            <label className="flex min-h-[44px] items-center gap-3 text-[0.9375rem] text-ink">
              <input
                type="checkbox"
                checked={Boolean(draft.hidden)}
                onChange={(e) => {
                  set('hidden', e.target.checked);
                }}
                className="h-5 w-5"
              />
              Hide this product (its page and history stay, for editors only)
            </label>
          </Group>
        ) : null}

        {problem ? (
          <p role="alert" className="mt-4 text-[0.875rem] text-destructive">
            {problem}
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving || uploading}
            className="min-h-[48px] rounded-full bg-action px-6 font-bold font-head text-[0.9375rem] text-white hover:bg-action-hi disabled:opacity-60"
          >
            {saving
              ? suggest
                ? 'Sending…'
                : 'Saving…'
              : suggest
                ? 'Suggest this change'
                : row
                  ? 'Save changes'
                  : 'Add product'}
          </button>
          <Link
            to={row ? `/chat/wiki/${row.id}` : '/chat?segment=wiki'}
            className="font-bold font-head text-[0.9375rem] text-emphasis"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}

const INPUT =
  'min-h-[44px] w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3 text-[0.9375rem] text-ink outline-none focus:border-emphasis';

function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children: ReactNode;
}) {
  return (
    <fieldset className="mt-6">
      <legend className="font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
        {title}
      </legend>
      {hint ? <p className="mt-1 text-[0.78125rem] text-grey leading-snug">{hint}</p> : null}
      <div className="mt-2.5 space-y-3">{children}</div>
    </fieldset>
  );
}

function Field({
  field,
  value,
  options,
  onChange,
}: {
  field: string;
  value: string;
  /** Offered as it is typed; anything else may still be typed. */
  options?: readonly string[] | undefined;
  onChange: (value: string) => void;
}) {
  const inputId = useId();
  const listId = useId();
  const label = FIELD_LABELS[field] ?? field;
  const required = REQUIRED.has(field);
  const ref = useRef<HTMLTextAreaElement>(null);
  // A long field grows with what is in it, so nothing scrolls inside a box.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again whenever the words change.
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + 4}px`;
  }, [value]);
  return (
    <div>
      <label htmlFor={inputId} className="mb-1 block font-semibold text-[0.8125rem] text-ink2">
        {label}
        {required ? <span className="text-grey"> (required)</span> : null}
      </label>
      {LONG.has(field) ? (
        <textarea
          ref={ref}
          id={inputId}
          value={value}
          rows={2}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          className={`${INPUT} resize-none py-2.5`}
        />
      ) : (
        <input
          id={inputId}
          type={field === 'prices_checked_on' ? 'date' : field.endsWith('_url') ? 'url' : 'text'}
          inputMode={field === 'price_usd' ? 'decimal' : undefined}
          value={value}
          required={required}
          list={options ? listId : undefined}
          autoComplete={options ? 'off' : undefined}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          className={INPUT}
        />
      )}
      {options ? (
        <>
          <datalist id={listId}>
            {options.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
          {field === 'manufacturer' &&
          value.trim() &&
          !options.some((o) => o.toLowerCase() === value.trim().toLowerCase()) ? (
            <p className="mt-1 text-[0.78125rem] text-grey leading-snug">
              Not listed yet: saving adds {value.trim()} as a new maker.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
