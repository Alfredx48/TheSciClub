import { HandCoins, Wrench } from 'lucide-react';
import type { ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { SeveralSports } from './icons';
import { isOpen, SPORTS, type SportId } from './sports';

export const NAVY = '#102a4c';
export const GOLD = '#d4a83a';
export const GREEN = '#1d7048';

type Icon = ComponentType<{ className?: string }>;
export type Pin = SportId | 'several' | 'maker' | 'grants' | 'plain';

/** What is drawn in a place's pin: the sport the map is about, else its own one, or that it has several. */
export function pinOf(
  { maker, grants, sports = [] }: { maker?: true; grants?: true; sports?: readonly SportId[] },
  about: SportId | null,
): Pin {
  if (maker) return 'maker';
  if (grants) return 'grants';
  if (about) return about;
  const shown = sports.filter(isOpen);
  return shown.length > 1 ? 'several' : (shown[0] ?? 'plain');
}

const WIDTH = 34;
const HEIGHT = 43;
/** For sharp screens. */
export const PIN_RATIO = 3;

/** An icon as a picture. It is a React component, so React draws it, off the page. */
async function pictureOf(Icon: Icon, color: string): Promise<HTMLImageElement | null> {
  // Not in the middle of React's own drawing, from which it would do nothing.
  await Promise.resolve();
  const box = document.createElement('div');
  const root = createRoot(box);
  flushSync(() => {
    root.render(<Icon />);
  });
  const svg = box.querySelector('svg')?.cloneNode(true) as SVGSVGElement | undefined;
  root.unmount();
  if (!svg) return null;
  const [, , wide = 24, tall = 24] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
  // As wide as fits the pin: the handcycle is long and low.
  const width = wide > tall ? 25 : 20;
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('style', `color:${color}`);
  svg.setAttribute('width', String(width * PIN_RATIO));
  svg.setAttribute('height', String(((width * tall) / wide) * PIN_RATIO));
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(svg.outerHTML)}`;
  await image.decode();
  return image;
}

async function pinImage(Icon: Icon | null, color: string, ink: string): Promise<ImageData | null> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * PIN_RATIO;
  canvas.height = HEIGHT * PIN_RATIO;
  const context = canvas.getContext('2d');
  if (!context) return null;
  // Without its icon, a pin still says where the place is.
  const icon = Icon && (await pictureOf(Icon, ink).catch(() => null));
  context.scale(PIN_RATIO, PIN_RATIO);
  context.fillStyle = color;
  context.strokeStyle = '#fff';
  context.lineWidth = 2;
  const drop = new Path2D(
    'M17 41.5C15 37 11 34.5 7.5 30.5A16 16 0 1 1 26.5 30.5C23 34.5 19 37 17 41.5Z',
  );
  context.fill(drop);
  context.stroke(drop);
  if (icon) {
    const [width, height] = [icon.width / PIN_RATIO, icon.height / PIN_RATIO];
    context.drawImage(icon, 17 - width / 2, 17.5 - height / 2, width, height);
  } else {
    context.fillStyle = ink;
    context.beginPath();
    context.arc(17, 17.5, 5, 0, Math.PI * 2);
    context.fill();
  }
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** Every pin the map can need, by its name. */
export const pinImages = (): Promise<(readonly [Pin, ImageData | null])[]> =>
  Promise.all([
    ...SPORTS.filter(({ id }) => isOpen(id)).map(
      async ({ id, icon }) => [id, await pinImage(icon, NAVY, '#fff')] as const,
    ),
    pinImage(SeveralSports, NAVY, '#fff').then((image) => ['several', image] as const),
    pinImage(Wrench, GOLD, NAVY).then((image) => ['maker', image] as const),
    pinImage(HandCoins, GREEN, '#fff').then((image) => ['grants', image] as const),
    pinImage(null, NAVY, GOLD).then((image) => ['plain', image] as const),
  ]);
