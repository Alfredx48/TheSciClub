import type { FormFile, Page, Read } from './form-data-types.ts';

/**
 * What the form for updates (/update, whose code is in ablebodied.org's repository) fills in: written
 * with every build of the wiki, so that it knows whatever the wiki has. The fields are the form's.
 *
 *   form/organizations.json      every organization and maker: [id, name, town], to choose from
 *   form/organizations-<n>.json  all that is filled in, by id, for ids that leave n when divided by PARTS
 *   form/listings.json           grants, camps and equipment
 */
export const PARTS = 50;

type Values = Record<string, string | boolean>;

const lines = (items: readonly string[] = []) => items.join('\n');
/** Without the fields that say nothing. */
const some = (fields: Record<string, string | boolean | undefined>): Values =>
  Object.fromEntries(
    Object.entries(fields).filter((field): field is [string, string | boolean] => !!field[1]),
  );
const townOf = ({ city, region, country }: { city?: string; region?: string; country?: string }) =>
  [city, region, country === 'USA' ? '' : country].filter(Boolean).join(', ');

/** Equipment is listed for the whole organization, and the form asks by sport. */
function sportOf(name: string, known: ReadonlyMap<string, string>, sports: readonly string[]) {
  const likely = [
    known.get(name),
    /beach/i.test(name) ? 'beach' : /ski|tessier|snow/i.test(name) ? 'snow' : 'trails',
    sports.length === 1 ? sports[0] : undefined,
  ];
  return likely.find((sport) => sport !== undefined && sports.includes(sport));
}

function organizationsOf(read: Read) {
  const madeBy = new Map(read('makers').map(({ slug, makes }) => [slug, makes]));
  const pages: Record<string, Page | undefined> = {
    ...read('organization-pages'),
    ...read('organization-pages-europe'),
  };
  const ofMakers = read('maker-details');
  const equipment = new Map(read('items').map(({ name, sport }) => [name, sport]));
  const makers = read('makers').map((maker) => ({
    ...maker,
    address: `/maker/${maker.slug}`,
    places: [{ ...maker, name: undefined, sports: [] }],
  }));
  const organizations = read('organizations').map((one) => ({
    ...one,
    address: `/org/${one.slug}`,
    makes: undefined,
  }));
  return [...organizations, ...makers].map(
    ({ id, slug, name, website, address, makes, places }) => {
      const page: Page = pages[id] ?? ofMakers[slug] ?? {};
      const sports = [...new Set(places.flatMap((place) => place.sports))];
      const others = sports.filter((sport) => sport !== 'cycling');
      // The town, unless it has several and none is its own.
      const at = places.length === 1 || !places[0]?.name ? places[0] : undefined;
      const have = (page.equipment ?? []).filter(({ unsure }) => !unsure);
      // As isForCycling in organization-pages.ts, which shows the same under cycling.
      const cycles = sports.includes('cycling')
        ? have.filter(
            ({ cycle, style, maker }) =>
              cycle ?? style ?? (!maker || madeBy.get(maker)?.includes('Handcycles')),
          )
        : [];
      const bySport = Object.fromEntries(
        others.flatMap((sport) => {
          const said = page.sports?.[sport];
          const names = have
            .filter(
              (one) =>
                !one.cycle &&
                !cycles.includes(one) &&
                sportOf(one.name, equipment, others) === sport,
            )
            .map((one) => one.name);
          return [
            [`${sport}-equipment`, names.join(', ')],
            [`${sport}-link`, said?.link],
            [`${sport}-notes`, said?.about ? lines(said.about) : said?.note],
          ];
        }),
      );
      const offers = (what: string) => page.offers?.includes(what);
      return {
        id,
        name,
        town: at ? townOf(at) : '',
        address,
        sports,
        handcycles: have.flatMap(({ cycle }) => cycle ?? []),
        // By the names on its page, which its photos are sent with.
        cycles: cycles.map((one) => [one.name, one.cycle ?? '']),
        values: some({
          name,
          type: makes
            ? makes.includes('Handcycles')
              ? 'Handcycle maker'
              : 'Maker of other adaptive equipment'
            : sports.includes('cycling')
              ? 'Handcycling program'
              : 'Other adaptive program or place',
          website,
          phone: page.phone,
          publicEmail: page.email,
          calendar: page.links?.find((link) => link.name === 'Events calendar')?.link,
          street: at?.street ?? page.address,
          city: at?.city,
          region: at?.region,
          country: at?.country,
          prices: page.cost,
          hours: lines(page.hours),
          social: lines(page.social?.map(({ link }) => link)),
          page: page.cycling,
          description: page.about?.join('\n\n'),
          lessons: offers('Handcycling lessons'),
          rentals: offers('Handcycles to borrow or rent'),
          events: offers('Handcycling events'),
          sells: offers('Handcycles for sale'),
          ...bySport,
        }),
      };
    },
  );
}

