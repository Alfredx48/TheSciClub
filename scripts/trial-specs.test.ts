// @vitest-environment node
import { expect, it } from 'vitest';
import { alerts, calls, cohorts, dashboards, populations } from './trial-specs.ts';

const text = (value: unknown) => JSON.stringify(value);

const exactly = (wanted: Record<string, string>) =>
  Object.entries(wanted).map(([key, value]) =>
    text({ key, operator: 'exact', type: 'event', value: [value] }),
  );

it('counts approved testers only, and calls every other chart QA only', () => {
  // Written out: compared with itself, a filter lost from the list would pass.
  const ours = { env: 'tests', schema_version: '1' };
  const wanted = {
    testers: exactly({ ...ours, qa: 'false', member: 'true' }),
    unclassified: exactly({ ...ours, qa: 'true', member: 'true' }),
    anonymous: exactly({ ...ours, qa: 'true', member: 'false' }),
    mixed: exactly(ours),
  };
  for (const { insights } of dashboards)
    for (const { key, name, query, population, description, check } of insights) {
      const source = query.source as {
        query?: string;
        properties?: unknown[];
        filters?: { properties: unknown[] };
      };
      const filters = (source.properties ?? source.filters?.properties ?? []).map(text);
      expect(filters, key).toEqual(expect.arrayContaining(wanted[population]));
      // SQL is only held to its filters where it says so, once for each read.
      if (source.query !== undefined)
        expect(source.query.split('{filters}').length, key).toBe(
          source.query.split('FROM events').length,
        );
      const qa = population !== 'testers';
      expect(name.startsWith('QA only: '), key).toBe(qa);
      expect(description.includes('Not a count of real people'), key).toBe(qa);
      expect(check === true, key).toBe(qa);
    }
  expect(populations.testers.filters.map(text)).toEqual(wanted.testers);
  for (const made of Object.values(cohorts))
    for (const { values } of made.filters.properties.values)
      for (const value of values) expect(value.event_filters).toEqual(populations.testers.filters);
});

it('puts a member in the group their days say', () => {
  // PostHog's own day rule: whole days, both ends included, today is 0.
  const day = (value: unknown) => -Number.parseInt(String(value), 10);
  const groups = (days: number[]) =>
    Object.entries(cohorts)
      .filter(([, made]) => {
        const checks = made.filters.properties.values.flatMap(({ values }) => values);
        // The only condition known to keep to its tester filter as written.
        for (const { value } of checks) expect(value).toBe('performed_event');
        return checks.every((check) => {
          const from = check.explicit_datetime ? day(check.explicit_datetime) : check.time_value;
          const to = check.explicit_datetime_to ? day(check.explicit_datetime_to) : 0;
          return days.some((d) => d <= Number(from) && d >= to) !== check.negation;
        });
      })
      .map(([key]) => key);
  // One day is never a return, whichever day it was.
  for (let d = 0; d <= 60; d += 1) expect(groups([d]), `day ${d}`).not.toContain('returning');
  expect(groups([7])).toEqual(['fresh', 'active']);
  expect(groups([7, 8])).toEqual(['active', 'returning']);
  expect(groups([0, 28])).toEqual(['active', 'returning']);
  expect(groups([0, 29])).toEqual(['active']);
  expect(groups([8])).toEqual([]);
  expect(groups([28])).toEqual([]);
  expect(groups([29])).toEqual(['inactive']);
  expect(groups([56])).toEqual(['inactive']);
  expect(groups([57])).toEqual([]);
});

