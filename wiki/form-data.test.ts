import { expect, it } from 'vitest';
import camps from '../jobs/event-ingest/camps.json';
import { formFiles, PARTS } from './form-data';
import type { Read } from './form-data-types';
import { EVERY_ORGANIZATION } from './organizations';

const FILES = import.meta.glob('./data/**/*.json', { eager: true, import: 'default' });
const read: Read = (name) => (name === 'camps' ? camps : FILES[`./data/${name}.json`]) as never;

// The form had a list of its own, which fell behind: 4,200 organizations opened it empty.
it('gives the form every organization, in the part where it looks for it', () => {
  const files = new Map(formFiles(read));
  const wrong = EVERY_ORGANIZATION.filter(({ id, name }) => {
    const part = files.get(`organizations-${Number(id.replace(/\D/g, '')) % PARTS}`);
    return (part as Record<string, { values: { name: string } }>)[id]?.values.name !== name;
  });
  expect(wrong).toEqual([]);
});
