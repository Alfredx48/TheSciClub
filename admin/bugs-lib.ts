/**
 * Admin › Bugs (the owner, 2026-12-04: "add a bugs section and note down this iPhone photo
 * picker bug. Point to the changelog entry that introduced it and how we will catch similar
 * bugs in the future"). Each bug is a file in admin/bugs/ (its README has the format), read
 * into the admin site's build, like the change log's entries.
 */

export type BugStatus = 'open' | 'fixed, not released' | 'fixed';

export interface Bug {
  file: string;
  title: string;
  status: BugStatus;
  surface: string;
  found: string;
  /** Which versions members met it in: "iPhone app 1.6.1". */
  affects: string;
  /** The first lines of the commits that brought it, as the change log names them. */
  introduced: string[];
  fixed: string[];
  /** "## Heading" and the lines under it, in order. */
  sections: { heading: string; lines: string[] }[];
}

const STATUSES: BugStatus[] = ['open', 'fixed, not released', 'fixed'];

/** One bug's file: front matter between --- lines, then ## sections. */
export function parseBug(file: string, text: string): Bug {
  const [, head = '', body = ''] = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text) ?? [];
  const fields = new Map<string, string[]>();
  let list: string | null = null;
  for (const line of head.split('\n')) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && list) {
      fields.get(list)?.push(unquote(item[1] ?? ''));
      continue;
    }
    const field = /^(\w+):\s*(.*)$/.exec(line);
    if (!field) continue;
    const [, name = '', value = ''] = field;
    list = value === '' ? name : null;
    fields.set(name, value === '' ? [] : [unquote(value)]);
  }
  const one = (name: string) => fields.get(name)?.[0] ?? '';
  const status = one('status') as BugStatus;

  const sections: Bug['sections'] = [];
  for (const line of body.split('\n')) {
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading) sections.push({ heading: heading[1] ?? '', lines: [] });
    else if (line.trim() && sections.length) sections.at(-1)?.lines.push(line.trim());
  }
  return {
    file,
    title: one('title'),
    status: STATUSES.includes(status) ? status : 'open',
    surface: one('surface'),
    found: one('found'),
    affects: one('affects'),
    introduced: fields.get('introduced') ?? [],
    fixed: fields.get('fixed') ?? [],
    sections,
  };
}

function unquote(value: string): string {
  return value.trim().replace(/^"(.*)"$/, '$1');
}

/**
 * The change log's key for a commit's first line (admin/changes.mjs: the first twelve hex
 * digits of its SHA-1), so a bug links to admin.thesciclub.com/change/<key>.
 */
export async function changeKey(subject: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(subject));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 12);
}
