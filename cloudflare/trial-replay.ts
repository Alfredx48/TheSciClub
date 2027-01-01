import {
  replayLabels,
  type TrialReplay,
  type TrialReplayFrame,
} from '../src/lib/trial-contract.ts';
import { type AnalyticsSite, testsSite } from './trial-capture.ts';

// Rebuild rrweb frames using only validated geometry. Never accept a serialized
// DOM, CSS, text node, resource URL or selector from the browser.
// Independent IDs keep the replay off the member's analytics profile. Each
// upload for the same session and tab must still reach the same recording.
async function replayIds(input: TrialReplay, secret: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = async (scope: string) => {
    const bytes = await crypto.subtle.sign(
      'HMAC',
      key,
      enc.encode(`replay/v1/${input.distinct_id}/${input.session_id}/${scope}`),
    );
    return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
  };
  const [session, tab] = await Promise.all([digest('session'), digest(input.window_id)]);
  // Preserve the UUIDv7 millisecond prefix used by PostHog for session time.
  return {
    distinct_id: `replay_${session.slice(32)}`,
    $session_id:
      input.session_id.slice(0, 15) +
      session.slice(0, 3) +
      '-8' +
      session.slice(3, 6) +
      '-' +
      session.slice(6, 18),
    $window_id:
      tab.slice(0, 8) +
      '-' +
      tab.slice(8, 12) +
      '-4' +
      tab.slice(13, 16) +
      '-8' +
      tab.slice(17, 20) +
      '-' +
      tab.slice(20, 32),
  };
}

const fills = { text: '#667085', control: '#4379bd', image: '#98a2b3', panel: '#eaecf0' };

function element(id: number, tagName: string, style: string, childNodes: unknown[] = []) {
  return { type: 2, id, tagName, attributes: { style }, childNodes };
}

function render(frame: TrialReplayFrame, href: string) {
  const { type, timestamp, data } = frame;
  if (type === 4)
    return { type, timestamp, data: { href, width: data.width, height: data.height } };
  if (type === 2) {
    // Draw labels last so masked children cannot cover their parent button.
    const blocks = [...data.blocks]
      .sort((a, b) => Number(Boolean(a.label)) - Number(Boolean(b.label)))
      .map((b, i) =>
        element(
          i + 6,
          'div',
          [
            'position:absolute',
            'border-radius:4px',
            'pointer-events:none',
            `left:${b.x}px`,
            `top:${b.y + data.scrollY}px`,
            `width:${b.width}px`,
            `height:${b.height}px`,
            `background:${b.label ? (b.kind === 'control' ? '#174c74' : '#e2eff9') : fills[b.kind]}`,
            ...(b.label
              ? [
                  `color:${b.kind === 'control' ? 'white' : '#15344d'}`,
                  'display:flex;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap',
                  `font:600 ${Math.min(16, Math.max(9, Math.floor(Math.min(b.height * 0.72, b.width / (replayLabels[b.label].length * 0.65)))))}px system-ui`,
                ]
              : []),
          ].join(';'),
          b.label
            ? [{ id: 6 + data.blocks.length + i, type: 3, textContent: replayLabels[b.label] }]
            : [],
        ),
      );
    const body = element(5, 'body', `margin:0;height:${data.documentHeight}px`, blocks);
    const node = {
      type: 0,
      id: 1,
      childNodes: [
        { type: 1, id: 2, name: 'html', publicId: '', systemId: '' },
        element(3, 'html', 'background:white', [element(4, 'head', ''), body]),
      ],
    };
    return { type, timestamp, data: { node, initialOffset: { left: 0, top: data.scrollY } } };
  }
  const { x, y, source } = data;
  if (source === 'scroll') return { type, timestamp, data: { source: 3, id: 1, x, y } };
  if (source === 'move')
    return { type, timestamp, data: { source: 1, positions: [{ id: 5, x, y, timeOffset: 0 }] } };
  return { type, timestamp, data: { source: 2, type: source === 'tap' ? 7 : 2, id: 5, x, y } };
}

export async function captureReplay(
  input: TrialReplay,
  token: string,
  qa: boolean,
  secret: string,
  { env, host }: AnalyticsSite = testsSite,
) {
  const href = `https://${host}${input.screen}`;
  const frames = input.frames.map((frame) => render(frame, href));
  return {
    event: '$snapshot',
    uuid: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    properties: {
      token,
      ...(env === 'tests'
        ? await replayIds(input, secret)
        : {
            distinct_id: input.distinct_id,
            $session_id: input.session_id,
            $window_id: input.window_id,
          }),
      $lib: 'web',
      $snapshot_host: host,
      $snapshot_data: frames,
      $snapshot_bytes: new TextEncoder().encode(JSON.stringify(frames)).length,
      $geoip_disable: true,
      $ip: '127.0.0.1',
      $process_person_profile: false,
      env,
      qa,
    },
  };
}
