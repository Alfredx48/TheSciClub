import { describe, expect, it } from 'vitest';
import { deviceOf, endpointOf, keep, requestsOf, windowStart } from './shape.ts';

// The owner, 2026-11-21: request logs without personal details (20261122040000).
describe('what is kept of a request', () => {
  it('names what was asked, never its arguments, ids or file names', () => {
    expect(endpointOf('/rest/v1/rpc/home_feed')).toBe('rpc:home_feed');
    expect(endpointOf('/rest/v1/members?id=eq.0b7c9f2e-1111-2222-3333-444455556666')).toBe(
      'table:members',
    );
    expect(endpointOf('/auth/v1/factors/0b7c9f2e-1111/verify')).toBe('auth:factors');
    expect(endpointOf('/storage/v1/object/public/photos/0b7c9f2e/face.jpg')).toBe('storage:public');
    expect(endpointOf('/storage/v1/object/private-bucket/someone/file.pdf')).toBe('storage:read');
    expect(endpointOf('/functions/v1/push-notify')).toBe('function:push-notify');
  });

  it('keeps the kind of device, not the browser words, and no address or member', () => {
    expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/605')).toBe(
      'iphone',
    );
    expect(deviceOf('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131 Mobile')).toBe('android');
    expect(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_1) Safari/605')).toBe('computer');
    const kept = keep({
      id: 'abc',
      timestamp: '2026-11-22T03:07:27.692000',
      method: 'POST',
      path: '/rest/v1/rpc/my_badge_counts',
      status: '200',
      ms: '56',
      session: 'session-1',
      agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)',
      colo: 'SJC',
    });
    expect(kept).toEqual({
      id: 'abc',
      at: '2026-11-22T03:07:27.692000Z',
      method: 'POST',
      endpoint: 'rpc:my_badge_counts',
      status: 200,
      ms: 56,
      bytes: null,
      session: 'session-1',
      device: 'iphone',
      colo: 'SJC',
    });
    expect(Object.keys(kept)).not.toContain('agent');
  });
});

// 20261213150000: each run reads from where the last left off, not 40 minutes again.
describe('where a run starts reading', () => {
  const end = new Date('2026-12-11T10:44:00Z');
  const at = (start: Date) => start.toISOString();

  it('starts five minutes before the newest copied request, never more than 970 back', () => {
    // The database's answer, as PostgREST gives it: microseconds and an offset.
    expect(at(windowStart(end, '2026-12-11T02:54:03.123456+00:00'))).toBe(
      '2026-12-11T02:49:03.123Z',
    );
    expect(at(windowStart(end, '2026-12-09T08:00:00+00:00'))).toBe('2026-12-10T18:34:00.000Z');
    // Nothing copied yet, no lookup, nonsense, or a moment after now: the widest.
    for (const answer of [null, '', 'not a time', '2026-12-11T10:45:00+00:00'])
      expect(at(windowStart(end, answer))).toBe('2026-12-10T18:34:00.000Z');
  });

  // 20261221030000: a whole copy in one search, a row a minute.
  it('takes the requests out of their minutes, oldest first', () => {
    const line = (id: string, second: string) => [
      id,
      `2026-12-11 10:20:${second}.692000`,
      'POST',
      '/rest/v1/rpc/home_feed',
      '200',
      '56',
      '',
      's',
      '',
      'SJC',
    ];
    const read = requestsOf([
      { minute: '2026-12-11 10:20:00', requests: [line('b', '41'), line('a', '07')] },
      { minute: '2026-12-11 10:21:00', requests: [] },
    ]);
    expect(read.map((r) => r.id)).toEqual(['a', 'b']);
    expect(read.map(keep)[0]).toMatchObject({
      at: '2026-12-11 10:20:07.692000Z',
      endpoint: 'rpc:home_feed',
      status: 200,
      ms: 56,
      bytes: null,
      colo: 'SJC',
    });
  });
});
