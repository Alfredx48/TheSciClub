/** What form-data.ts reads of the wiki's data. Types of its own, as the build's settings do not know the pages'. */
interface Link {
  name: string;
  link: string;
}

interface Where {
  city?: string;
  region?: string;
  country?: string;
  street?: string;
}

interface Row {
  id: string;
  slug: string;
  name: string;
  website?: string;
}

export interface Page {
  about?: readonly string[];
  address?: string;
  phone?: string;
  email?: string;
  cost?: string;
  hours?: readonly string[];
  offers?: readonly string[];
  cycling?: string;
  social?: readonly Link[];
  links?: readonly Link[];
  sports?: Readonly<
    Record<string, { note?: string; link?: string; about?: readonly string[] } | undefined>
  >;
  equipment?: readonly {
    name: string;
    cycle?: string;
    style?: string;
    maker?: string;
    unsure?: true;
  }[];
}

interface Grant {
  name: string;
  windows?: readonly { opens: string; closes: string }[];
  deadlines?: readonly string[];
  allYear?: boolean;
  when?: string;
  amount?: string;
  decision?: string;
  rules: {
    disability?: string;
    lives?: string;
    age?: string;
    money?: string;
    also?: readonly string[];
  };
  cannot?: readonly string[];
  prepare?: readonly string[];
  covers?: readonly string[];
  not?: readonly string[];
  paid?: string;
  spend?: string;
  again?: string;
  link?: string;
}

interface Camp {
  id: string;
  name: string;
  sports: readonly string[];
  host?: string;
  from?: string;
  to?: string;
  where?: string;
  at?: string;
  cost?: string;
  help?: string;
  only?: string;
  who?: readonly string[];
  plan?: readonly string[];
  apply?: string;
  link?: string;
  page?: string;
  about?: string;
}

interface Files {
  organizations: readonly (Row & {
    places: readonly (Where & { name?: string; sports: readonly string[] })[];
  })[];
  makers: readonly (Row & Where & { makes?: readonly string[] })[];
  'organization-pages': Record<string, Page>;
  'organization-pages-europe': Record<string, Page>;
  /** By the maker's slug. */
  'maker-details': Record<string, Page>;
  items: readonly {
    slug: string;
    name: string;
    sport: string;
    type?: string;
    maker?: string;
    madeBy?: string;
    price?: string;
    link?: string;
    about?: string;
    specs?: Record<string, string>;
  }[];
  grants: readonly {
    id: string;
    name: string;
    about?: string;
    website?: string;
    email?: string;
    phone?: string;
    place?: string;
    tips?: readonly string[];
    grants: readonly Grant[];
  }[];
  camps: {
    camps: readonly Camp[];
    before: readonly { name: string; where?: string; when?: string; link?: string }[];
  };
  [guide: `guides/${string}`]: { types: readonly { id: string; name: string }[] };
}

/** One of wiki/data/, or the camps, which the club's calendar has too. */
export type Read = <Name extends keyof Files>(name: Name) => Files[Name];
/** Its name in form/, without the .json, and what is in it. */
export type FormFile = [name: string, data: unknown];
