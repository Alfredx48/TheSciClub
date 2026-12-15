import { describe, expect, it } from 'vitest';
import { dateOf, deviceOf, endpointOf, keep, windowStart } from './shape.ts';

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

  it('starts five minutes before the newest copied request, never more than 70 back', () => {
    // The database's answer, as PostgREST gives it: microseconds and an offset.
    expect(at(windowStart(end, '2026-12-11T10:13:58.123456+00:00'))).toBe(
      '2026-12-11T10:08:58.123Z',
    );
    expect(at(windowStart(end, '2026-12-11T08:00:00+00:00'))).toBe('2026-12-11T09:34:00.000Z');
    // Nothing copied yet, no lookup, nonsense, or a moment after now: the widest, 70.
    for (const answer of [null, '', 'not a time', '2026-12-11T10:45:00+00:00'])
      expect(at(windowStart(end, answer))).toBe('2026-12-11T09:34:00.000Z');
  });

  it('starts a later page at the last row, whatever form the logs give it in', () => {
    expect(dateOf('2026-12-11T10:20:01.692123')?.toISOString()).toBe('2026-12-11T10:20:01.692Z');
    expect(dateOf(1796984401692123)?.toISOString()).toBe('2026-12-11T10:20:01.692Z');
    expect(dateOf('garbage')).toBeNull();
  });
});
