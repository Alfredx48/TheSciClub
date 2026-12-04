import { useEffect, useState } from 'react';
import { type Bug, type BugStatus, changeKey, parseBug } from './bugs-lib';

/**
 * Admin › Bugs (the owner, 2026-12-04): the bugs members met, the changes that brought each in
 * and fixed it (links to the change log), and how we will catch the next one. The files are
 * admin/bugs/*.md (its README has the format), built into the site.
 */
const FILES = import.meta.glob<string>('./bugs/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const BUGS: Bug[] = Object.entries(FILES)
  .filter(([file]) => !file.endsWith('/README.md'))
  .map(([file, text]) => parseBug(file, text))
  .sort((a, b) => b.found.localeCompare(a.found));

const STATUS: Record<BugStatus, { label: string; className: string }> = {
  open: { label: 'Open', className: 'bg-destructive/10 text-destructive' },
  'fixed, not released': {
    label: 'Fixed, not released yet',
    className: 'bg-gold/25 text-gold-ink',
  },
  fixed: { label: 'Fixed', className: 'bg-tint text-ink2' },
};

export function Bugs() {
  return (
    <div>
      <h2 className="mt-5 mb-2 font-bold font-head text-[1rem] text-ink">Bugs</h2>
      <p className="text-[0.75rem] text-ink2 leading-[1.45]">
        Bugs members ran into: what they saw, the change that brought it in, the fix, and how we
        will catch the next one like it. Written in admin/bugs/ in the repository.
      </p>
      {BUGS.length === 0 ? (
        <p className="py-2 text-[0.8125rem] text-ink2">No bugs written down.</p>
      ) : (
        <ul className="mt-2 space-y-3">
          {BUGS.map((bug) => (
            <BugCard key={bug.file} bug={bug} />
          ))}
        </ul>
      )}
    </div>
  );
}

function BugCard({ bug }: { bug: Bug }) {
  const status = STATUS[bug.status];
  return (
    <li className="rounded-[14px] border border-line bg-paper px-3.5 py-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.75rem] text-ink2">
        <span className={`rounded-full px-2 py-0.5 font-semibold ${status.className}`}>
          {status.label}
        </span>
        <span>
          {bug.surface} · found {day(bug.found)}
        </span>
      </p>
      <h3 className="mt-1.5 font-bold font-head text-[0.9375rem] text-ink leading-[1.35]">
        {bug.title}
      </h3>
      {bug.affects ? (
        <p className="mt-0.5 text-[0.8125rem] text-ink2 leading-[1.45]">Affects {bug.affects}.</p>
      ) : null}
      <Changes label="Brought in by" subjects={bug.introduced} />
      <Changes label="Fixed by" subjects={bug.fixed} />
      {bug.sections.map((section) => (
        <section key={section.heading} className="mt-3">
          <h4 className="font-bold text-[0.8125rem] text-ink">{section.heading}</h4>
          <Lines lines={section.lines} />
        </section>
      ))}
    </li>
  );
}

/** "2026-11-28" as "28 Nov 2026", as the bug's own words write dates. */
function day(iso: string): string {
  const at = new Date(`${iso}T12:00:00`);
  return Number.isNaN(at.getTime())
    ? iso
    : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Paragraphs, and "- " lines as a list. */
function Lines({ lines }: { lines: string[] }) {
  const items = lines.filter((line) => line.startsWith('- '));
  const paragraphs = lines.filter((line) => !line.startsWith('- '));
  return (
    <>
      {paragraphs.map((line) => (
        <p key={line} className="mt-1 text-[0.8125rem] text-ink leading-[1.5]">
          {line}
        </p>
      ))}
      {items.length ? (
        <ul className="mt-1 list-disc space-y-1 pl-5 text-[0.8125rem] text-ink leading-[1.5]">
          {items.map((line) => (
            <li key={line}>
              <Done line={line.slice(2)} />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** "Done:" and "To do:" in bold, so what is still to do stands out. */
function Done({ line }: { line: string }) {
  const lead = /^(Done(?: \([^)]*\))?|To do):\s*/.exec(line);
  if (!lead) return <>{line}</>;
  return (
    <>
      <span className={lead[1]?.startsWith('To do') ? 'font-bold text-gold-ink' : 'font-bold'}>
        {lead[1]}:
      </span>{' '}
      {line.slice(lead[0].length)}
    </>
  );
}

/** Each change as a link to it on the change log (/change/<key>), named by its first line. */
function Changes({ label, subjects }: { label: string; subjects: string[] }) {
  const [keys, setKeys] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all(subjects.map(changeKey)).then((made) => {
      if (live) setKeys(made);
    });
    return () => {
      live = false;
    };
  }, [subjects]);
  if (subjects.length === 0) return null;
  return (
    <div className="mt-2 text-[0.8125rem] leading-[1.45]">
      <p className="font-semibold text-ink2">{label}</p>
      <ul className="mt-0.5 space-y-0.5">
        {subjects.map((subject, i) => (
          <li key={subject}>
            {keys?.[i] ? (
              <a href={`/change/${keys[i]}`} className="text-emphasis underline underline-offset-2">
                {subject}
              </a>
            ) : (
              <span className="text-ink">{subject}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
