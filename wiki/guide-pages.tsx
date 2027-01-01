import { ArrowRight } from 'lucide-react';
import { COUNTED_SPORTS, countsOf, countsOfActivity, equipmentPagesOf } from './counted-sports';
import { Dealers, Sources } from './dealers';
import { Examples } from './examples';
import { TagNote } from './facts';
import { GAMES } from './games';
import {
  ItemCards,
  KEY_FACTS,
  KeyFacts,
  More,
  OtherTypes,
  QuadTag,
  References,
  Shown,
  Types,
} from './guide-cards';
import { type EquipmentType, type Guide, inUse, priceText, typeNamed, typeSlug } from './guides';
import { ProsAndCons } from './handcycle-cards';
import { FromMaker, Where } from './handcycle-pages';
import { ITEMS, itemsOf } from './items';
import { Find } from './lazy-find';
import { LINKED } from './linked';
import { withGuide } from './load-guide';
import { othersNear } from './order';
import { makerOf } from './organization';
import { Photos } from './photos';
import { About, Credit, RichText } from './rich-text';
import { Camps, Join, Paying } from './sections';
import { photosSentOf } from './sent';
import { HEADING, LINK, PageLink, photosIn, suggestForItem, WIDTH } from './shell';
import { SportTop } from './sport-top';
import { type SportId, sportName } from './sports';
import { FirstSteps } from './steps';
import { Videos } from './video';

const TITLE = 'font-bold font-display text-[2.125rem] leading-[1.1] sm:text-[2.875rem]';
const CARD = 'rounded-2xl border border-line bg-paper p-5 sm:p-6';
const SECTION = 'mt-14 sm:mt-16';

