import { expect, it } from 'vitest';
import { allowedRequest, routeJourneyRequest } from './member-journey.mjs';

it('lets the browser read its own project without recording views or making app writes', () => {
  const project = 'https://probe.supabase.co';
  const allowed = (path, method) =>
    allowedRequest(new URL(path, project), method, project, 'https://site.example');

  expect(allowed('/rest/v1/members', 'GET')).toBe(true);
  expect(allowed('/rest/v1/rpc/home_feed', 'POST')).toBe(true);
  expect(allowed('/storage/v1/object/sign/chat/post.webp', 'POST')).toBe(true);
  expect(allowed('/rest/v1/rpc/chat_mark_thread_read_through', 'POST')).toBe(false);
  expect(allowed('/rest/v1/rpc/record_event_view', 'POST')).toBe(false);
  expect(allowed('/rest/v1/chat_messages', 'POST')).toBe(false);
  // The app renews a sign-in the server refused; it signs nobody else in (2026-12-28).
  expect(allowed('/auth/v1/token?grant_type=refresh_token', 'POST')).toBe(true);
  expect(allowed('/auth/v1/token?grant_type=password', 'POST')).toBe(false);
  expect(allowed('https://site.example/rest/v1/rpc/home_first_cards', 'POST')).toBe(true);
  expect(allowed('https://site.example/rest/v1/rpc/home_feed', 'POST')).toBe(false);
  expect(allowed('https://other-project.supabase.co/rest/v1/members', 'GET')).toBe(false);
});

it('opens only the configured conversation and forces the read mark off', async () => {
  const config = { supabase: 'https://probe.supabase.co', thread: 'fixture' };
  const open = (thread, origin = config.supabase) =>
    routeJourneyRequest(
      {
        request: () => ({
          url: () => `${origin}/rest/v1/rpc/chat_open_thread`,
          method: () => 'POST',
          postDataJSON: () => ({ p_thread: thread, p_mark: true }),
        }),
        continue: (options) => options,
        fulfill: (options) => options,
      },
      config,
    );
  expect(await open('fixture')).toEqual({ postData: { p_thread: 'fixture', p_mark: false } });
  expect(await open('other')).toEqual({ status: 403 });
  expect(await open('fixture', 'https://other.supabase.co')).toEqual({ status: 403 });
});
