// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { changeKey, parseBug } from './bugs-lib';

describe('Admin › Bugs', () => {
  // A bug points to the change that brought it: the link must be the change log's own key.
  it('links a bug to its change by the change log’s key, and reads its file', async () => {
    expect(await changeKey('Photographs: as many as a member wants, not four')).toBe(
      'f0c932ef0716',
    );
    const bug = parseBug(
      'x.md',
      '---\ntitle: A bug\nstatus: fixed, not released\nintroduced:\n  - "First: line"\n  - Second\nfixed:\n---\n## What happened\nOne.\n\nTwo.\n## Next\n- Three\n',
    );
    expect(bug).toMatchObject({
      title: 'A bug',
      status: 'fixed, not released',
      introduced: ['First: line', 'Second'],
      fixed: [],
      sections: [
        { heading: 'What happened', lines: ['One.', 'Two.'] },
        { heading: 'Next', lines: ['- Three'] },
      ],
    });
  });
});
