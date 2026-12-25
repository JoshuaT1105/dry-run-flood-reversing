import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Film } from '../src/app/data.ts';

/** A film of 20 frames, each filled with its own number, sent in small pieces. */
const frames = Array.from({ length: 20 }, (_, i) => Uint8Array.from({ length: 3000 }, (_, k) => (k % 7 ? i : (k * i * 31) & 255)));
const parts = frames.map((f) => gzipSync(f)), head = Buffer.from(JSON.stringify({ sizes: parts.map((p) => p.length) })), size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
const file = new Uint8Array(Buffer.concat([size, head, ...parts]));

const send = (piece: number, stopAt = Infinity) => new Response(new ReadableStream({
  async start(c) {
    for (let i = 0; i < file.length; i += piece) {
      if (i >= stopAt) { c.error(new Error('gone')); return; }
      c.enqueue(file.slice(i, i + piece));
      await null;
    }
    c.close();
  },
}));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('films on a slow line', () => {
  for (const piece of [1, 97, 4096, 1 << 20])
    it(`gives a frame asked for before it has arrived (${piece} bytes at a time)`, async () => {
      vi.stubGlobal('fetch', async () => send(piece));
      const f = await Film.open('x.film');
      expect(await f.frame(15)).toEqual(frames[15]);
      await f.whole();
      expect(f.loaded).toBe(20);
      expect(await f.frame(3)).toEqual(frames[3]);
      expect(f.peek(3)).toEqual(frames[3]);
    });

  it('goes on after the line breaks', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => (n++ ? send(500) : send(500, file.length / 2)));
    const f = await Film.open('x.film');
    expect(await f.frame(19)).toEqual(frames[19]);
    expect(n).toBe(2);
  });

  it('says so when it cannot be fetched at all', async () => {
    vi.useFakeTimers();
    let n = 0;
    vi.stubGlobal('fetch', async () => { n++; return send(500, file.length / 2); });
    const f = await Film.open('x.film'), late = f.frame(19).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(20000);
    expect(await late).toBe('gone');
    expect(f.failed?.message).toBe('gone');
    expect(n).toBe(4);
  });
});
