// @vitest-environment node
import { expect, it } from 'vitest';
// @ts-expect-error read as text.
import toml from './wrangler.toml?raw';

it('runs code for no page, so that crawlers cannot use up what the club’s app needs', () => {
  expect(/^run_worker_first = (.*)$/m.exec(toml as string)?.[1]).toBe('["/near"]');
});
