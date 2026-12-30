import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { containerOf, momentsOf, readProbe, soundOf, VIDEO_LIMITS, videoStills } from '@/modules/wms/agent/video';

/**
 * A customer's video cut into stills and its sound taken out — with the real ffmpeg, on films ffmpeg itself made.
 * CI takes the binary out of the very image production uses (ci.yml), so nothing here is skipped for want of one.
 */
const bin = process.env.FFMPEG_PATH || 'ffmpeg';
let dir = '';
const film = (name: string, ...args: string[]): Buffer => {
  const out = join(dir, name);
  execFileSync(bin, ['-hide_banner', '-loglevel', 'error', '-y', ...args, out]);
  return readFileSync(out);
};
const PICTURE = ['-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=10:duration=9'];
const TONE = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=9'];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gsr-video-test-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('a film as pictures', () => {
  it('gives spread-out JPEGs no wider than the model needs, the length, and the sound as a voice note', async () => {
    const out = await videoStills(film('a.mp4', ...PICTURE, ...TONE, '-shortest'), { audioMaxSec: 60 });
    if (!out.ok) throw new Error(out.reason);
    expect(out.video.frames).toHaveLength(3);
    expect(out.video.seconds).toBeCloseTo(9, 0);
    expect(out.video.sound).toBe(true);
    const sizes = await Promise.all(out.video.frames.map((f) => sharp(f).metadata()));
    for (const m of sizes) expect([m.format, m.width, m.height]).toEqual(['jpeg', VIDEO_LIMITS.longSide, 720]);
    // Three moments, not one frame three times.
    expect(new Set(out.video.frames.map((f) => f.toString('base64'))).size).toBe(3);
    expect(containerOf(out.video.audio!)).toBe('ogg');
    expect(await soundOf(out.video.audio!)).toMatchObject({ ok: true, sound: true });
  }, 40_000);

  it('a film with no track, and one with a silent track, has no sound to hear', async () => {
    for (const body of [film('b.mp4', ...PICTURE), film('c.mp4', ...PICTURE, '-f', 'lavfi', '-i', 'anullsrc=duration=9', '-shortest')]) {
      expect(await videoStills(body, { audioMaxSec: 60 })).toMatchObject({ ok: true, video: { sound: false, audio: null } });
    }
  }, 40_000);

  it('a sound longer than anybody asked for is left in the film, and said to be there', async () => {
    const body = film('d.mp4', ...PICTURE, ...TONE, '-shortest');
    expect(await videoStills(body, { audioMaxSec: 5 })).toMatchObject({ ok: true, video: { sound: true, audio: null } });
    expect(await videoStills(body)).toMatchObject({ ok: true, video: { sound: true, audio: null } });
  }, 40_000);
});

describe('a file that only calls itself a video', () => {
  it('a playlist, a program and a cut film are «broken», and no address inside one is ever asked', async () => {
    let asked = 0;
    const server = http.createServer((_q, r) => {
      asked += 1;
      r.end();
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/x.ts`;
    const list = Buffer.from(`#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n${url}\n#EXT-X-ENDLIST\n`);
    // The same list with a film's first bytes in front of it: past the sniff, and still forced to one demuxer.
    const dressed = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('ftyp'), Buffer.alloc(8), list]);
    try {
      for (const body of [list, dressed, Buffer.from('MZ\u0090 not a film at all'), film('e.mp4', ...PICTURE).subarray(0, 400), Buffer.alloc(0)]) {
        expect(await videoStills(body)).toEqual({ ok: false, reason: 'broken' });
      }
      expect(asked).toBe(0);
    } finally {
      server.close();
    }
  }, 40_000);
});

describe('the pure halves', () => {
  it('looks at 3 to 8 moments inside the film, never past its end', () => {
    expect(momentsOf(2)).toHaveLength(3);
    expect(momentsOf(20)).toHaveLength(5);
    expect(momentsOf(600)).toHaveLength(8);
    for (const s of [0.4, 2, 20, 600]) expect(Math.max(...momentsOf(s))).toBeLessThan(s);
    expect(momentsOf(null)[0]).toBe(0);
  });

  it('a track nobody could measure counts as sound', () => {
    const track = '  Stream #0:1(und): Audio: aac\n';
    expect(readProbe(`Duration: 00:01:05.50, start\n${track}max_volume: -12.0 dB`)).toEqual({ seconds: 65.5, sound: true });
    expect(readProbe(track).sound).toBe(true);
    expect(readProbe(`${track}max_volume: -91.0 dB`).sound).toBe(false);
    expect(readProbe('Duration: N/A').seconds).toBeNull();
  });
});
