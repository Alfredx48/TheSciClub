import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

// Keep the normal build intact, even when deploying both sites from one checkout.
const dist = new URL('../../dist/', import.meta.url);
const output = new URL('./.wrangler/pink/', import.meta.url);
await rm(output, { recursive: true, force: true });
await cp(dist, output, { recursive: true });
const save = (name, data) => writeFile(new URL(name, output), data);
const mark = 'brand/sci-club-app-icon.svg';
const svg = (await readFile(new URL(mark, dist), 'utf8'))
  .replace('#102A4C', '#C41468')
  .replace('#E1C160', '#FFE6F2')
  .replace('#CDAA45', '#FFB8D9')
  .replace('#B9942B', '#FF91C4');
await save(mark, svg);
for (const size of [16, 32, 180, 192, 512]) {
  const icon = sharp(Buffer.from(svg));
  const png = await icon.resize(size).png().toBuffer();
  await save(`favicon-${size}x${size}.png`, png);
  if (size === 180) {
    await save('apple-touch-icon.png', png);
    await save('staging-pink-180.png', png);
    await save('apple-touch-icon-precomposed.png', png);
  }
  if (size >= 192) {
    const margin = Math.round(size * 0.12);
    const padded = await icon
      .resize(size - margin * 2)
      .extend({
        top: margin,
        bottom: margin,
        left: margin,
        right: margin,
        background: '#C41468',
      })
      .png()
      .toBuffer();
    await save(`maskable-${size}x${size}.png`, padded);
  }
  if (size === 32) {
    // Single PNG-backed ICO directory entry.
    const header = Buffer.from('00000100010020200000010020000000000016000000', 'hex');
    header.writeUInt32LE(png.length, 14);
    await save('favicon.ico', Buffer.concat([header, png]));
  }
}
const html = await readFile(new URL('index.html', dist), 'utf8');
await save(
  'index.html',
  html
    .replace('/apple-touch-icon.png', '/staging-pink-180.png')
    .replace(/(href="\/favicon[^"]*)"/g, '$1?pink2"')
    .replace('/manifest.webmanifest', '/manifest.webmanifest?pink2'),
);
