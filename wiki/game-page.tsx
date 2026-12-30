import { countsOfActivity } from './counted-sports';
import pages from './data/games.json';
import { GAMES, type Game, type GameSlug } from './games';
import { ItemCards, More, QuadTag, References, Shown, TypeCards } from './guide-cards';
import { type Guide, type Item, inUse, type Picture, type Price, priceText } from './guides';
import { Points, SIGN } from './handcycle-cards';
import { ITEMS, itemsOf } from './items';
import { Find } from './lazy-find';
import { withGuide } from './load-guide';
import { inOrder } from './order';
import { Credit } from './rich-text';
import { Camps, Join, Paying } from './sections';
import { HEADING, LINK, PageLink, WIDTH } from './shell';
import { SportTop } from './sport-top';
import { sportName } from './sports';
import { FirstSteps } from './steps';
import { type VideoLink, Videos } from './video';

const SECTION = 'mt-14 sm:mt-16';
const CARD = 'rounded-2xl border border-line bg-paper p-5 sm:p-6';

interface Reference {
  title: string;
  by?: string;
  url: string;
  about?: string;
  gone?: boolean;
}

/** What data/games.json has of each. The rest is in the guide of the sport it belongs to. */
interface GameData {
  /** What it is played in. With a type, what that type's page says fills in what is not here. */
  chair: {
    heading: string;
    type?: string;
    about?: string;
    points?: readonly string[];
    starting: string;
    price?: Price;
    picture?: Picture;
  };
  /** Types of equipment to show as cards. */
  gear?: readonly string[];
  /** Products: those of some types, with or without a word in their name, or the ones named. */
  models?: {
    /** Where they are not the chairs named above. */
    heading?: string;
    types?: readonly string[];
    only?: string;
    without?: string;
    items?: readonly string[];
  };
  extras?: readonly string[];
  start: readonly string[];
  safety: readonly string[];
  videos: readonly VideoLink[];
  links: readonly Reference[];
  sources: readonly Reference[];
  /** Some who offer it play it standing, and the map can't tell. */
  ask?: boolean;
}
const PAGES: Readonly<Record<GameSlug, GameData>> = pages;

/** Games, as all court sports are. The others are done, not played. */
const PLAYED_ON_ICE: ReadonlySet<GameSlug> = new Set(['sled-hockey', 'wheelchair-curling']);

function modelsOf({ sport }: Game, models: GameData['models']): Item[] {
  if (!models) return [];
  const { types = [], only, without, items } = models;
  if (items) return inOrder(ITEMS.filter(({ slug }) => items.includes(slug)));
  return types
    .flatMap((type) => itemsOf(sport, type))
    .filter(({ slug }) => (!only || slug.includes(only)) && !(without && slug.includes(without)));
}

/** The chair made for it, or what people sit in where it has none. */
function Chair({ game, guide, data }: { game: Game; guide: Guide; data: GameData }) {
  const { heading, type: id, starting, ...own } = data.chair;
  const type = guide.types.find((one) => one.id === id);
  const picture = own.picture ?? type?.picture;
  const price = own.price ?? type?.price;
  const points = own.points ?? type?.pros ?? [];
  return (
    <section id="chair" className={SECTION}>
      <h2 className={HEADING}>{heading}</h2>
      <div
        className={`mt-5 overflow-hidden rounded-3xl border border-line bg-paper ${picture ? 'lg:grid lg:grid-cols-[1fr_27rem]' : ''}`}
      >
        {picture && (
          <figure className="flex flex-col border-line border-b bg-white lg:order-last lg:border-b-0 lg:border-l">
            <Shown picture={picture} sport={game.sport} className="h-60 w-full grow lg:h-80" />
            {picture.from && (
              <figcaption className="p-3 text-[0.9375rem] text-ink2">
                <Credit from={picture.from} page={picture.page} />
              </figcaption>
            )}
          </figure>
        )}
        <div className="p-5 sm:p-8">
          <p className="max-w-[42rem] text-[1.125rem]">{own.about ?? type?.about}</p>
          {price && (
            <p className="mt-4">
              <span className="font-bold text-[1.25rem]">{priceText(price)}</span>
              {price.note && (
                <span className="block text-ink2 first-letter:uppercase">{price.note}</span>
              )}
            </p>
          )}
          {points.length > 0 && (
            <div className="mt-5">
              <Points title="Good to know" points={points} sign={SIGN} />
            </div>
          )}
          <p className="mt-5 rounded-xl bg-tint px-4 py-3">
            <span className="font-bold">Starting out: </span>
            {starting}
          </p>
          {type && !data.gear && (
            <p className="mt-5">
              <PageLink page={`equipment=${game.sport}-${type.id}`} className={LINK}>
                {type.name}: pros, cons and makers
              </PageLink>
            </p>
          )}
        </div>
      </div>
      {data.gear && (
        <TypeCards
          types={guide.types.filter((one) => data.gear?.includes(one.id))}
          sport={game.sport}
        />
      )}
    </section>
  );
}

