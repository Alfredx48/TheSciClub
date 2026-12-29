import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { formFiles, PARTS } from './form-data';
import type { Read } from './form-data-types';
import { EVERY_ORGANIZATION } from './organizations';

const read = ((name: string) =>
  JSON.parse(
    readFileSync(
      name === 'camps' ? 'jobs/event-ingest/camps.json' : `wiki/data/${name}.json`,
      'utf8',
    ),
  )) as Read;

// The form had a list of its own, which fell behind: 4,200 organizations opened it empty.
it('gives the form every organization, in the part where it looks for it', () => {
  const files = new Map(formFiles(read)) as Map<
    string,
    Record<string, { values: { name: string } }>
  >;
  const wrong = EVERY_ORGANIZATION.filter(({ id, name }) => {
    const part = files.get(`organizations-${Number(id.replace(/\D/g, '')) % PARTS}`);
    return part?.[id]?.values.name !== name;
  });
  expect(wrong).toEqual([]);
});
