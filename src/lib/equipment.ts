import { useCallback, useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';

/**
 * The equipment wiki (20261201200000): adaptive sports equipment, one page
 * per product, reached from the Wiki pill on Chat.
 *
 * Every member reads it. Club administrators, org admins and mentors change
 * it, through `equipment_save`, which keeps each earlier version; nothing here
 * is the permission check, `useEquipmentRole` only chooses what to draw.
 */

export interface EquipmentCategory {
  id: string;
  name: string;
  groupName: string;
  description: string;
  position: number;
  /** What is good about this kind, and what is not (20261217170000). */
  pros: string[];
  cons: string[];
}

/** What a list needs of a product. */
export interface EquipmentSummary {
  id: string;
  categoryId: string;
  manufacturer: string;
  model: string;
  subType: string;
  propulsion: string;
  price: string;
  priceUsd: number | null;
  photoPath: string | null;
  hidden: boolean;
}

/** A product's text fields, by the database's names, in the order a page shows them. */
export const EQUIPMENT_TEXT_FIELDS = [
  'sub_type',
  'propulsion',
  'e_assist',
  'motor',
  'battery',
  'top_speed',
  'range_text',
  'price',
  'currency',
  'price_source',
  'weight_kg',
  'weight_lb',
  'length_text',
  'width_text',
  'height_text',
  'seat_height',
  'wheel_size',
  'gearing',
  'brakes',
  'frame',
  'max_rider_weight',
  'suits',
  'transport',
  'country',
  'product_url',
  'source_urls',
  'notes',
  'summary',
  'photo_alt',
  'photo_found_at',
] as const;

export type EquipmentTextField = (typeof EQUIPMENT_TEXT_FIELDS)[number];

/** One product, whole: the row as the database has it. */
export type EquipmentRow = Record<EquipmentTextField, string> & {
  id: string;
  category_id: string;
  manufacturer: string;
  model: string;
  price_usd: number | null;
  prices_checked_on: string | null;
  photo_path: string | null;
  hidden_at: string | null;
  updated_at: string;
};

/** A field's name on the page and in the form. */
export const FIELD_LABELS: Record<string, string> = {
  category_id: 'Category',
  manufacturer: 'Maker',
  model: 'Model',
  summary: 'Summary',
  sub_type: 'Type',
  propulsion: 'Propulsion',
  e_assist: 'E-assist',
  motor: 'Motor',
  battery: 'Battery',
  top_speed: 'Top speed',
  range_text: 'Range',
  price: 'Price',
  currency: 'Currency',
  price_usd: 'Price in US dollars',
  price_source: 'Price source',
  prices_checked_on: 'Prices checked',
  weight_kg: 'Weight (kg)',
  weight_lb: 'Weight (lb)',
  length_text: 'Length',
  width_text: 'Width',
  height_text: 'Height',
  seat_height: 'Seat height',
  wheel_size: 'Wheels',
  gearing: 'Gearing',
  brakes: 'Brakes',
  frame: 'Frame',
  max_rider_weight: 'Max rider weight',
  suits: 'Who it suits',
  transport: 'Transport and storage',
  country: 'Made in',
  product_url: 'Product page',
  source_urls: 'Sources',
  notes: 'Notes',
  photo_path: 'Picture',
  photo_alt: 'Picture description',
  photo_found_at: 'Picture found at',
  hidden_at: 'Hidden',
  imported: 'Added from the research sheet',
};

/**
 * What a page lists as not yet known: the specifications a reader would look
 * for, and only those that apply. Motor, battery, speed and range are asked
 * only of a product with a motor.
 */
export function missingFields(row: EquipmentRow): string[] {
  // "arm-powered" has no motor; "arm + e-assist" and "power (motor only)" do.
  const motorised =
    !/^(no|n\/a|)$/i.test(row.e_assist.trim()) || /motor|e-assist/i.test(row.propulsion);
  const wanted: (keyof EquipmentRow)[] = [
    'price',
    'weight_kg',
    'wheel_size',
    'max_rider_weight',
    'suits',
    'transport',
    ...(motorised ? (['motor', 'battery', 'range_text'] as const) : []),
  ];
  return wanted
    .filter((field) => {
      if (field === 'weight_kg') return !row.weight_kg.trim() && !row.weight_lb.trim();
      if (field === 'price') return !row.price.trim() && row.price_usd === null;
      const value = row[field];
      return typeof value !== 'string' || !value.trim();
    })
    .map((field) => FIELD_LABELS[field] ?? field);
}

/** "$1,449 – $12,699", "From $2,099", or null when nothing has a price. */
export function priceRange(items: readonly { priceUsd: number | null }[]): string | null {
  const prices = items.flatMap((item) => (item.priceUsd === null ? [] : [item.priceUsd]));
  if (prices.length === 0) return null;
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
  return low === high ? dollars(low) : `${dollars(low)} – ${dollars(high)}`;
}

/** The addresses in a sources field, which may hold several separated by ";". */
export function sourceLinks(text: string): string[] {
  return text
    .split(/[;\s]+/)
    .map((part) => part.trim())
    .filter((part) => /^https?:\/\/\S+$/i.test(part));
}

/** "batec-mobility.com" for a link's words. */
export function siteName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** The categories under their group headings, in order. */
export function categoriesByGroup(
  categories: readonly EquipmentCategory[],
): [string, EquipmentCategory[]][] {
  const groups = new Map<string, EquipmentCategory[]>();
  for (const category of [...categories].sort((a, b) => a.position - b.position)) {
    const list = groups.get(category.groupName) ?? [];
    list.push(category);
    groups.set(category.groupName, list);
  }
  return [...groups];
}

/** A group's kinds as links, for its breadcrumb's menu. */
export function kindsOf(
  categories: readonly EquipmentCategory[],
  groupName: string,
): { label: string; to: string }[] {
  return [...categories]
    .filter((category) => category.groupName === groupName)
    .sort((a, b) => a.position - b.position)
    .map((category) => ({ label: category.name, to: `/chat/wiki/c/${category.id}` }));
}

/** A group's address: "Handcycles" is /chat/wiki/g/handcycles. */
export function groupSlug(groupName: string): string {
  return groupName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// ---------------------------------------------------------------------------
// Sorting and filtering a category's list
// ---------------------------------------------------------------------------

/** How a product moves, in the words a member would choose between. */
export type Drive = 'manual' | 'e-assist' | 'motor' | 'mixed' | 'other';

export const DRIVE_LABELS: Record<Drive, string> = {
  manual: 'Arm-powered',
  'e-assist': 'Arm + e-assist',
  motor: 'Motor only',
  mixed: 'Mixed',
  other: 'Other',
};

/** The sheet's propulsion words, as one of a handful of kinds. */
export function driveOf(propulsion: string): Drive {
  const p = propulsion.trim().toLowerCase();
  if (p === 'mixed') return 'mixed';
  if (/motor only|^power/.test(p)) return 'motor';
  if (/e-assist|electric|motor/.test(p)) return 'e-assist';
  if (/arm|manual|hand/.test(p)) return 'manual';
  return 'other';
}

export type EquipmentSort = 'maker' | 'price-low' | 'price-high' | 'model';

export const SORT_LABELS: Record<EquipmentSort, string> = {
  maker: 'Maker, A to Z',
  'price-low': 'Price, low to high',
  'price-high': 'Price, high to low',
  model: 'Model, A to Z',
};

/**
 * A category's products in the order asked for. By price, those without one
 * come last either way: "no price listed" is not cheap, nor dear.
 */
export function sortEquipment<
  T extends Pick<EquipmentSummary, 'manufacturer' | 'model' | 'priceUsd'>,
>(products: readonly T[], sort: EquipmentSort): T[] {
  const byName = (a: T, b: T) =>
    a.manufacturer.localeCompare(b.manufacturer) || a.model.localeCompare(b.model);
  return [...products].sort((a, b) => {
    if (sort === 'model') return a.model.localeCompare(b.model) || byName(a, b);
    if (sort === 'maker') return byName(a, b);
    if (a.priceUsd === null || b.priceUsd === null) {
      if (a.priceUsd === b.priceUsd) return byName(a, b);
      return a.priceUsd === null ? 1 : -1;
    }
    const diff = sort === 'price-low' ? a.priceUsd - b.priceUsd : b.priceUsd - a.priceUsd;
    return diff || byName(a, b);
  });
}

// ---------------------------------------------------------------------------
// Who may change it
// ---------------------------------------------------------------------------

/**
 * What the viewer may do with the wiki: an editor (an administrator, an org
 * admin or a mentor, 20261203220000) saves changes; any other member suggests
 * them. Null until known. Asked of the server's own check,
 * `can_edit_equipment()`, once per member per page load, so the screens and
 * the database never disagree about who an editor is.
 */
export type EquipmentRole = 'editor' | 'member';

const roles = new Map<string, Promise<EquipmentRole>>();

export function useEquipmentRole(): EquipmentRole | null {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const [role, setRole] = useState<{ for: string; role: EquipmentRole } | null>(null);
  useEffect(() => {
    if (!memberId) return;
    let asked = roles.get(memberId);
    if (!asked) {
      asked = (async () => {
        const { data, error } = (await getSupabase().rpc('can_edit_equipment')) as {
          data: boolean | null;
          error: Failure | null;
        };
        // A failure draws the member's view; the server still decides.
        if (error) roles.delete(memberId);
        return data === true ? 'editor' : 'member';
      })();
      roles.set(memberId, asked);
    }
    let live = true;
    void asked.then((r) => {
      if (live) setRole({ for: memberId, role: r });
    });
    return () => {
      live = false;
    };
  }, [memberId]);
  return memberId && role?.for === memberId ? role.role : null;
}

/** Whether the viewer is one of the wiki's editors; false until known. */
export function useCanEditEquipment(): boolean {
  return useEquipmentRole() === 'editor';
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

interface CategoryRow {
  id: string;
  name: string;
  group_name: string;
  description: string;
  position: number;
  pros: string[] | null;
  cons: string[] | null;
}

interface SummaryRow {
  id: string;
  category_id: string;
  manufacturer: string;
  model: string;
  sub_type: string;
  propulsion: string;
  price: string;
  price_usd: number | string | null;
  photo_path: string | null;
  hidden_at: string | null;
}

const CATEGORY_COLUMNS = 'id, name, group_name, description, position, pros, cons';

const SUMMARY_COLUMNS =
  'id, category_id, manufacturer, model, sub_type, propulsion, price, price_usd, photo_path, hidden_at';

function toCategory(row: CategoryRow): EquipmentCategory {
  return {
    id: row.id,
    name: row.name,
    groupName: row.group_name,
    description: row.description,
    position: row.position,
    pros: row.pros ?? [],
    cons: row.cons ?? [],
  };
}

function toSummary(row: SummaryRow): EquipmentSummary {
  return {
    id: row.id,
    categoryId: row.category_id,
    manufacturer: row.manufacturer,
    model: row.model,
    subType: row.sub_type,
    propulsion: row.propulsion,
    price: row.price,
    priceUsd: row.price_usd === null ? null : Number(row.price_usd),
    photoPath: row.photo_path,
    hidden: row.hidden_at !== null,
  };
}

/** The PostgREST price column comes back as a string for numeric; a number here. */
function toRow(
  row: Omit<EquipmentRow, 'price_usd'> & { price_usd: number | string | null },
): EquipmentRow {
  return { ...row, price_usd: row.price_usd === null ? null : Number(row.price_usd) };
}

export interface Loaded<T> {
  value: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

function useRead<T>(
  read: () => Promise<{ ok: true; value: T } | { ok: false; error: string }>,
  key: string,
): Loaded<T> {
  const [state, setState] = useState<{ value: T | null; loading: boolean; error: string | null }>({
    value: null,
    loading: true,
    error: null,
  });
  const [version, setVersion] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `read` is rebuilt every render; the key says what it reads.
  useEffect(() => {
    let live = true;
    setState((was) => ({ ...was, loading: true }));
    void read().then((result) => {
      if (!live) return;
      setState(
        result.ok
          ? { value: result.value, loading: false, error: null }
          : { value: null, loading: false, error: result.error },
      );
    });
    return () => {
      live = false;
    };
  }, [key, version]);
  const reload = useCallback(() => {
    setVersion((n) => n + 1);
  }, []);
  return { ...state, reload };
}

/** Every category, and every product as a list draws it. */
export function useEquipmentIndex(): Loaded<{
  categories: EquipmentCategory[];
  products: EquipmentSummary[];
}> {
  return useRead(async () => {
    try {
      const supabase = getSupabase();
      const [categories, products] = await Promise.all([
        supabase.from('equipment_categories').select(CATEGORY_COLUMNS),
        supabase.from('equipment').select(SUMMARY_COLUMNS).order('manufacturer').order('model'),
      ]);
      const failure = (categories.error ?? products.error) as Failure | null;
      if (failure) return { ok: false, error: describeError(failure, 'Could not load the wiki.') };
      return {
        ok: true,
        value: {
          categories: ((categories.data ?? []) as CategoryRow[]).map(toCategory),
          products: ((products.data ?? []) as SummaryRow[]).map(toSummary),
        },
      };
    } catch (e) {
      return { ok: false, error: describeThrown(e, 'Could not load the wiki.') };
    }
  }, 'index');
}

/** One product, whole, and its category. */
export function useEquipment(id: string | undefined): Loaded<{
  row: EquipmentRow;
  category: EquipmentCategory | null;
}> {
  return useRead(
    async () => {
      try {
        if (!id) return { ok: false, error: 'No such product.' };
        const supabase = getSupabase();
        const { data, error } = (await supabase
          .from('equipment')
          .select('*')
          .eq('id', id)
          .maybeSingle()) as { data: EquipmentRow | null; error: Failure | null };
        if (error)
          return { ok: false, error: describeError(error, 'Could not load this product.') };
        if (!data) return { ok: false, error: 'No such product.' };
        const category = (await supabase
          .from('equipment_categories')
          .select(CATEGORY_COLUMNS)
          .eq('id', data.category_id)
          .maybeSingle()) as { data: CategoryRow | null };
        return {
          ok: true,
          value: { row: toRow(data), category: category.data ? toCategory(category.data) : null },
        };
      } catch (e) {
        return { ok: false, error: describeThrown(e, 'Could not load this product.') };
      }
    },
    `product:${id ?? ''}`,
  );
}

export interface EquipmentVersion {
  id: string;
  /** The product as it was before this change; null for its first version. */
  before: Partial<EquipmentRow> | null;
  changed: string[];
  editedAt: string;
  restoredFrom: string | null;
  editorName: string | null;
  /** Whose suggestion it was, when an editor approved one. */
  suggesterName: string | null;
}

interface HistoryRow {
  id: string;
  before: Partial<EquipmentRow> | null;
  changed: string[];
  edited_at: string;
  restored_from: string | null;
  editor_id: string | null;
  editor_name: string;
  suggester_name: string | null;
}

/** Every change to a product, newest first. Editors only; others get nothing. */
export function useEquipmentHistory(id: string | undefined): Loaded<EquipmentVersion[]> {
  return useRead(
    async () => {
      try {
        const { data, error } = (await getSupabase().rpc('equipment_history', {
          p_id: id ?? '',
        })) as {
          data: HistoryRow[] | null;
          error: Failure | null;
        };
        if (error) return { ok: false, error: describeError(error, 'Could not load the history.') };
        return {
          ok: true,
          value: (data ?? []).map((row) => ({
            id: row.id,
            before: row.before,
            changed: row.changed,
            editedAt: row.edited_at,
            restoredFrom: row.restored_from,
            editorName: row.editor_id ? row.editor_name : null,
            suggesterName: row.suggester_name,
          })),
        };
      } catch (e) {
        return { ok: false, error: describeThrown(e, 'Could not load the history.') };
      }
    },
    `history:${id ?? ''}`,
  );
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** What a save sends: only the fields that changed, plus `hidden` to hide or show. */
export type EquipmentChanges = Partial<
  Omit<EquipmentRow, 'id' | 'hidden_at' | 'updated_at'> & { hidden: boolean }
>;

/** Adds a product (id null) or changes one. Resolves to its id. */
export async function saveEquipment(
  id: string | null,
  changes: EquipmentChanges,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const refusal = { attempt: 'Nothing was saved.', missing: 'That product is gone.' };
  try {
    const { data, error } = (await getSupabase().rpc('equipment_save', {
      p_id: id,
      p_fields: changes,
    })) as { data: string | null; error: Failure | null };
    if (error) return { ok: false, error: describeError(error, refusal) };
    if (!data) return { ok: false, error: 'Nothing was saved.' };
    return { ok: true, id: data };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/** Puts a product back as it was before the given change. */
export async function restoreEquipment(
  editId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = { attempt: 'Nothing was restored.', missing: 'That version is gone.' };
  try {
    const { error } = await getSupabase().rpc('equipment_restore', { p_edit: editId });
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

// ---------------------------------------------------------------------------
// Makers (20261217160000): a page each, across every kind of equipment. A
// product's manufacturer is its maker's name.
// ---------------------------------------------------------------------------

export interface EquipmentMaker {
  slug: string;
  name: string;
  website: string;
  country: string;
  about: string;
  /** The club's copy of its logo, on a square (20261217180000). */
  logoPath: string | null;
}

/** Every maker, A to Z. */
export function useEquipmentMakers(): Loaded<EquipmentMaker[]> {
  return useRead(async () => {
    try {
      const { data, error } = (await getSupabase()
        .from('equipment_makers')
        .select('slug, name, website, country, about, logo_path')
        .order('name')) as {
        data: (Omit<EquipmentMaker, 'logoPath'> & { logo_path: string | null })[] | null;
        error: Failure | null;
      };
      if (error) return { ok: false, error: describeError(error, 'Could not load the makers.') };
      return {
        ok: true,
        value: (data ?? [])
          .map(({ logo_path, ...maker }) => ({ ...maker, logoPath: logo_path }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
      };
    } catch (e) {
      return { ok: false, error: describeThrown(e, 'Could not load the makers.') };
    }
  }, 'makers');
}

/** A maker's page. */
export function makerPath(slug: string): string {
  return `/chat/wiki/m/${slug}`;
}

export type MakerChanges = Partial<
  Pick<EquipmentMaker, 'name' | 'website' | 'country' | 'about'> & { logo_path: string | null }
>;

/**
 * An editor changes a maker. A name that is another maker's merges this one
 * into it; resolves to the slug of the maker that is left.
 */
export async function saveMaker(
  slug: string,
  changes: MakerChanges,
): Promise<{ ok: true; slug: string } | { ok: false; error: string }> {
  const refusal = { attempt: 'Nothing was saved.', missing: 'That maker is gone.' };
  try {
    const { data, error } = (await getSupabase().rpc('equipment_maker_save', {
      p_slug: slug,
      p_fields: changes,
    })) as { data: string | null; error: Failure | null };
    if (error) return { ok: false, error: describeError(error, refusal) };
    return { ok: true, slug: data ?? slug };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

// ---------------------------------------------------------------------------
// Suggestions (20261203230000): a member who is not an editor suggests a
// change; an editor approves or declines it.
// ---------------------------------------------------------------------------

/** The fields a member's suggestion may change: not the category, the picture or hiding. */
export const SUGGESTABLE_FIELDS = new Set<string>([
  'manufacturer',
  'model',
  'summary',
  ...EQUIPMENT_TEXT_FIELDS.filter((f) => !['photo_alt', 'photo_found_at'].includes(f)),
  'price_usd',
  'prices_checked_on',
]);

export type SuggestionStatus = 'waiting' | 'approved' | 'declined' | 'withdrawn';

/** One of the viewer's own suggestions, as they see it. */
export interface MySuggestion {
  id: string;
  equipmentId: string;
  fields: Record<string, unknown>;
  status: SuggestionStatus;
  decisionNote: string;
  createdAt: string;
  decidedAt: string | null;
}

/** A suggestion waiting for an editor, with the product as it is now. */
export interface WaitingSuggestion {
  id: string;
  equipmentId: string;
  manufacturer: string;
  model: string;
  fields: Record<string, unknown>;
  before: Record<string, unknown>;
  nowIs: Record<string, unknown>;
  note: string;
  suggesterName: string;
  createdAt: string;
}

/** A member suggests a change. Sends only suggestable fields. */
export async function suggestEquipment(
  id: string,
  changes: Record<string, unknown>,
  note: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const fields = Object.fromEntries(
    Object.entries(changes).filter(([key]) => SUGGESTABLE_FIELDS.has(key)),
  );
  const refusal = { attempt: 'Your suggestion was not sent.', missing: 'That product is gone.' };
  try {
    const { error } = await getSupabase().rpc('equipment_suggest', {
      p_id: id,
      p_fields: fields,
      p_note: note,
    });
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/** The viewer takes back a suggestion still waiting. */
export async function withdrawSuggestion(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = { attempt: 'It was not taken back.' };
  try {
    const { error } = await getSupabase().rpc('equipment_withdraw', { p_suggestion: id });
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/** An editor approves (saves it) or declines a suggestion. */
export async function decideSuggestion(
  id: string,
  approve: boolean,
  note: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = { attempt: 'Nothing was decided.' };
  try {
    const { error } = await getSupabase().rpc('equipment_decide', {
      p_suggestion: id,
      p_approve: approve,
      p_note: note,
    });
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

interface MySuggestionRow {
  id: string;
  equipment_id: string;
  fields: Record<string, unknown>;
  status: SuggestionStatus;
  decision_note: string;
  created_at: string;
  decided_at: string | null;
}

/** The viewer's own suggestions for one product, newest first. */
export function useMySuggestions(
  equipmentId: string | undefined,
  memberId: string | null,
): Loaded<MySuggestion[]> {
  return useRead(
    async () => {
      try {
        if (!equipmentId || !memberId) return { ok: true, value: [] };
        const { data, error } = (await getSupabase()
          .from('equipment_suggestions')
          .select('id, equipment_id, fields, status, decision_note, created_at, decided_at')
          .eq('equipment_id', equipmentId)
          .eq('suggested_by', memberId)
          .neq('status', 'withdrawn')
          .order('created_at', { ascending: false })
          .limit(5)) as { data: MySuggestionRow[] | null; error: Failure | null };
        if (error)
          return { ok: false, error: describeError(error, 'Could not load your suggestions.') };
        return {
          ok: true,
          value: (data ?? []).map((row) => ({
            id: row.id,
            equipmentId: row.equipment_id,
            fields: row.fields,
            status: row.status,
            decisionNote: row.decision_note,
            createdAt: row.created_at,
            decidedAt: row.decided_at,
          })),
        };
      } catch (e) {
        return { ok: false, error: describeThrown(e, 'Could not load your suggestions.') };
      }
    },
    `mine:${equipmentId ?? ''}:${memberId ?? ''}`,
  );
}

interface WaitingRow {
  id: string;
  equipment_id: string;
  manufacturer: string;
  model: string;
  fields: Record<string, unknown>;
  before: Record<string, unknown>;
  now_is: Record<string, unknown> | null;
  note: string;
  suggester_name: string;
  created_at: string;
}

/** Every suggestion waiting for an editor, oldest first. Empty for anybody else. */
export function useWaitingSuggestions(enabled: boolean): Loaded<WaitingSuggestion[]> {
  return useRead(
    async () => {
      try {
        if (!enabled) return { ok: true, value: [] };
        const { data, error } = (await getSupabase().rpc('equipment_suggestions_waiting')) as {
          data: WaitingRow[] | null;
          error: Failure | null;
        };
        if (error)
          return { ok: false, error: describeError(error, 'Could not load the suggestions.') };
        return {
          ok: true,
          value: (data ?? []).map((row) => ({
            id: row.id,
            equipmentId: row.equipment_id,
            manufacturer: row.manufacturer,
            model: row.model,
            fields: row.fields,
            before: row.before,
            nowIs: row.now_is ?? {},
            note: row.note,
            suggesterName: row.suggester_name,
            createdAt: row.created_at,
          })),
        };
      } catch (e) {
        return { ok: false, error: describeThrown(e, 'Could not load the suggestions.') };
      }
    },
    `waiting:${enabled ? 'yes' : 'no'}`,
  );
}

/** A field's value as words, for a suggestion or a version: "(empty)" for nothing. */
export function fieldText(value: unknown): string {
  if (typeof value === 'string') return value.trim() === '' ? '(empty)' : value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return '(empty)';
}

/**
 * The fields that differ between what the form started with and what it
 * holds now, so a save sends only those and history names only those.
 */
export function changedFields(
  before: Partial<Record<string, unknown>>,
  after: Partial<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(after)) {
    const was = before[key] ?? (typeof value === 'string' ? '' : null);
    const now = value ?? (typeof was === 'string' ? '' : null);
    if (was !== now) out[key] = value;
  }
  return out;
}
