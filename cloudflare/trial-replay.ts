import type { TrialReplay, TrialReplayFrame } from '../src/lib/trial-contract.ts';
import { type AnalyticsSite, testsSite } from './trial-capture.ts';

// Rebuild rrweb frames using only validated geometry. Never accept a serialized
// DOM, CSS, text node, resource URL or selector from the browser.
const fills = { text: '#667085', control: '#4379bd', image: '#98a2b3', panel: '#eaecf0' };

function element(id: number, tagName: string, style: string, childNodes: unknown[] = []) {
  return { type: 2, id, tagName, attributes: { style }, childNodes };
}

function render(frame: TrialReplayFrame, href: string) {
  const { type, timestamp, data } = frame;
  if (type === 4)
    return { type, timestamp, data: { href, width: data.width, height: data.height } };
  if (type === 2) {
    const blocks = data.blocks.map((b, i) =>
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
          `background:${fills[b.kind]}`,
        ].join(';'),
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

export function captureReplay(
  input: TrialReplay,
  token: string,
  qa: boolean,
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
      distinct_id: input.distinct_id,
      $session_id: input.session_id,
      $window_id: input.window_id,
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
