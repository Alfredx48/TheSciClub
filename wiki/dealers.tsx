import { type Dealer, inDollars } from './handcycles';
import { HEADING, LINK } from './shell';

/** Who sells it in the United States, and for how much. */
export function Dealers({ dealers }: { dealers: readonly Dealer[] }) {
  const checked = dealers.find((one) => one.checked)?.checked;
  return (
    <section className="mt-14 sm:mt-16">
      <h2 className={HEADING}>Where to buy</h2>
      <ul className="mt-5 max-w-[44rem] rounded-2xl border border-line bg-paper px-4 sm:px-6">
        {dealers.map(({ seller, product, usd, url }) => (
          <li
            key={url}
            className="flex items-center justify-between gap-5 border-line border-b py-2 last:border-b-0"
          >
            <div>
              <a href={url} className={`${LINK} inline-flex min-h-11 items-center`}>
                {seller}
              </a>
              {product && <p className="pb-2 text-ink2">{product}</p>}
            </div>
            <span className={usd ? 'font-bold text-[1.125rem]' : 'text-ink2'}>
              {usd ? inDollars(usd) : 'Ask for a price'}
            </span>
          </li>
        ))}
      </ul>
      {checked && (
        <p className="mt-3 text-ink2">
          Checked in {checked}, before options and shipping. Ask before you buy.
        </p>
      )}
    </section>
  );
}

/** A page's address as people would say it: the site, and whether it is a document there. */
const inShort = (url: string) => {
  const { hostname, pathname } = new URL(url);
  const site = hostname.replace(/^www\./, '');
  return pathname.toLowerCase().endsWith('.pdf') ? `a PDF on ${site}` : site;
};

/** The pages figures were read on. */
export function Sources({ sources }: { sources: readonly string[] }) {
  if (sources.length === 0) return null;
  return (
    <p className="mt-3 text-ink2">
      Figures from{' '}
      {sources.map((url, n) => (
        <span key={url}>
          {n > 0 && ', '}
          <a href={url} className="underline underline-offset-2 [overflow-wrap:anywhere]">
            {inShort(url)}
          </a>
        </span>
      ))}
    </p>
  );
}