function OtherSports({ sport }: { sport: SportId }) {
  return (
    <section className={SECTION}>
      <h2 className={HEADING}>Other sports</h2>
      <ul className="mt-4 flex flex-wrap gap-2">
        {COUNTED_SPORTS.filter(({ id }) => id !== sport).map(({ id, name, icon: Icon }) => (
          <li key={id}>
            <PageLink
              page={`sport=${id}`}
              className="flex min-h-12 items-center gap-2 rounded-full border border-line bg-paper px-4 font-bold hover:border-emphasis"
            >
              <Icon aria-hidden="true" className="h-5 w-5 text-emphasis" />
              {name}
            </PageLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Skiing itself is what that page is about. */
const GAMES_HEADING: Readonly<Partial<Record<SportId, string>>> = {
  court: 'What you can play',
  snow: 'Also on snow',
};

/** The sports a page is about, where it is about several, such as those played on a court. */
function Games({ guide: { id: sport, sports = [] } }: { guide: Guide }) {
  return (
    <section id="games" className="mt-9 sm:mt-10">
      <h2 className={HEADING}>{GAMES_HEADING[sport] ?? 'What you can do'}</h2>
      <ul
        className={`mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 ${sport === 'court' ? '' : 'items-start'}`}
      >
        {sports.map(({ id, name, about, who, how, start }) => {
          const photo = inUse(sport, `game-${id}`);
          const game = GAMES.find((one) => one.sport === sport && one.id === id);
          if (game) {
            const gear = equipmentPagesOf(game.slug);
            return (
              <li key={id}>
                <PageLink
                  page={`sport=${game.slug}`}
                  className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-paper hover:border-emphasis"
                >
                  {photo && <Shown picture={photo} sport={sport} className="h-48 w-full" />}
                  <span className="flex grow flex-col p-4 sm:p-5">
                    <span className="font-bold text-[1.1875rem] text-emphasis leading-snug underline underline-offset-4">
                      {name}
                    </span>
                    <span className="mt-1">{about}</span>
                    <span className="mt-auto pt-3 text-ink2">
                      {countsOfActivity(game.activity).organizations} organizations
                    </span>
                    {gear > 0 && (
                      <span className="text-ink2">
                        {gear} equipment {gear === 1 ? 'page' : 'pages'}
                      </span>
                    )}
                  </span>
                </PageLink>
              </li>
            );
          }
          return (
            <li key={id} className="overflow-hidden rounded-2xl border border-line bg-paper">
              {photo && <Shown picture={photo} sport={sport} className="h-48 w-full" />}
              <div className="px-4 sm:px-5">
                <More heading={name} about={about}>
                  {how && <p>{how}</p>}
                  {who && (
                    <p className="mt-2">
                      <span className="font-bold">Who can play: </span>
                      {who}
                    </p>
                  )}
                  {start && (
                    <p className="mt-2">
                      <span className="font-bold">To start: </span>
                      {start}
                    </p>
                  )}
                </More>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What a sport's page says only when it is asked: how, for whom, and where it is from. */
function LearnMore({ guide }: { guide: Guide }) {
  const { who = [], detail = [], accessories = [], links = [], sources = [] } = guide;
  return (
    <section id="more" className={SECTION}>
      <h2 className={HEADING}>Learn more</h2>
      <div className={`${CARD} mt-5 py-1 sm:py-1`}>
        {who.length > 0 && (
          <More heading="Who can do it, and how">
            <dl className="grid gap-4 sm:grid-cols-2 sm:gap-x-8">
              {who.map(({ who, text }) => (
                <div key={who}>
                  <dt className="font-bold">{who}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </More>
        )}
        {accessories.length > 0 && (
          <More heading="Helpful extras">
            <ul className="grid gap-4 sm:grid-cols-2 sm:gap-x-8">
              {accessories.map(({ id, name, about, url, quad }) => (
                <li key={id}>
                  {url ? (
                    <a href={url} className={LINK}>
                      {name}
                    </a>
                  ) : (
                    <span className="font-bold">{name}</span>
                  )}
                  <span className="block">{about}</span>
                  <QuadTag quad={quad} />
                </li>
              ))}
            </ul>
          </More>
        )}
        {detail.map(({ heading, text }) => (
          <More key={heading} heading={heading}>
            <RichText text={text} photos={[]} />
          </More>
        ))}
        {links.length > 0 && (
          <More heading="Guides and organizations">
            <References links={links} />
          </More>
        )}
        {sources.length > 0 && (
          <More heading={`Sources (${sources.length})`}>
            <References links={sources} />
          </More>
        )}
      </div>
    </section>
  );
}

interface SportGuideProps {
  sport: SportId;
  day: string;
}

/** One sport: its types of equipment, how to begin, camps, and where to go. */
function SportGuide({ sport, day, guide }: SportGuideProps & { guide: Guide }) {
  const { lead, typesHeading, typesIntro, start, safety } = guide.page;
  const others = itemsOf(sport, null);
  const priced = guide.types.some(({ price }) => price);
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink page="" part="#sports" className={`${LINK} inline-flex min-h-11 items-center`}>
        All sports
      </PageLink>
      <SportTop sport={sport}>
        {lead} Offered by {countsOf(sport).organizations} organizations.
      </SportTop>
      <section id="map" className="mt-9 sm:mt-10">
        <h2 className={`${HEADING} mb-4`}>Where to go</h2>
        <Find kind={sport} />
      </section>
      {guide.sports && <Games guide={guide} />}
      <section id="types" className={SECTION}>
        <h2 className={HEADING}>{typesHeading}</h2>
        {typesIntro && <p className="mt-2 max-w-[42rem] text-[1.0625rem]">{typesIntro}</p>}
        <Types guide={guide} />
        {others.length > 0 && (
          <>
            <h3 className="mt-8 font-bold font-display text-[1.375rem] leading-snug">
              Other {sportName(sport).toLowerCase()} equipment
            </h3>
            <ItemCards items={others} />
          </>
        )}
        {priced && (
          <p className="mt-4 max-w-[46rem] text-ink2">
            Prices are new, before options. Ask before you buy.
          </p>
        )}
        <TagNote
          quad={guide.types.some(
            ({ quad }) =>
              quad?.ok === 'yes' || quad?.ok === 'with adaptations' || quad?.ok === 'with help',
          )}
        />
      </section>
      <FirstSteps start={start} safety={safety} />
      {guide.videos && guide.videos.length > 0 && (
        <section id="videos" className={SECTION}>
          <h2 className={HEADING}>{sportName(sport)} videos</h2>
          <Videos videos={guide.videos} />
        </section>
      )}
      <LearnMore guide={guide} />
      <Camps day={day} sport={sport} />
      <Paying day={day} />
      <OtherSports sport={sport} />
      <Join />
    </main>
  );
}

interface TypeProps {
  sport: SportId;
  type: string;
  day: string;
}

/** The type's own picture, or one of a product of that type. */
const pictureOf = ({ id, picture }: EquipmentType, sport: SportId) =>
  inUse(sport, id) ?? picture ?? itemsOf(sport, id).find(({ pictures }) => pictures)?.pictures?.[0];

/** One type: what is good and bad about it, what it costs, its models and who makes them. */
function TypeGuide({ sport, type: wanted, guide, day }: TypeProps & { guide: Guide }) {
  const type = guide.types.find(({ id }) => id === wanted) ?? guide.types[0];
  if (!type) return null;
  const { id, name, about, price, suits, quad, detail, examples = [], sources = [] } = type;
  const items = itemsOf(sport, id);
  const picture = pictureOf(type, sport);
  const games = GAMES.filter((one) => one.sport === sport && one.types.some((is) => is === id));
  const makers = [...new Set(items.map(({ maker }) => maker))].flatMap(
    (slug) => makerOf(slug) ?? [],
  );
  const all = LINKED[type.at ?? ''];
  const photos = [
    ...photosSentOf(`item-${typeSlug(sport, id)}`),
    ...(type.photos ?? []).map(({ src, from, page, alt }) => ({
      src,
      from,
      page,
      description: alt,
    })),
  ];
  const from = (guide.sources ?? []).filter((source) => sources.includes(source.id));
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <PageLink
        page={`sport=${sport}`}
        part="#types"
        className={`${LINK} inline-flex min-h-11 items-center`}
      >
        {sportName(sport)}
      </PageLink>
      <div className="mt-1 overflow-hidden rounded-3xl border border-line bg-paper lg:grid lg:grid-cols-[1fr_27rem]">
        <figure className="flex flex-col border-line border-b bg-white lg:order-last lg:border-b-0 lg:border-l">
          <Shown picture={picture} sport={sport} className="h-60 w-full grow lg:h-80" />
          {picture?.from && (
            <figcaption className="p-3 text-[0.9375rem] text-ink2">
              <Credit from={picture.from} page={picture.page} />
            </figcaption>
          )}
        </figure>
        <div className="p-5 sm:p-8">
          <h1 className={`${TITLE} text-emphasis`}>{name}</h1>
          <p className="mt-3 max-w-[42rem] text-[1.125rem]">{about}</p>
          {price && (
            <p className="mt-4">
              <span className="font-bold text-[1.25rem]">{priceText(price)}</span>
              {price.note && (
                <span className="block text-ink2 first-letter:uppercase">{price.note}</span>
              )}
            </p>
          )}
          <div className="mt-5">
            <ProsAndCons style={type} />
          </div>
          {suits && (
            <p className="mt-5">
              <span className="font-bold">Who it suits: </span>
              {suits}
            </p>
          )}
          {quad && quad.ok !== 'unclear' && (quad.how ?? quad.ok !== 'no') && (
            <div className="mt-4">
              <QuadTag quad={quad} explain={!quad.how} />
              {quad.how && <p className="mt-1">{quad.how}</p>}
            </div>
          )}
        </div>
      </div>
      {detail && (
        <section className={SECTION}>
          <h2 className={HEADING}>How it works</h2>
          <RichText text={detail} photos={[]} />
        </section>
      )}
      {photos.length > 0 && (
        <div className="mt-10 max-w-[56rem]">
          <Photos photos={photos} add={photosIn(suggestForItem(type.name))} />
        </div>
      )}
      {type.videos && (
        <section className={SECTION}>
          <h2 className={HEADING}>Videos</h2>
          <Videos videos={type.videos} />
        </section>
      )}
      {all && (
        <section className={SECTION}>
          <h2 className={HEADING}>Where to try one</h2>
          <p className="mt-3">
            <PageLink page={`org=${all.slug}`} className={LINK}>
              {all.name}: a map of {all.places} places that have one
            </PageLink>
          </p>
        </section>
      )}
      {items.length > 0 ? (
        <section id="models" className={SECTION}>
          <h2 className={HEADING}>{items.length === 1 ? 'The model' : `${items.length} models`}</h2>
          <ItemCards items={items} />
        </section>
      ) : (
        examples.length > 0 && (
          <section id="models" className={SECTION}>
            <h2 className={HEADING}>Examples</h2>
            <Examples examples={examples} sport={sport} />
          </section>
        )
      )}
      {guide.types.length > 1 && (
        <section className={SECTION}>
          <h2 className={HEADING}>
            {guide.page.typesHeading.startsWith('Different ')
              ? guide.page.typesHeading.replace('Different ', 'Other ')
              : 'Other equipment'}
          </h2>
          <OtherTypes guide={guide} except={id} />
        </section>
      )}
      {makers.length > 0 && (
        <Where title={`${type.name}: makers`} riding={[]} makers={makers} makersOnly />
      )}
      <ul className="mt-8 grid gap-2">
        {games.map((game) => (
          <li key={game.slug}>
            <PageLink page={`sport=${game.slug}`} part="#map" className={LINK}>
              See where to try {game.name.toLowerCase()}
            </PageLink>
          </li>
        ))}
        {games.length === 0 && (
          <li>
            <PageLink page={`sport=${sport}`} part="#map" className={LINK}>
              See where to try {sportName(sport).toLowerCase()}
            </PageLink>
          </li>
        )}
      </ul>
      <Paying day={day} />
      {from.length > 0 && (
        <section className={SECTION}>
          <div className={`${CARD} py-1 sm:py-1`}>
            <More heading={`Sources (${from.length})`}>
              <References links={from} />
            </More>
          </div>
        </section>
      )}
      <Join />
    </main>
  );
}

/** One product: what it is, what it costs, who makes it, and others like it. */
export function ItemPage({ slug, day }: { slug: string; day: string }) {
  const item = ITEMS.find((one) => one.slug === slug);
  if (!item) return null;
  const { name, about, price, checked, quad, specs = {}, link, pictures = [], sport, type } = item;
  const { gone, madeBy, note, videos = [], dealers = [], sources = [] } = item;
  const kind = typeNamed(typeSlug(sport, type ?? ''));
  const maker = makerOf(item.maker);
  const others = othersNear(item, itemsOf(sport, type ?? null));
  const [first, ...rest] = pictures;
  const photos = [
    ...photosSentOf(`item-${slug}`),
    ...rest.map(({ alt, ...one }) => ({ ...one, description: alt })),
  ];
  const facts = Object.entries(specs).filter(([what]) => !KEY_FACTS.some((one) => one === what));
  return (
    <main className={`${WIDTH} pt-4 pb-14`}>
      <nav aria-label="Back" className="flex flex-wrap gap-x-5">
        <PageLink page={`sport=${sport}`} className={`${LINK} inline-flex min-h-11 items-center`}>
          All {sportName(sport).toLowerCase()}
        </PageLink>
        {kind && (
          <PageLink
            page={`equipment=${kind.slug}`}
            className={`${LINK} inline-flex min-h-11 items-center`}
          >
            {kind.name}
          </PageLink>
        )}
      </nav>
      <div className="mt-1 overflow-hidden rounded-3xl border border-line bg-paper lg:grid lg:grid-cols-2">
        <figure className="flex flex-col bg-white">
          <Shown picture={first} sport={sport} className="h-64 w-full grow sm:h-80 lg:min-h-96" />
          {first?.from && (
            <figcaption className="p-3 text-[0.9375rem] text-ink2">
              <Credit from={first.from} page={first.page} />
            </figcaption>
          )}
        </figure>
        <div className="border-line border-t p-5 sm:p-8 lg:border-t-0 lg:border-l">
          <h1 className={`${TITLE} text-emphasis`}>{name}</h1>
          {maker && (
            <p className="mt-2">
              Made by{' '}
              <PageLink page={`maker=${maker.slug}`} className={LINK}>
                {maker.name}
              </PageLink>
            </p>
          )}
          {!maker && madeBy && <p className="mt-2">Made by {madeBy}</p>}
          {gone && <p className="mt-4 font-bold text-[1.25rem]">No longer made</p>}
          {price && !gone && (
            <p className="mt-4">
              <span className="font-bold text-[1.25rem]">{price}</span>
              {checked && <span className="block text-ink2">Price checked in {checked}</span>}
            </p>
          )}
          <KeyFacts specs={specs} />
          <div className="mt-3">
            <QuadTag quad={quad} explain />
          </div>
          {note && <p className="mt-4 rounded-xl bg-tint px-4 py-3">{note}</p>}
          <About of={`item-${item.slug}`} words={about} className="mt-4" />
          <div className="mt-5 flex flex-wrap gap-3">
            {link && (
              <a
                href={link}
                className="flex min-h-12 items-center gap-2 rounded-full bg-gold px-6 font-bold text-on-gold hover:bg-gold-hi"
              >
                Where it is sold
                <ArrowRight aria-hidden="true" className="h-5 w-5" />
              </a>
            )}
            <a
              href={suggestForItem(name)}
              className="flex min-h-12 items-center rounded-full border-2 border-emphasis px-5 font-bold text-emphasis hover:bg-tint"
            >
              Add photos or details
            </a>
          </div>
        </div>
      </div>
      {photos.length > 0 && (
        <div className="mt-8 max-w-[56rem]">
          <Photos photos={photos} most={4} add={photosIn(suggestForItem(name))} />
        </div>
      )}
      {facts.length > 0 && (
        <section className={SECTION}>
          <h2 className={HEADING}>Details</h2>
          <dl className={`${CARD} mt-5 grid gap-x-10 py-2 sm:py-2 lg:grid-cols-2`}>
            {facts.map(([what, value]) => (
              <div
                key={what}
                className="border-line border-b py-3 last:border-b-0 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4"
              >
                <dt className="font-bold">{what}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <Sources sources={sources} />
        </section>
      )}
      {videos.length > 0 && (
        <section className={SECTION}>
          <h2 className={HEADING}>Videos</h2>
          <Videos videos={videos} />
        </section>
      )}
      {dealers.length > 0 && <Dealers dealers={dealers} />}
      {others.length > 0 && (
        <section className={SECTION}>
          <h2 className={HEADING}>
            {kind
              ? `${kind.name}: other models`
              : `Other ${sportName(sport).toLowerCase()} equipment`}
          </h2>
          <ItemCards items={others.slice(0, 6)} />
        </section>
      )}
      {maker && <FromMaker maker={maker} except={slug} />}
      <Paying day={day} />
      <Join />
    </main>
  );
}

const SPORT_PAGES = withGuide<SportGuideProps>(SportGuide);
const TYPE_PAGES = withGuide<TypeProps>(TypeGuide);

export function GuidePage(props: SportGuideProps) {
  const Page = SPORT_PAGES[props.sport];
  return Page ? <Page {...props} /> : null;
}

export function TypePage(props: TypeProps) {
  const Page = TYPE_PAGES[props.sport];
  return Page ? <Page {...props} /> : null;
}
