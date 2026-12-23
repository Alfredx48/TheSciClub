import { X } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { type Picked, toggle } from './compare';
import { KEY_FACTS, Shown } from './guide-cards';
import { typesOf } from './guides';
import { Picture } from './handcycle-cards';
import { handcycleOf, styleOf } from './handcycles';
import { ITEMS } from './items';
import { makerOf, pageOf } from './organizations';
import { LINK, PageLink } from './shell';

const E_ASSIST = {
  yes: 'Yes',
  option: 'Optional',
  no: 'No',
  motor: 'Needs its motor to move, no crank',
  gravity: 'No motor or crank, rolls downhill',
};

/** One column: whatever it is, in the same shape. */
interface Column {
  id: Picked;
  name: string;
  picture: ReactNode;
  price: string;
  maker: string | undefined;
  /** Its maker's page, where it has one. */
  makerPage?: `maker=${string}` | `org=${string}` | undefined;
  type: string | undefined;
  facts: Readonly<Record<string, string>>;
}

const pageAt = (slug: string) => {
  const maker = makerOf(slug);
  return maker ? pageOf(maker) : undefined;
};

function columnOf(id: Picked): Column | null {
  const [kind, slug = ''] = id.split('=');
  if (kind === 'handcycle') {
    const cycle = handcycleOf(slug);
    if (!cycle) return null;
    const { name, price, maker, style, eAssist, quad, specs = {} } = cycle;
    return {
      id,
      name,
      picture: <Picture handcycle={cycle} className="h-24 w-full sm:h-32" />,
      price: price ?? 'Ask for a quote',
      maker: makerOf(maker)?.name,
      makerPage: pageAt(maker),
      type: styleOf(style).name,
      facts: {
        ...specs,
        ...(eAssist ? { 'E-assist': E_ASSIST[eAssist] } : {}),
        'Quad controls or grips': quad ? 'Yes' : 'Not known',
      },
    };
  }
  const item = ITEMS.find((one) => one.slug === slug);
  if (!item) return null;
  const { name, price, maker, madeBy, sport, type, quad, gone, specs = {}, pictures } = item;
  return {
    id,
    name,
    picture: <Shown picture={pictures?.[0]} sport={sport} className="h-24 w-full sm:h-32" />,
    price: gone ? 'No longer made' : (price ?? 'Ask for a quote'),
    maker: makerOf(maker)?.name ?? madeBy,
    makerPage: pageAt(maker),
    type: typesOf(sport).find(({ id: one }) => one === type)?.name,
    facts: { ...specs, ...(quad ? { 'Quad controls or grips': 'Yes' } : {}) },
  };
}

/** What is picked, side by side: price and size first, then whatever any of them tells. */
export function CompareTable({
  picked,
  onClose,
}: {
  picked: readonly Picked[];
  onClose: () => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = box.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const columns = picked.flatMap((id) => columnOf(id) ?? []);
  // Weight and size first, then the rest in the order they first come.
  const rest = [...new Set(columns.flatMap(({ facts }) => Object.keys(facts)))].filter(
    (what) => !KEY_FACTS.some((one) => one === what),
  );
  const rows: [string, (column: Column) => ReactNode][] = [
    ['Price', ({ price }) => <span className="font-bold">{price}</span>],
    [
      'Made by',
      ({ maker, makerPage }) =>
        makerPage ? (
          <PageLink page={makerPage} className={LINK}>
            {maker?.replace(/\.(?=\w)/g, '\u200b.')}
          </PageLink>
        ) : (
          (maker ?? '—')
        ),
    ],
    ['Type', ({ type }) => type ?? '—'],
    // A row nobody's figure is known for says nothing.
    ...[...KEY_FACTS, ...rest]
      .filter((what) => columns.some(({ facts }) => facts[what]))
      .map(
        (what) =>
          [what, ({ facts }: Column) => facts[what] ?? '—'] as [string, (c: Column) => ReactNode],
      ),
  ];
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a dialog has Escape and a Close button.
    <dialog
      ref={box}
      aria-labelledby="compare"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === box.current) box.current.close();
      }}
      className="m-auto h-dvh max-h-none w-full max-w-none overflow-auto bg-paper p-0 text-ink backdrop:bg-black/40 sm:h-auto sm:max-h-[90dvh] sm:max-w-[68rem] sm:rounded-3xl"
    >
      <div className="sticky top-0 left-0 z-20 flex items-center justify-between gap-3 border-line border-b bg-paper py-2 pt-[max(0.5rem,env(safe-area-inset-top))] pr-2 pl-5">
        <h2 id="compare" className="font-bold text-[1.1875rem]">
          Compare side by side
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => box.current?.close()}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-tint hover:bg-line"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <table className="w-full min-w-max border-collapse text-left">
        <thead>
          <tr>
            <td className="sticky left-0 z-10 w-24 bg-paper sm:w-32" />
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className="w-36 min-w-36 max-w-36 border-line border-l p-2 align-top font-normal [overflow-wrap:anywhere] sm:w-52 sm:min-w-52 sm:max-w-52 sm:p-3"
              >
                <div className="overflow-hidden rounded-xl border border-line">
                  {column.picture}
                </div>
                <PageLink
                  page={column.id}
                  className={`${LINK} mt-2 block font-bold leading-snug`}
                >
                  {column.name.replace(/\.(?=\w)/g, '\u200b.')}
                </PageLink>
                <button
                  type="button"
                  onClick={() => {
                    toggle(column.id);
                  }}
                  className="mt-1 min-h-11 font-bold text-ink2 underline underline-offset-2"
                >
                  Remove
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([what, show]) => (
            <tr key={what} className="border-line border-t">
              <th
                scope="row"
                className="sticky left-0 z-10 w-24 bg-tint p-2 align-top font-bold text-[0.9375rem] sm:w-32 sm:p-3"
              >
                {what}
              </th>
              {columns.map((column) => (
                <td
                  key={column.id}
                  className="max-w-36 border-line border-l p-2 align-top [overflow-wrap:anywhere] sm:max-w-52 sm:p-3"
                >
                  {show(column)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </dialog>
  );
}
