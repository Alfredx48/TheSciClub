import { createHash } from 'node:crypto';

const TYPES: Record<string, string> = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
};

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** A script or style with its hash in its name: what the pack carries. */
export const isPacked = (entry: { url: string; revision?: string | null }) =>
  !entry.revision && /^assets\/[^/]+\.(?:js|css)$/.test(entry.url);

/**
 * A release's scripts and styles as one file, which an installed app downloads in place of
 * each of them (src/lib/release-pack.ts reads it). In order: the list's length in eight
 * digits, the list ([url, type, bytes, sha256] of each file), then the files end to end.
 *
 * Named by the hash of its list, which has the hash of every file. So the worker, which has
 * the name, can tell that each file is the one this build made, and a new release is always
 * a new address.
 */
export function packRelease(files: { url: string; bytes: Uint8Array }[]): {
  url: string;
  body: Uint8Array;
} {
  const list = Buffer.from(
    JSON.stringify(
      files.map(({ url, bytes }) => [
        url,
        TYPES[url.slice(url.lastIndexOf('.') + 1)],
        bytes.length,
        sha256(bytes),
      ]),
    ),
  );
  return {
    url: `assets/release-${sha256(list)}.txt`,
    body: Buffer.concat([
      Buffer.from(String(list.length).padStart(8, '0')),
      list,
      ...files.map(({ bytes }) => bytes),
    ]),
  };
}
