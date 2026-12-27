import { typesOf } from './guides';
import { SPORTS, type SportId } from './sports';

/**
 * The order of equipment in every list (2026-12-24): each maker's together, the makers by name, and
 * a model's versions side by side, such as the Bowhead Ranger 2WD and 4WD. A maker's models go from
 * the cheapest to the dearest. It is worked out from names and prices, as the data is written by
 * scripts and grows.
 */
interface Model {
  slug?: string;
  name: string;
  maker?: string;
  /** Who makes it, where the maker has no page here. */
  madeBy?: string;
  price?: string;
  usd?: number;
  gone?: boolean;
  picture?: unknown;
  pictures?: readonly unknown[];
}

const plain = (words: string) =>
  words
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Said of a maker in some names only: "Bowhead Corp Ranger", "Top End Sports Pro Tennis". */
const COMPANY = ['corp', 'sports', 'usa', 'ab', 'company'];
/** Before the name of a model, for a version of it: "Fat Jeetrike", "Kids Bi-Unique". */
const VERSION = ['carbon', 'electric', 'fat', 'kid', 'kids', 'lil', 'titanium'];

const isSpecial = ({ name }: Model) => plain(name).some((word) => VERSION.includes(word));

const makerOf = ({ maker, madeBy, name }: Model): string =>
  maker ?? (madeBy ? plain(madeBy).join('-') : (plain(name)[0] ?? ''));

/** What a model's versions share: the first word of its name after the maker's, "ranger". */
export function familyOf(model: Model): string {
  const name = model.name
    // The electric version: "E-Force 3" of the Force 3, "eDragonfly", "ATH-FSe".
    .replace(/(^|\s)(?:[eE]-|e(?=[A-Z]))/g, '$1')
    .replace(/([A-Z]{2})e\b/g, '$1');
  const words = plain(name);
  const maker = plain(makerOf(model));
  while (words[0] && (maker.includes(words[0]) || COMPANY.includes(words[0]))) {
    maker.splice(0, maker.indexOf(words[0]) + 1);
    words.shift();
  }
  while (words[0] && VERSION.includes(words[0])) words.shift();
  // "Mountain Trike for Kids" is a Mountain Trike.
  return words[0] === 'for' ? '' : (words[0] ?? '');
}

/** The first amount in its price, in whatever currency: a maker asks in one. */
function amountOf({ usd, price }: Model): number {
  const amount = usd ?? Number(/\d[\d,]*(?:\.\d+)?/.exec(price ?? '')?.[0].replaceAll(',', ''));
  return Number.isNaN(amount) ? Number.POSITIVE_INFINITY : amount;
}

const compare = (a: number, b: number) => (a === b ? 0 : a - b);
const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/**
 * Ordered by maker, then model, then version. Last: makers without any picture, then models no longer
 * made. An older version stays beside the one that replaced it.
 */
export function inOrder<T extends Model>(models: readonly T[]): T[] {
  const known = models.map((model) => {
    const maker = makerOf(model);
    return { model, maker, family: `${maker} ${familyOf(model)}`, amount: amountOf(model) };
  });
  const cheapest = new Map<string, number>();
  const pictured = new Set<string>();
  for (const { model, maker, family, amount } of known) {
    if (model.gone) continue;
    cheapest.set(family, Math.min(amount, cheapest.get(family) ?? Number.POSITIVE_INFINITY));
    if (model.picture ?? model.pictures) pictured.add(maker);
  }
  const from = (family: string) => cheapest.get(family) ?? Number.POSITIVE_INFINITY;
  return known
    .toSorted(
      (a, b) =>
        Number(cheapest.has(b.family)) - Number(cheapest.has(a.family)) ||
        Number(pictured.has(b.maker)) - Number(pictured.has(a.maker)) ||
        byName(a.maker, b.maker) ||
        compare(from(a.family), from(b.family)) ||
        byName(a.family, b.family) ||
        Number(a.model.gone ?? false) - Number(b.model.gone ?? false) ||
        compare(a.amount, b.amount) ||
        Number(isSpecial(a.model)) - Number(isSpecial(b.model)) ||
        byName(a.model.name, b.model.name),
    )
    .map(({ model }) => model);
}

/** One maker's equipment for several sports: by sport and type as the guides have them. */
export function byKind<T extends Model & { sport: SportId; type?: string }>(
  models: readonly T[],
): T[] {
  const sports = SPORTS.map(({ id }) => id);
  const typeAt = ({ sport, type }: T) => {
    const at = typesOf(sport).findIndex(({ id }) => id === type);
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  return inOrder(models).toSorted(
    (a, b) => sports.indexOf(a.sport) - sports.indexOf(b.sport) || compare(typeAt(a), typeAt(b)),
  );
}

/** The others of a list, for one model's page: its own versions, then those that follow it. */
export function othersNear<T extends Model>(model: T, models: readonly T[]): T[] {
  const all = inOrder(models);
  const at = all.indexOf(model);
  const following = [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0))];
  const isVersion = (one: T) =>
    makerOf(one) === makerOf(model) && familyOf(one) === familyOf(model);
  return [
    ...all.filter((one) => one !== model && isVersion(one)),
    ...following.filter((one) => !isVersion(one)),
  ];
}

/** Keeps the order that a list came in, but brings together each maker's, and each model's versions. */
export function together<T extends Model>(models: readonly T[]): T[] {
  // Some name their maker's page and some only begin with its name.
  const brandOf = ({ maker, name }: T) => plain(maker ?? name.replace(/^Other /, ''))[0] ?? '';
  const makers = [...new Set(models.map(brandOf))];
  const families = [...new Set(models.map(familyOf))];
  return models.toSorted(
    (a, b) =>
      makers.indexOf(brandOf(a)) - makers.indexOf(brandOf(b)) ||
      // "Other Tessier sit-skis" after those with a name.
      Number(a.name.startsWith('Other ')) - Number(b.name.startsWith('Other ')) ||
      families.indexOf(familyOf(a)) - families.indexOf(familyOf(b)),
  );
}