interface GameProps {
  /** The game's own, for its guide. */
  sport: Game['sport'];
  game: Game;
  day: string;
}

/** One single sport, such as wheelchair basketball: where to play it, in what, and how to begin. */
function GameGuide({ game, day, guide }: GameProps & { guide: Guide }) {
  const { slug, sport, id, activity, name } = game;
  const data = PAGES[slug];
  const said = guide.sports?.find((one) => one.id === id);
  const models = modelsOf(game, data.models);
  const extras = (guide.accessories ?? []).filter((one) => data.extras?.includes(one.id));
  const all = sportName(sport);
  const played = sport === 'court' || PLAYED_ON_ICE.has(slug);
  const others = GAMES.filter((one) => one.sport === sport && one.slug !== slug);
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink
        page={`sport=${sport}`}
        part="#games"
        className={`${LINK} inline-flex min-h-11 items-center`}
      >
        {sport === 'court' ? `All ${all.toLowerCase()}` : all}
      </PageLink>
      <SportTop sport={sport} game={{ name, photo: inUse(sport, `game-${id}`) }}>
        {said?.about} Offered by {countsOfActivity(activity).organizations} organizations worldwide.
      </SportTop>
      <section id="map" className="mt-9 sm:mt-10">
        <h2 className={`${HEADING} mb-4`}>Where to go</h2>
        <Find kind={sport} activity={activity} />
        {data.ask && (
          <p className="mt-3 text-ink2">
            {played
              ? 'Not every group here plays seated. Ask before you go.'
              : 'Not every group here does it seated. Ask before you go.'}
          </p>
        )}
      </section>
      <Chair game={game} guide={guide} data={data} />
      {models.length > 0 && (
        <section id="models" className={SECTION}>
          <h2 className={HEADING}>{data.models?.heading ?? `${data.chair.heading} by model`}</h2>
          <ItemCards items={models} />
        </section>
      )}
      {extras.length > 0 && (
        <section id="extras" className={SECTION}>
          <h2 className={HEADING}>Helpful extras</h2>
          <ul className="mt-5 grid gap-3 md:grid-cols-2">
            {extras.map(({ id, name, about, quad }) => (
              <li key={id} className={CARD}>
                <h3 className="font-bold text-[1.0625rem]">{name}</h3>
                <p>{about}</p>
                <QuadTag quad={quad} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {said && (
        <section id="play" className={SECTION}>
          <h2 className={HEADING}>{played ? 'How to play' : 'How it works'}</h2>
          <div className={`${CARD} mt-5 grid gap-5 sm:grid-cols-2 sm:gap-x-8`}>
            <div>
              <h3 className="font-bold">{played ? 'The game' : 'What you do'}</h3>
              <p>{said.how}</p>
            </div>
            <div>
              <h3 className="font-bold">{played ? 'Who can play' : 'Who can do it'}</h3>
              <p>{said.who}</p>
            </div>
          </div>
        </section>
      )}
      <FirstSteps start={data.start} safety={data.safety} />
      <section id="videos" className={SECTION}>
        <h2 className={HEADING}>{name} videos</h2>
        <Videos videos={data.videos} />
      </section>
      <section id="more" className={SECTION}>
        <h2 className={HEADING}>Learn more</h2>
        <div className={`${CARD} mt-5 py-1 sm:py-1`}>
          <More heading="Guides and organizations">
            <References links={data.links} />
          </More>
          <More heading={`Sources (${data.sources.length})`}>
            <References links={data.sources} />
          </More>
        </div>
      </section>
      <Camps day={day} sport={sport} activity={activity} />
      <Paying day={day} />
      {others.length > 0 && (
        <section className={SECTION}>
          <h2 className={HEADING}>
            {sport === 'court' ? `Other ${all.toLowerCase()}` : `More in ${all.toLowerCase()}`}
          </h2>
          <ul className="mt-4 flex flex-wrap gap-2">
            {others.map((one) => (
              <li key={one.slug}>
                <PageLink
                  page={`sport=${one.slug}`}
                  className="flex min-h-12 items-center rounded-full border border-line bg-paper px-4 font-bold hover:border-emphasis"
                >
                  {one.name}
                </PageLink>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Join />
    </main>
  );
}

const GAME_PAGES = withGuide<GameProps>(GameGuide);

export function GamePage(props: GameProps) {
  const Page = GAME_PAGES[props.sport];
  return Page ? <Page {...props} /> : null;
}