const day = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

const grantsOf = (read: Read) =>
  read('grants').map(({ id, name, about, website, email, phone, place, tips, grants }) => ({
    id,
    values: some({
      name,
      description: about,
      website,
      publicEmail: email,
      phone,
      place,
      tips: lines(tips),
    }),
    grants: grants.map((grant) =>
      some({
        name: grant.name,
        amount: grant.amount,
        dates: lines([
          ...(grant.windows ?? []).map(({ opens, closes }) => `${day(opens)} to ${day(closes)}`),
          ...(grant.deadlines ?? []).map((last) => `By ${day(last)}`),
          ...(grant.allYear ? ['Open all year'] : []),
          ...(grant.when ? [grant.when] : []),
        ]),
        decision: grant.decision,
        disability: grant.rules.disability,
        lives: grant.rules.lives,
        age: grant.rules.age,
        money: grant.rules.money,
        also: lines(grant.rules.also),
        cannot: lines(grant.cannot),
        prepare: lines(grant.prepare),
        covers: lines(grant.covers),
        not: lines(grant.not),
        paid: grant.paid,
        spend: grant.spend,
        again: grant.again,
        link: grant.link,
      }),
    ),
  }));

/** "1495.0" came from a spreadsheet. */
const money = (cost = '') =>
  /^\d+(\.\d+)?$/.test(cost) ? `$${Number(cost).toLocaleString('en-US')}` : cost;
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function campsOf(read: Read) {
  const { camps, before } = read('camps');
  return [
    ...camps.map(({ id, sports, cost, only, who, plan, about, ...camp }) => ({
      id,
      values: some({
        name: camp.name,
        host: camp.host,
        from: camp.from,
        to: camp.to,
        where: camp.where,
        at: camp.at,
        // Their ids: the form has the names.
        sports: sports.join(', '),
        cost: money(cost),
        help: camp.help,
        who: lines([...(only ? [only] : []), ...(who ?? [])]),
        plan: lines(plan),
        apply: camp.apply,
        link: camp.link,
        page: camp.page,
        description: about,
      }),
    })),
    // Held before, with no new dates.
    ...before.map(({ name, where, when, link }) => ({
      id: `before-${slugOf(name)}`,
      before: when,
      values: some({ name, where, link }),
    })),
  ];
}

function itemsOf(read: Read) {
  const makers = new Map(read('makers').map(({ slug, name }) => [slug, name]));
  const kindOf = (sport: string, type?: string) =>
    read(`guides/${sport}`).types.find(({ id }) => id === type)?.name;
  return read('items').map((item) => {
    const { Weight: weight, 'Max rider weight': maxRider, ...specs } = item.specs ?? {};
    return {
      id: item.slug,
      values: some({
        name: item.name,
        maker: makers.get(item.maker ?? '') ?? item.madeBy,
        sport: item.sport,
        kind: kindOf(item.sport, item.type),
        price: item.price,
        weight,
        maxRider,
        specs: lines(Object.entries(specs).map(([name, value]) => `${name}: ${value}`)),
        website: item.link,
        description: item.about,
      }),
    };
  });
}

export function formFiles(read: Read): FormFile[] {
  const organizations = organizationsOf(read);
  const parts = Array.from({ length: PARTS }, (): Record<string, unknown> => ({}));
  for (const { id, name: _, town: __, ...rest } of organizations) {
    const part = parts[Number(id.replace(/\D/g, '')) % PARTS];
    if (part) part[id] = rest;
  }
  return [
    ['organizations', organizations.map(({ id, name, town }) => [id, name, town])],
    ...parts.map((part, n): FormFile => [`organizations-${n}`, part]),
    ['listings', { grants: grantsOf(read), camps: campsOf(read), items: itemsOf(read) }],
  ];
}