it('covers what was agreed', () => {
  expect(dashboards.map(({ name }) => name)).toEqual(
    ['Overview', 'Growth', 'Engagement', 'Events', 'Chat', 'Retention', 'Errors and Speed'].map(
      (name) => `Trial: ${name}`,
    ),
  );
  const testers = dashboards.flatMap(({ insights }) =>
    insights.filter(({ population }) => population === 'testers').map(({ key }) => key),
  );
  expect(testers).toEqual(
    expect.arrayContaining([
      ...['first-return', 'first-message', 'shortcut-funnel', 'rsvp-funnel', 'last-screen'],
      ...['devices', 'app-versions', 'sources', 'invites', 'onboarding-funnel', 'visits-drop'],
    ]),
  );
  expect(Object.keys(cohorts)).toContain('fresh');
  // PostHog counts from 1: 0 is refused, and 2 is empty as we send one type.
  const kinds = dashboards.flatMap(({ insights }) => insights).find((i) => i.key === 'errors-kind');
  expect(text(kinds?.query)).toContain('properties.$exception_types[1]');
  // Not sent, so a chart of it would stay empty.
  expect(text(dashboards)).not.toContain('INP');
});

it('keeps a visit open for anything done in it, not only a new page', () => {
  // An RSVP 2 minutes ago, 40 after the page was opened, used to be an exit:
  // the read dropped every event but pages before it looked for the latest.
  const query = dashboards
    .flatMap(({ insights }) => insights)
    .find(({ key }) => key === 'last-screen')?.query;
  const sql = text(query?.source).replace(/(\\n|\s)+/g, ' ');
  const [, where, having] = /WHERE (.+) GROUP BY visit HAVING (.+?) \) GROUP BY/.exec(sql) ?? [];
  expect(where).not.toContain('event =');
  expect(where).toContain("coalesce(properties.$session_id, '') != ''");
  expect(having).toContain("countIf(event = '$pageview') > 0");
  expect(having).toContain('max(timestamp) <');
  expect(sql).toContain("argMaxIf(properties.$pathname, timestamp, event = '$pageview')");
});

it('turns a flag on for the tests gateway alone, and sends nobody anything yet', () => {
  const made = calls();
  const groups = made.flatMap(({ input }) => {
    const flag = (input.feature_flag ?? input) as { filters?: { groups?: unknown[] } };
    return flag.filters?.groups ?? [];
  });
  const draft = made.find(({ tool }) => tool === 'experiment-create')?.input;
  expect(draft).not.toHaveProperty('feature_flag');
  expect(made.find(({ input }) => input.key === draft?.feature_flag_key)?.input.active).toBe(false);
  expect(groups).toHaveLength(2);
  for (const group of groups)
    expect(group).toEqual({
      properties: [{ key: 'env', type: 'person', operator: 'exact', value: ['tests'] }],
      rollout_percentage: 100,
    });
  const senders = made.filter(({ tool }) => /^(alert|subscriptions)-/.test(tool));
  expect(senders).toHaveLength(alerts.length + 1);
  for (const { input } of senders) expect(input.enabled).toBe(false);
  expect(senders.at(-1)?.input.send_test_now).toBe(false);
});

it('never follows somebody across signing in, whose two IDs are kept apart', () => {
  // Sent before the visit takes the member's own ID.
  const before = /^(login_|signup_|join_)/;
  for (const { insights } of dashboards)
    for (const { key, query, population } of insights) {
      const names = [...text(query.source).matchAll(/"event":"([^"]+)"|'([a-z]+_[a-z_]+)'/g)].map(
        (m) => m[1] ?? m[2] ?? '',
      );
      const early = names.filter((name) => before.test(name));
      expect(early.length === 0 || early.length === names.length, key).toBe(true);
      if (early.length) expect(population, key).toBe('anonymous');
    }
});

it('stays inside a free account and names only IDs an earlier call gave', () => {
  expect(alerts.length).toBeLessThanOrEqual(5);
  const known = new Set(['owner.user', 'owner', 'survey.question']);
  for (const { tool, input, as } of calls()) {
    const id = typeof input.id === 'string' ? input.id : '';
    // Reading a dashboard back gives its tiles.
    if (tool === 'dashboard-get')
      for (const { key, insights } of dashboards)
        if (id === `{{dashboard.${key}.id}}`) for (const i of insights) known.add(`tile.${i.key}`);
    for (const [, name = ''] of text(input).matchAll(/\{\{([^}]+)\.(?:id|email)\}\}/g))
      expect([...known], `${tool} ${name}`).toContain(name);
    if (as) known.add(as);
  }
});
