import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logger } from '../../platform/logger';

/**
 * A customer's video as a few still pictures (his 2026-12-30: «odamlar video zapis qilib jonatishi ham mumkun yukni»).
 * The model sees pictures, never a film, so ffmpeg cuts frames spread over the whole length; what is SAID in it nobody
 * hears yet (stage 2b), and `sound` is what lets the AI say so instead of answering as if it had listened.
 *
 * The bytes are a stranger's. The container is told by its first bytes and the demuxer is FORCED to it: left to guess,
 * ffmpeg opens a playlist renamed «.mp4» and fetches the addresses written in it. `file` is the one protocol, each
 * press has a leash, and the binary comes with the image (Dockerfile), so reading a video asks no other host.
 */

export interface VideoStills {
  /** JPEG, in the order of the film. */
  frames: Buffer[];
  seconds: number | null;
  /** It has a sound track with something on it. */
  sound: boolean;
}

/** `maxSeconds` of the sound as an Ogg voice note, when it is asked for. */
type Cut = VideoStills & { audio: Buffer | null };

export const VIDEO_LIMITS = { minFrames: 3, maxFrames: 8, secondsPerFrame: 4, longSide: 1280, leashMs: 30_000, maxPixels: 40_000_000 } as const;

/** Below this peak a track is silence: a muted recording still carries one. */
const SILENT_DB = -45;

/** The container by its bytes: MP4 and MOV are one family, WebM another, a voice note is Ogg. Null = none we take. */
export function containerOf(body: Buffer): 'mov' | 'matroska' | 'ogg' | null {
  if (body.length < 12) return null;
  if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(body.toString('latin1', 4, 8))) return 'mov';
  if (body.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  return body.readUInt32BE(0) === 0x1a45dfa3 ? 'matroska' : null;
}

/** The moments to look at: the middle of each equal slice — a film's first frame is a floor or a blur more often than the cargo. */
export function momentsOf(seconds: number | null): number[] {
  if (seconds === null || !(seconds > 0)) return [0, 1, 3, 8];
  const n = Math.min(VIDEO_LIMITS.maxFrames, Math.max(VIDEO_LIMITS.minFrames, Math.ceil(seconds / VIDEO_LIMITS.secondsPerFrame)));
  return Array.from({ length: n }, (_, i) => Number((((i + 0.5) * seconds) / n).toFixed(2)));
}

/** Length and sound, out of what ffmpeg prints about the file. */
export function readProbe(stderr: string): { seconds: number | null; sound: boolean } {
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/u.exec(stderr);
  const peak = /max_volume: (-?\d+(?:\.\d+)?|-inf) dB/u.exec(stderr);
  // A track we could not measure counts as heard: «there is speech nobody listened to» is the safe side.
  const sound = /Stream #0:\d+.*: Audio:/u.test(stderr) && (peak === null || Number(peak[1]) > SILENT_DB);
  return { seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null, sound };
}

/** One ffmpeg run. Never throws for the file's sake — a bad file is an exit code; a missing binary does throw. */
function ffmpeg(args: string[], signal: AbortSignal): Promise<{ code: number | null; out: Buffer; err: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-nostdin', '-threads', '2', '-max_pixels', String(VIDEO_LIMITS.maxPixels), '-protocol_whitelist', 'file', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      killSignal: 'SIGKILL',
      // Nothing of ours is a stranger's file's business: no keys, no database address.
      env: { PATH: process.env.PATH ?? '' } as unknown as NodeJS.ProcessEnv,
    });
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (b: Buffer) => out.push(b));
    p.stderr.on('data', (b: Buffer) => {
      err = (err + b.toString('utf8')).slice(-20_000);
    });
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out: Buffer.concat(out), err }));
  });
}

type Failed = { ok: false; reason: 'broken' | 'ai_timeout' };

/** The bytes in a folder of their own, one leash over everything done to them, and the folder gone afterwards. */
async function withFile<T>(body: Buffer, work: (input: string[], signal: AbortSignal) => Promise<T | Failed>): Promise<T | Failed> {
  const format = containerOf(body);
  if (!format) return { ok: false, reason: 'broken' };
  const dir = await mkdtemp(join(tmpdir(), 'gsr-video-'));
  const signal = AbortSignal.timeout(VIDEO_LIMITS.leashMs);
  try {
    const file = join(dir, 'in');
    await writeFile(file, body);
    return await work(['-f', format, '-i', file], signal);
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: 'ai_timeout' };
    logger.error({ err }, '[agent-read] ffmpeg did not run');
    return { ok: false, reason: 'broken' };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

const probed = async (input: string[], signal: AbortSignal) =>
  readProbe((await ffmpeg([...input, '-map', '0:a:0?', '-af', 'volumedetect', '-f', 'null', '-'], signal)).err);

/** A voice note's length, and whether anything is on it. */
export function soundOf(body: Buffer): Promise<{ ok: true; seconds: number; sound: boolean } | Failed> {
  return withFile(body, async (input, signal) => {
    const p = await probed(input, signal);
    return p.seconds === null ? { ok: false, reason: 'broken' } : { ok: true, seconds: p.seconds, sound: p.sound };
  });
}

/** Cut the film into stills; `reason` in the reading's own vocabulary when it cannot be. */
export function videoStills(body: Buffer, opts: { audioMaxSec?: number } = {}): Promise<{ ok: true; video: Cut } | Failed> {
  return withFile(body, async (input, signal) => {
    const probe = await probed(input, signal);
    const frames: Buffer[] = [];
    const side = VIDEO_LIMITS.longSide;
    const scale = `scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease`;
    for (const at of momentsOf(probe.seconds)) {
      const still = await ffmpeg(['-ss', String(at), ...input, '-map', '0:v:0', '-frames:v', '1', '-vf', scale, '-q:v', '4', '-c:v', 'mjpeg', '-f', 'image2pipe', '-'], signal);
      if (still.out.length > 0) frames.push(still.out);
    }
    if (frames.length === 0) return { ok: false, reason: 'broken' };
    let audio: Buffer | null = null;
    if (opts.audioMaxSec && probe.sound && probe.seconds !== null && probe.seconds <= opts.audioMaxSec) {
      const track = await ffmpeg([...input, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '24k', '-f', 'ogg', '-'], signal);
      if (track.out.length > 0) audio = track.out;
    }
    return { ok: true, video: { frames, ...probe, audio } };
  });
}
