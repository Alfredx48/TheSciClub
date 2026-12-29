// The organizations' pages made from the public wiki (public/organization-pages/), as SQL for the
// table the app edits them in (20261229213000). Until the wiki reads that table too, this is how
// the wiki's content gets there.
//
//   node scripts/organization-pages-sql.mjs <an empty folder>
//
// Writes a few files of about 100 KB, to run in any order. Safe to run again: a page somebody has
// edited in the app stays as it is. An organization is found by its name, as in
// src/lib/organization-page.ts; a page whose organization is not there is left out.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LARGEST = 100_000;
const from = join(import.meta.dirname, '..', 'public', 'organization-pages');
const to = process.argv[2];
if (!to) throw new Error('Say which folder to write to.');
mkdirSync(to, { recursive: true });

const quoted = (text) => `'${text.replaceAll("'", "''")}'`;
const files = [[]];
let size = 0;
for (const name of readdirSync(from).sort()) {
  const page = JSON.stringify(JSON.parse(readFileSync(join(from, name), 'utf8')));
  if (size > 0 && size + page.length > LARGEST) {
    files.push([]);
    size = 0;
  }
  size += page.length;
  files.at(-1).push(`(${quoted(name.replace(/\.json$/, ''))}, ${quoted(page)})`);
}

for (const [i, rows] of files.entries()) {
  writeFileSync(
    join(to, `pages-${i + 1}.sql`),
    `insert into public.organization_pages as p (organization_id, page)
select o.id, w.page::jsonb
  from (values
${rows.join(',\n')}
  ) as w(key, page)
  join public.organizations o on o.removed_at is null and w.key =
    trim(both '-' from regexp_replace(normalize(lower(o.name), nfkd), '[^a-z0-9]+', '-', 'g'))
on conflict (organization_id) do update
  set page = excluded.page, updated_at = excluded.updated_at
  where p.updated_by is null and p.page is distinct from excluded.page;
`,
  );
}
console.log(`${files.flat().length} pages in ${files.length} files, in ${to}`);
