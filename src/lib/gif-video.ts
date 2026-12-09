import { decompressFrames, type ParsedFrame, parseGIF } from 'gifuct-js';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { encodeStill, fittedSize } from '@/lib/image';

/**
 * A moving GIF, sent as a short silent MP4 (2026-12-08). A GIF is 1–5MB; the same loop as
 * H.264 is about a tenth, and a phone plays it on its video chip. Made on the sender's phone:
 * gifuct-js reads the frames (Safari has no ImageDecoder), the browser's VideoEncoder writes
 * them. Null wherever that cannot be done, and the GIF goes up as a still photograph, as before.
 */

/** A stored attachment that is a GIF's video. */
export function isVideoPath(path: string): boolean {
  return path.endsWith('.mp4');
}

/** The bucket's own limit. A longer loop goes up as a still. */
export const MAX_GIF_VIDEO_BYTES = 2 * 1024 * 1024;
/** GIFs are seldom bigger; more only costs bytes. Even, for H.264. */
export const GIF_VIDEO_EDGE = 480;
/** About a minute at 10 frames a second: a stop for a runaway file, not a limit anyone meets. */
const MAX_FRAMES = 600;
/** Browsers play a delay under 20ms as 100ms; so does this. */
const SLOW_DELAY_MS = 100;
/** Constrained Baseline 3.1: every iPhone and Android plays it. */
const CODEC = 'avc1.42E01F';
const BITRATE = 700_000;

export interface GifVideo {
  video: Blob;
  /** The first frame, as a still: the tile until the video plays, and where motion is reduced. */
  poster: Blob;
}

/** Whether these bytes are a GIF with more than one frame. */
export function isMovingGif(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes, 0, Math.min(6, bytes.byteLength));
  if (String.fromCharCode(...head) !== 'GIF89a' && String.fromCharCode(...head) !== 'GIF87a') {
    return false;
  }
  try {
    return parseGIF(bytes).frames.filter((frame) => 'image' in frame).length > 1;
  } catch {
    return false;
  }
}

/** Frame delays in ms, as a browser would play them. */
export function playedDelays(delays: readonly number[]): number[] {
  return delays.map((delay) => (delay < 20 ? SLOW_DELAY_MS : delay));
}

export async function gifToVideo(file: Blob): Promise<GifVideo | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  try {
    const bytes = await file.arrayBuffer();
    if (!isMovingGif(bytes)) return null;
    const gif = parseGIF(bytes);
    const frames = decompressFrames(gif, true).slice(0, MAX_FRAMES);
    if (frames.length < 2) return null;

    const fitted = fittedSize(gif.lsd.width, gif.lsd.height, GIF_VIDEO_EDGE);
    const width = Math.max(2, fitted.width - (fitted.width % 2));
    const height = Math.max(2, fitted.height - (fitted.height % 2));
    const config: VideoEncoderConfig = {
      codec: CODEC,
      width,
      height,
      bitrate: BITRATE,
      avc: { format: 'avc' },
    };
    const support = await VideoEncoder.isConfigSupported(config);
    if (!support.supported) return null;

    // The GIF as it stands after each frame, then drawn on white (MP4 has no transparency).
    const screen = canvas(gif.lsd.width, gif.lsd.height);
    const patch = canvas(1, 1);
    const out = canvas(width, height);
    const screenContext = screen.getContext('2d', { willReadFrequently: true });
    const patchContext = patch.getContext('2d');
    const outContext = out.getContext('2d');
    if (!screenContext || !patchContext || !outContext) return null;

    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: 'avc', width, height },
      fastStart: 'in-memory',
    });
    const broke = { failed: false };
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        muxer.addVideoChunk(chunk, meta);
      },
      error: () => {
        broke.failed = true;
      },
    });
    encoder.configure(config);

    const delays = playedDelays(frames.map((frame) => frame.delay));
    let poster: Blob | null = null;
    let time = 0;
    let sinceKey = Number.POSITIVE_INFINITY;
    for (const [index, frame] of frames.entries()) {
      const before =
        frame.disposalType === 3
          ? screenContext.getImageData(0, 0, screen.width, screen.height)
          : null;
      drawPatch(screenContext, patchContext, patch, frame);
      outContext.fillStyle = '#ffffff';
      outContext.fillRect(0, 0, width, height);
      outContext.drawImage(screen, 0, 0, width, height);
      if (index === 0) poster = await encodeStill(out);

      const delay = delays[index] ?? SLOW_DELAY_MS;
      const videoFrame = new VideoFrame(out, { timestamp: time * 1000, duration: delay * 1000 });
      // A key frame every two seconds or so, so a loop can start again cheaply.
      const key = sinceKey >= 2000;
      encoder.encode(videoFrame, { keyFrame: key });
      videoFrame.close();
      sinceKey = key ? delay : sinceKey + delay;
      time += delay;

      if (frame.disposalType === 2) {
        screenContext.clearRect(
          frame.dims.left,
          frame.dims.top,
          frame.dims.width,
          frame.dims.height,
        );
      } else if (before) {
        screenContext.putImageData(before, 0, 0);
      }
      // Let the page draw (the "Preparing…" line) and the encoder catch up.
      if (encoder.encodeQueueSize > 10) await new Promise((resolve) => setTimeout(resolve, 0));
      if (broke.failed) break;
    }
    await encoder.flush();
    encoder.close();
    if (broke.failed || !poster) return null;
    muxer.finalize();
    const video = new Blob([muxer.target.buffer], { type: 'video/mp4' });
    return video.size <= MAX_GIF_VIDEO_BYTES ? { video, poster } : null;
  } catch {
    return null;
  }
}

function canvas(width: number, height: number): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

/** One frame's changed rectangle, over what is already there (its transparent pixels keep it). */
function drawPatch(
  screen: CanvasRenderingContext2D,
  patchContext: CanvasRenderingContext2D,
  patch: HTMLCanvasElement,
  frame: ParsedFrame,
): void {
  const { width, height, left, top } = frame.dims;
  if (width === 0 || height === 0) return;
  if (patch.width !== width || patch.height !== height) {
    patch.width = width;
    patch.height = height;
  }
  patchContext.putImageData(new ImageData(new Uint8ClampedArray(frame.patch), width, height), 0, 0);
  screen.drawImage(patch, left, top);
}
