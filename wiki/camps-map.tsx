import { Suspense, use, useMemo, useState } from 'react';
import type { Camp } from './camps';
import towns from './data/camp-towns.json';
import { rangeWords } from './dates';
import { WikiMap } from './lazy-map';
import { MapCredit } from './map-credit';
import { Sheet } from './sheet';
import { LINK, OpenContext, PageLink } from './shell';

type Placed = Camp & { latitude: number; longitude: number };

/** By its town: which building it is in is on its page. */
const TOWNS: Readonly<Record<string, { latitude: number; longitude: number }>> = towns;
const nameOf = ({ name }: Placed) => name;
const nothing = () => undefined;

/** Where the camps are. The list below it has every one, which is what a keyboard uses. */
export function CampsMap({ camps }: { camps: readonly Camp[] }) {
  const open = use(OpenContext);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const placed = useMemo(
    () =>
      camps.flatMap((camp) => {
        const town = TOWNS[camp.where];
        return town ? { ...camp, ...town } : [];
      }),
    [camps],
  );
  if (placed.length === 0 || failed) return null;
  const here = placed.filter(({ id }) => picked.includes(id));
  const where = [...new Set(here.map((camp) => camp.where))];
  const left = camps.length - placed.length;
  return (
    <>
      <div className="mt-3 h-[21rem] overflow-hidden rounded-2xl border border-line bg-tint sm:h-[28rem]">
        <Suspense fallback={<p className="p-4 text-ink2">Loading the map…</p>}>
          <WikiMap
            places={placed}
            labelOf={nameOf}
            onView={nothing}
            onPick={(ids) => {
              const [only, more] = ids;
              if (only && !more) open(`camp=${only}`);
              else setPicked(ids);
            }}
            onFail={() => {
              setFailed(true);
            }}
          />
        </Suspense>
      </div>
      <MapCredit />
      {left > 0 && (
        <p className="mt-2 text-[0.9375rem] text-ink2">
          {left === 1 ? '1 has' : `${left} have`} no town yet, and {left === 1 ? 'is' : 'are'} only
          in the list below.
        </p>
      )}
      {here.length > 0 && (
        <Sheet
          title={where.length === 1 && where[0] ? where[0] : `${here.length} camps`}
          onClose={() => {
            setPicked([]);
          }}
        >
          <ul className="divide-y divide-line px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {here.map(({ id, name, host, from, to, only, full }) => (
              <li key={id} className="py-4">
                <PageLink page={`camp=${id}`} className={`${LINK} text-[1.0625rem]`}>
                  {name}
                </PageLink>
                <p className="mt-1">
                  {rangeWords(from, to)}
                  {full && <span className="font-bold"> (full)</span>}
                </p>
                <p className="text-ink2">{host}</p>
                {only && <p className="mt-1 font-bold">{only}</p>}
              </li>
            ))}
          </ul>
        </Sheet>
      )}
    </>
  );
}
