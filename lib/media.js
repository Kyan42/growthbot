import fs from "node:fs";
import { execFile, execFileSync, spawn } from "node:child_process";

const MAX_FFMPEG_CONCURRENT = 2;
const FFMPEG_TIMEOUT_MS = 35_000;
// A stitched multi-clip render decodes up to 8 inputs, so it gets a longer (still hard) ceiling.
const FFMPEG_STITCH_TIMEOUT_MS = 45_000;
const FFPROBE_TIMEOUT_MS = 10_000;
const MAX_DURATION_SEC = 35;

// Limits of a multi-clip cut: how many segments Rover stitches, how short one may be, how long they may run together.
export const MAX_CUT_SEGMENTS = 8;
export const MIN_SEGMENT_SEC = 0.4;
export const MAX_STITCHED_CUT_SEC = 45;

let activeJobs = 0;
const queue = [];

let drawtextSupport = null;

/** Does the local ffmpeg build have the drawtext filter (burned-in text)? Checked once, then cached. */
export function hasDrawtextFilter() {
  if (drawtextSupport === null) {
    try {
      const out = execFileSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8", timeout: 5000 });
      drawtextSupport = /\bdrawtext\b/.test(out);
    } catch {
      drawtextSupport = false;
    }
  }
  return drawtextSupport;
}

const SUPPORTS_DRAWTEXT = hasDrawtextFilter();

function enqueue(fn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      activeJobs++;
      try {
        resolve(await fn());
      } catch (err) {
        reject(err);
      } finally {
        activeJobs--;
        const next = queue.shift();
        if (next) next();
      }
    };
    if (activeJobs < MAX_FFMPEG_CONCURRENT) run();
    else queue.push(run);
  });
}

function execSafe(cmd, args, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, ...(signal ? { signal } : {}) }, (err, stdout, stderr) => {
      if (err) {
        if (err.name === "AbortError" || signal?.aborted) return reject(new Error(`${cmd} was cancelled.`));
        const msg = err.killed ? `${cmd} timed out after ${Math.round(timeoutMs / 1000)}s` : (stderr || err.message).slice(0, 400);
        return reject(new Error(msg));
      }
      resolve({ stdout, stderr });
    });
  });
}

function findFontFile() {
  const candidates = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc"
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const FONT_PATH = findFontFile();

export async function probeVideo(filePath, opts = {}) {
  const maxDuration = opts.maxDurationSec === undefined ? MAX_DURATION_SEC : opts.maxDurationSec;
  const { stdout } = await execSafe(
    "ffprobe",
    [
      "-v", "error",
      "-protocol_whitelist", "file,pipe",
      "-show_entries", "format=duration,size,format_name:stream=codec_type,codec_name,width,height,r_frame_rate",
      "-of", "json",
      filePath
    ],
    FFPROBE_TIMEOUT_MS
  );
  const parsed = JSON.parse(stdout || "{}");
  const streams = parsed.streams || [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  const duration = Number(parsed.format?.duration || 0);
  const size = Number(parsed.format?.size || 0);

  if (!video || !video.width || !video.height) {
    throw new Error("File does not contain a valid video stream.");
  }
  if (!Number.isFinite(duration) || duration <= 0.4) {
    throw new Error("Video is too short (must be at least 0.5 seconds).");
  }
  if (maxDuration != null && duration > maxDuration) {
    throw new Error(`Video is ${duration.toFixed(1)}s — hosted sandbox accepts clips up to 30 seconds (run locally for multi-hour footage folders).`);
  }

  return {
    width: Number(video.width),
    height: Number(video.height),
    duration,
    size,
    hasAudio: Boolean(audio),
    videoCodec: video.codec_name || "unknown",
    audioCodec: audio?.codec_name || null
  };
}

// Still-image codecs ffprobe reports for .png / .jpg / .webp / .gif files. A video renamed to "logo.png" is not one.
const IMAGE_CODECS = new Set(["png", "apng", "mjpeg", "jpegls", "webp", "gif"]);

/**
 * Probe one Brand & Edit asset: an audio file (SFX / music) or a still image (icon / logo / overlay).
 * Same hardening as probeVideo (file-only protocols, 10s timeout). Throws when the file is not what its kind says,
 * so a corrupt or mislabelled file is skipped by the scanner instead of failing later inside a render.
 *  - "audio"  -> { durationSec, hasAudio: true, sizeBytes, codec }
 *  - "visual" -> { width, height, sizeBytes, codec }
 */
export async function probeBrandAsset(filePath, kind) {
  const { stdout } = await execSafe(
    "ffprobe",
    [
      "-v", "error",
      "-protocol_whitelist", "file,pipe",
      "-show_entries", "format=duration,size,format_name:stream=codec_type,codec_name,width,height",
      "-of", "json",
      filePath
    ],
    FFPROBE_TIMEOUT_MS
  );
  const parsed = JSON.parse(stdout || "{}");
  const streams = parsed.streams || [];
  const size = Number(parsed.format?.size || 0);
  const sizeBytes = Number.isFinite(size) && size > 0 ? size : null;

  if (kind === "audio") {
    const audio = streams.find((s) => s.codec_type === "audio");
    const duration = Number(parsed.format?.duration || 0);
    if (!audio) throw new Error("File does not contain an audio stream.");
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("Audio file has no readable duration.");
    return { durationSec: duration, hasAudio: true, sizeBytes, codec: audio.codec_name || "unknown" };
  }

  const image = streams.find((s) => s.codec_type === "video");
  const width = Number(image?.width);
  const height = Number(image?.height);
  if (!image || !(width > 0) || !(height > 0)) throw new Error("File is not a readable image.");
  if (!IMAGE_CODECS.has(image.codec_name)) throw new Error("File is not a still image.");
  return { width, height, sizeBytes, codec: image.codec_name };
}

export function prepareForAstra(inputPath, outputPath, hasAudio, opts = {}) {
  const startSec = Math.max(0, Number(opts.startSec || 0));
  const maxLen = Math.min(90, Math.max(2, Number(opts.maxLengthSec || 30)));
  return enqueue(async () => {
    const args = [
      "-y", "-hide_banner", "-loglevel", "error",
      "-protocol_whitelist", "file,pipe"
    ];
    if (startSec > 0) args.push("-ss", startSec.toFixed(2));
    args.push(
      "-i", inputPath,
      "-t", maxLen.toFixed(2),
      "-vf", "scale='min(540,iw)':-2",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p"
    );
    if (hasAudio) {
      args.push("-c:a", "aac", "-b:a", "96k");
    } else {
      args.push("-an");
    }
    args.push("-movflags", "+faststart", outputPath);
    await execSafe("ffmpeg", args, FFMPEG_TIMEOUT_MS, opts.signal);
  });
}

// ---------------------------------------------------------------------------
// Whole-footage highlight scout: find the moments worth watching in a long recording, locally and for free
// ---------------------------------------------------------------------------

const SCOUT_SAMPLE_RATE = 2000;       // Hz, mono s16le: plenty to see where a recording gets loud
const SCOUT_AUDIO_PEAKS = 4;          // windows chosen by audio energy; the rest are timeline coverage
const SCOUT_PEAK_MARGIN = 1.2;        // a bucket is a "peak" only when its RMS is ~1.6 dB or more above the mean
const SCOUT_SILENCE_RMS = 3;          // int16 units (~ -80 dBFS): a track that never rises above this is silent
const SCOUT_COVER_FROM = 0.04;        // timeline-coverage windows stay inside [4% .. 92%] of the recording
const SCOUT_COVER_TO = 0.92;
const SCOUT_REEL_TIMEOUT_MS = 60_000;

/**
 * Decode a file's first audio track to 2 kHz mono PCM and reduce it to one RMS value per second, in constant
 * memory: chunks are folded into the running bucket as they arrive and never kept (a 4-hour recording is ~57 MB
 * of PCM but only 14,400 numbers here). argv-only spawn, file-only protocols. The process gets SIGTERM, then
 * SIGKILL, when `timeoutMs` passes, `signal` aborts or `isCancelled()` turns true.
 * Resolves { buckets, timedOut, cancelled, failed }; never rejects.
 */
function audioEnergyBuckets(inputPath, { timeoutMs, signal, isCancelled }) {
  return new Promise((resolve) => {
    const buckets = [];
    let child;
    try {
      child = spawn("ffmpeg", [
        "-nostdin", "-hide_banner", "-loglevel", "error",
        "-protocol_whitelist", "file,pipe",
        "-i", inputPath,
        "-vn", "-ac", "1", "-ar", String(SCOUT_SAMPLE_RATE),
        "-f", "s16le", "pipe:1"
      ], { shell: false, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    } catch {
      resolve({ buckets, timedOut: false, cancelled: false, failed: true });
      return;
    }

    let sumSquares = 0;
    let samples = 0;
    let carry = -1; // the low byte of a sample split across two chunks, or -1
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    let killTimer = null;

    const stop = () => {
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
      if (!killTimer) {
        killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } }, 2000);
        killTimer.unref?.();
      }
    };
    const cancel = () => { if (!cancelled) { cancelled = true; stop(); } };
    const timeoutTimer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    timeoutTimer.unref?.();
    const pollTimer = isCancelled ? setInterval(() => { if (isCancelled()) cancel(); }, 200) : null;
    pollTimer?.unref?.();
    if (signal?.aborted || isCancelled?.()) cancel();
    else signal?.addEventListener("abort", cancel, { once: true });

    const addSample = (value) => {
      sumSquares += value * value;
      if (++samples === SCOUT_SAMPLE_RATE) {
        buckets.push(Math.sqrt(sumSquares / samples));
        sumSquares = 0;
        samples = 0;
      }
    };
    child.stdout.on("data", (chunk) => {
      let i = 0;
      if (carry >= 0 && chunk.length) {
        addSample(((chunk[0] << 8) | carry) << 16 >> 16);
        carry = -1;
        i = 1;
      }
      const end = i + ((chunk.length - i) & ~1);
      for (; i < end; i += 2) addSample(chunk.readInt16LE(i));
      if (i < chunk.length) carry = chunk[i];
    });
    child.stdout.on("error", () => {});

    const settle = (code, spawnFailed = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      if (pollTimer) clearInterval(pollTimer);
      signal?.removeEventListener("abort", cancel);
      // A trailing partial second still counts when it is at least half a second long.
      if (samples >= SCOUT_SAMPLE_RATE / 2) buckets.push(Math.sqrt(sumSquares / samples));
      resolve({ buckets, timedOut, cancelled, failed: spawnFailed || (code !== 0 && !timedOut && !cancelled) });
    };
    child.on("error", () => settle(null, true));
    child.on("close", (code) => settle(code));
  });
}

// Evenly spaced windows across [4% .. 92%] of the recording: as many as fit with `minGapSec` between starts.
function evenCoverageStarts(duration, windowSec, windowCount, minGapSec) {
  const lo = duration * SCOUT_COVER_FROM;
  const lastStart = Math.max(lo, duration * SCOUT_COVER_TO - windowSec);
  for (let n = windowCount; n > 1; n--) {
    const step = (lastStart - lo) / (n - 1);
    if (step >= minGapSec) return Array.from({ length: n }, (_, i) => lo + i * step);
  }
  return [Math.max(0, (duration - windowSec) / 2)];
}

/**
 * Pick the moments of a long recording worth showing to GPT-6.3 Astra, without any model call.
 * Returns up to `windowCount` non-overlapping `windowSec`-second windows spanning the whole file:
 *  - with audio: the (up to) 4 loudest moments by 1-second RMS energy, each window starting a little before its
 *    peak so the build-up is in it, then evenly placed "timeline coverage" windows in the largest stretches
 *    nothing else covers, so quiet visual moments are seen too;
 *  - without audio (or when the track is silent, cannot be decoded, or decoding times out): evenly spaced windows
 *    across [4% .. 92%] of the file.
 * Window starts are always at least `minGapSec` apart, so one long yell cannot take every slot. A recording too
 * short to fit `windowCount` windows that far apart gets fewer.
 * `opts.signal` / `opts.isCancelled` stop the audio decode; a cancelled scout throws.
 * Resolves { strategy, durationSec, totalReelSec, windows: [{ index, sourceStart, sourceEnd, reelStart, reelEnd,
 * reason, energyDb }] } — windows in source order, with the offsets each one has inside the stitched scout reel.
 */
export async function scoutLongVideo(inputPath, meta, opts = {}) {
  const duration = Number(meta?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Cannot scout a video without a known duration.");
  const windowCount = Math.max(1, Math.min(12, Math.trunc(Number(opts.windowCount ?? 6)) || 6));
  const windowSec = Math.min(duration, Math.max(1, Number(opts.windowSec ?? 15) || 15));
  const timeoutMs = Math.max(1000, Number(opts.timeoutMs ?? 90_000) || 90_000);
  const minGapSec = Math.max(windowSec + 5, Math.floor(duration / (windowCount * 2.2)));
  const maxStart = Math.max(0, duration - windowSec);
  const clampStart = (start) => round2(Math.min(Math.max(start, 0), maxStart));

  const picked = []; // { start, reason, energyDb }
  const farEnough = (start) => picked.every((w) => Math.abs(w.start - start) >= minGapSec);
  let strategy = "timeline-coverage";

  if (meta?.hasAudio) {
    const audio = await audioEnergyBuckets(inputPath, { timeoutMs, signal: opts.signal, isCancelled: opts.isCancelled });
    if (audio.cancelled || opts.signal?.aborted || opts.isCancelled?.()) throw new Error("Footage scouting was cancelled.");
    const buckets = audio.timedOut || audio.failed ? [] : audio.buckets;
    let loudest = 0;
    let total = 0;
    for (const rms of buckets) {
      total += rms;
      if (rms > loudest) loudest = rms;
    }
    const mean = buckets.length ? total / buckets.length : 0;
    if (loudest > SCOUT_SILENCE_RMS && mean > 0) {
      // Loudest seconds first; an equally loud second later in the file never displaces an earlier one.
      const order = [];
      for (let sec = 0; sec < buckets.length; sec++) {
        if (buckets[sec] >= mean * SCOUT_PEAK_MARGIN) order.push(sec);
      }
      order.sort((a, b) => buckets[b] - buckets[a] || a - b);
      for (const sec of order) {
        if (picked.length >= Math.min(SCOUT_AUDIO_PEAKS, windowCount)) break;
        const start = clampStart(sec - Math.floor(windowSec * 0.35));
        if (!farEnough(start)) continue;
        const energyDb = Number((20 * Math.log10(buckets[sec] / mean)).toFixed(1));
        picked.push({ start, reason: `audio peak (${energyDb >= 0 ? "+" : ""}${energyDb.toFixed(1)} dB vs avg)`, energyDb });
      }
    }
  }

  if (picked.length) {
    strategy = "audio-peaks";
    // Fill the remaining slots in the middle of the largest stretches no window covers yet.
    const lo = duration * SCOUT_COVER_FROM;
    const hi = duration * SCOUT_COVER_TO;
    while (picked.length < windowCount) {
      const taken = picked.map((w) => [w.start, w.start + windowSec]).sort((a, b) => a[0] - b[0]);
      const gaps = [];
      let cursor = lo;
      for (const [from, to] of taken) {
        if (from > cursor) gaps.push([cursor, Math.min(from, hi)]);
        cursor = Math.max(cursor, to);
      }
      if (hi > cursor) gaps.push([cursor, hi]);
      const spot = gaps
        .filter(([from, to]) => to - from >= windowSec)
        .sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))
        .map(([from, to]) => clampStart(from + (to - from - windowSec) / 2))
        .find(farEnough);
      if (spot === undefined) break;
      picked.push({ start: spot, reason: "timeline coverage", energyDb: null });
    }
  } else {
    for (const start of evenCoverageStarts(duration, windowSec, windowCount, minGapSec)) {
      picked.push({ start: clampStart(start), reason: "timeline coverage", energyDb: null });
    }
  }

  picked.sort((a, b) => a.start - b.start);
  let reelCursor = 0;
  const windows = picked.map((w, index) => {
    const sourceStart = w.start;
    const sourceEnd = round2(Math.min(duration, sourceStart + windowSec));
    const length = Number((sourceEnd - sourceStart).toFixed(2));
    const reelStart = reelCursor;
    reelCursor = round2(reelCursor + length);
    return { index, sourceStart, sourceEnd, reelStart, reelEnd: reelCursor, reason: w.reason, energyDb: w.energyDb };
  });
  return { strategy, durationSec: Number(duration.toFixed(2)), totalReelSec: reelCursor, windows };
}

/**
 * Stitch the scouted windows into one compact "Highlight Scout Reel" for GPT-6.3 Astra, in ONE ffmpeg process.
 * Every window is its own input with an input-side seek (`-ss <start> -t <length> -i <file>`), so reaching hour 3
 * of a 4-hour recording costs a keyframe seek, not a decode of everything before it. Each segment is normalised
 * (540px wide at most, even dimensions, 30 fps, 48 kHz stereo) so concat always receives identical streams.
 * Runs in the shared render queue with a hard 60s timeout; `opts.signal` stops it early.
 */
export function buildScoutReel(inputPath, windows, outputPath, hasAudio, opts = {}) {
  const parts = (Array.isArray(windows) ? windows : [])
    .map((w) => ({ start: Number(w?.sourceStart), length: Number(w?.sourceEnd) - Number(w?.sourceStart) }))
    .filter((p) => Number.isFinite(p.start) && p.start >= 0 && Number.isFinite(p.length) && p.length > 0);
  if (!parts.length) return Promise.reject(new Error("A scout reel needs at least one window."));

  return enqueue(async () => {
    const args = ["-y", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file,pipe"];
    const chains = [];
    const concatInputs = [];
    parts.forEach((part, i) => {
      args.push("-ss", part.start.toFixed(2), "-t", part.length.toFixed(2), "-i", inputPath);
      chains.push(`[${i}:v:0]scale='min(540,iw)':-2:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30,setsar=1,setpts=PTS-STARTPTS[v${i}]`);
      concatInputs.push(`[v${i}]`);
      if (hasAudio) {
        chains.push(`[${i}:a:0]${CUT_AUDIO_FORMAT},asetpts=PTS-STARTPTS[a${i}]`);
        concatInputs.push(`[a${i}]`);
      }
    });
    chains.push(`${concatInputs.join("")}concat=n=${parts.length}:v=1:a=${hasAudio ? 1 : 0}[vout]${hasAudio ? "[aout]" : ""}`);
    args.push("-filter_complex", chains.join(";"), "-map", "[vout]");
    if (hasAudio) args.push("-map", "[aout]");
    args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p");
    if (hasAudio) args.push("-c:a", "aac", "-b:a", "96k");
    else args.push("-an");
    args.push("-movflags", "+faststart", outputPath);
    await execSafe("ffmpeg", args, SCOUT_REEL_TIMEOUT_MS, opts.signal);
  });
}

// Every audio chain that involves a brand asset is pinned to 48 kHz stereo first. Left to negotiate on its own,
// amix settles on the asset's format, and one mono 44.1 kHz SFX would turn the whole cut's audio mono.
const CUT_AUDIO_FORMAT = "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo";

// The path itself when it names a regular file on disk, otherwise null.
function existingFile(filePath) {
  if (typeof filePath !== "string" || !filePath) return null;
  try {
    return fs.statSync(filePath).isFile() ? filePath : null;
  } catch {
    return null;
  }
}

function escapeDrawtext(text) {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\u2019")
    .replace(/%/g, "\\%")
    .replace(/\r?\n/g, " ")
    .trim()
    .slice(0, 64);
}

function finiteSeconds(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * One segment's window clamped into its source clip: start lands in [0, duration - 0.4] and end in
 * [start + 0.4, duration], both rounded to 2 decimals. Without a usable `durationSec` only the lower bounds apply.
 * Returns { start, end }, or null when start / end are not numbers, end is not after start, or the clip itself
 * is shorter than the 0.4s minimum.
 */
export function clampSegmentWindow(start, end, durationSec) {
  const rawStart = finiteSeconds(start);
  const rawEnd = finiteSeconds(end);
  if (rawStart === null || rawEnd === null || rawEnd <= rawStart) return null;

  const duration = finiteSeconds(durationSec);
  let s = Math.max(0, rawStart);
  let e = rawEnd;
  if (duration !== null && duration > 0) {
    if (duration < MIN_SEGMENT_SEC) return null;
    const lastFrame = Math.floor(duration * 100) / 100; // never round a window past the end of the clip
    s = round2(Math.min(s, lastFrame - MIN_SEGMENT_SEC));
    e = round2(Math.min(Math.max(e, s + MIN_SEGMENT_SEC), lastFrame));
  } else {
    s = round2(s);
    e = round2(Math.max(e, s + MIN_SEGMENT_SEC));
  }
  return { start: Math.max(0, s), end: e };
}

// The video chain every stitched segment goes through, so concat always receives identical streams.
const SEGMENT_VIDEO_FORMAT = "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,fps=30,setsar=1,format=yuv420p";

/**
 * Multi-clip render: trims every segment, normalises it to 720x1280 / 30 fps / yuv420p with 48 kHz stereo audio,
 * and concatenates them in order in ONE ffmpeg process. A segment with no audio track (or any segment when
 * keepAudio is off) gets generated silence of exactly its own length, so silent screen recordings and live-audio
 * gameplay stitch together without concat ever seeing a missing stream. Hook text, the brand overlay and the brand
 * audio track are applied to the finished timeline, exactly as on a single-clip cut.
 */
async function renderStitchedCut({ segments, outputMp4, outputCover, hookOverlay, keepAudio, overlayImagePath, audioTrackPath }) {
  if (segments.length > MAX_CUT_SEGMENTS) throw new Error(`A stitched cut can use at most ${MAX_CUT_SEGMENTS} segments.`);

  // Clamp every window into its clip and keep the whole cut inside the 45s budget.
  const parts = [];
  let total = 0;
  segments.forEach((seg, index) => {
    const file = existingFile(seg?.inputPath);
    if (!file) throw new Error(`Segment ${index + 1}: the source clip is not a file on disk.`);
    const window = clampSegmentWindow(seg.start, seg.end, seg.duration);
    if (!window) throw new Error(`Segment ${index + 1}: start and end must be seconds inside the clip, with end after start.`);
    const room = round2(MAX_STITCHED_CUT_SEC - total);
    const length = round2(Math.min(window.end - window.start, room));
    if (length < MIN_SEGMENT_SEC) throw new Error(`Segments run past the ${MAX_STITCHED_CUT_SEC}s limit of a stitched cut.`);
    total = round2(total + length);
    parts.push({ file, start: window.start, length, withAudio: Boolean(keepAudio && seg.hasAudio) });
  });

  const overlayFile = existingFile(overlayImagePath);
  const audioFile = existingFile(audioTrackPath);
  const anyClipAudio = parts.some((part) => part.withAudio);
  const totalText = total.toFixed(2);

  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  // One input per segment, trimmed on the input side; the same file may be opened more than once.
  for (const part of parts) {
    args.push("-protocol_whitelist", "file,pipe", "-ss", part.start.toFixed(2), "-t", part.length.toFixed(2), "-i", part.file);
  }
  let nextInput = parts.length;
  let overlayInput = null;
  let audioInput = null;
  if (overlayFile) {
    args.push("-protocol_whitelist", "file,pipe", "-i", overlayFile);
    overlayInput = nextInput++;
  }
  if (audioFile) {
    args.push("-protocol_whitelist", "file,pipe", "-i", audioFile);
    audioInput = nextInput++;
  }

  const graph = [];
  const concatInputs = [];
  parts.forEach((part, i) => {
    const len = part.length.toFixed(2);
    graph.push(`[${i}:v:0]${SEGMENT_VIDEO_FORMAT},trim=duration=${len},setpts=PTS-STARTPTS[v${i}]`);
    concatInputs.push(`[v${i}]`);
    if (!anyClipAudio) return;
    graph.push(part.withAudio
      // Padded then trimmed: the segment's audio is exactly as long as its picture, even if the track ends early.
      ? `[${i}:a:0]${CUT_AUDIO_FORMAT},asetpts=PTS-STARTPTS,apad=whole_dur=${len},atrim=duration=${len}[a${i}]`
      : `anullsrc=r=48000:cl=stereo,${CUT_AUDIO_FORMAT},atrim=duration=${len}[a${i}]`);
    concatInputs.push(`[a${i}]`);
  });
  // With no clip audio at all the cut is concatenated video-only: nothing silent is encoded into the export.
  graph.push(anyClipAudio
    ? `${concatInputs.join("")}concat=n=${parts.length}:v=1:a=1[vcat][acat]`
    : `${concatInputs.join("")}concat=n=${parts.length}:v=1:a=0[vcat]`);

  let videoLabel = "[vcat]";
  const cleanHook = escapeDrawtext(hookOverlay);
  let overlayApplied = false;
  if (cleanHook && FONT_PATH && SUPPORTS_DRAWTEXT) {
    graph.push(
      `${videoLabel}drawtext=fontfile='${FONT_PATH}':text='${cleanHook}':fontcolor=white:fontsize=36:borderw=4:bordercolor=black@0.85:x=(w-text_w)/2:y=210:enable='between(t,0,2.8)'[vhook]`
    );
    videoLabel = "[vhook]";
    overlayApplied = true;
  }
  if (overlayInput !== null) {
    graph.push(`[${overlayInput}:v:0]scale=120:-1[brand]`);
    graph.push(`${videoLabel}[brand]overlay=W-w-32:H-h-140[vout]`);
    videoLabel = "[vout]";
  }

  // "mixed": clip audio + asset; "replaced": asset only; "original": clip audio only; "none": silent export.
  let audioLabel = null;
  let audioMode = "none";
  if (audioInput !== null && anyClipAudio) {
    graph.push(`[${audioInput}:a:0]${CUT_AUDIO_FORMAT},volume=0.45[brandaudio]`);
    graph.push("[acat][brandaudio]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]");
    audioLabel = "[aout]";
    audioMode = "mixed";
  } else if (audioInput !== null) {
    // Every segment is silent: the asset becomes the soundtrack, padded (or cut) to the length of the whole cut.
    graph.push(`[${audioInput}:a:0]${CUT_AUDIO_FORMAT},apad=whole_dur=${totalText},atrim=duration=${totalText}[aout]`);
    audioLabel = "[aout]";
    audioMode = "replaced";
  } else if (anyClipAudio) {
    audioLabel = "[acat]";
    audioMode = "original";
  }

  args.push("-filter_complex", graph.join(";"), "-map", videoLabel);
  if (audioLabel) args.push("-map", audioLabel);
  args.push(
    "-t", totalText,
    "-r", "30",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p"
  );
  if (audioLabel) {
    args.push("-c:a", "aac", "-b:a", "128k");
  } else {
    args.push("-an");
  }
  args.push("-movflags", "+faststart", outputMp4);

  await execSafe("ffmpeg", args, FFMPEG_STITCH_TIMEOUT_MS);

  const coverOffset = Math.min(Math.max(0.5, total * 0.25), Math.max(0.1, total - 0.1));
  await execSafe(
    "ffmpeg",
    [
      "-y", "-hide_banner", "-loglevel", "error",
      "-protocol_whitelist", "file,pipe",
      "-ss", coverOffset.toFixed(2),
      "-i", outputMp4,
      "-vframes", "1",
      outputCover
    ],
    FFPROBE_TIMEOUT_MS
  );

  return {
    start: 0,
    end: total,
    durationSec: total,
    segmentCount: parts.length,
    overlayApplied,
    overlayImageApplied: Boolean(overlayFile),
    audioTrackApplied: Boolean(audioFile),
    audioMode
  };
}

/**
 * Render one 9:16 (720x1280) H.264 cut plus its cover PNG.
 *  - Single clip (default): `inputPath` trimmed to trimStart..trimEnd.
 *  - Multi-clip: pass `segments` — 1 to 8 of { inputPath, start, end, duration, hasAudio }, where `duration` and
 *    `hasAudio` describe that segment's source clip. They are stitched in order (45s at most in total), and the
 *    result reports { start: 0, end, durationSec, segmentCount, ... }. inputPath / trimStart / trimEnd are ignored.
 * hookOverlay, overlayImagePath, audioTrackPath and keepAudio mean the same thing in both modes.
 */
export function renderTikTokCut({
  inputPath,
  outputMp4,
  outputCover,
  trimStart = 0,
  trimEnd = 15,
  duration = 15,
  hookOverlay = "",
  keepAudio = true,
  hasAudio = false,
  overlayImagePath = null,
  audioTrackPath = null,
  segments = null
}) {
  if (Array.isArray(segments) && segments.length >= 1) {
    return enqueue(() => renderStitchedCut({ segments, outputMp4, outputCover, hookOverlay, keepAudio, overlayImagePath, audioTrackPath }));
  }
  return enqueue(async () => {
    const start = Math.max(0, Math.min(Number(trimStart) || 0, Math.max(0, duration - 1)));
    const end = Math.max(start + 1, Math.min(Number(trimEnd) || duration, duration));
    const clipLen = Math.min(30, Math.max(1, end - start));

    // Scale and center-crop/fit into crisp 9:16 (720x1280) with subtle blurred pillarbox if landscape, or full-bleed if vertical
    const filters = [
      "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280"
    ];

    const cleanHook = escapeDrawtext(hookOverlay);
    let overlayApplied = false;
    if (cleanHook && FONT_PATH && SUPPORTS_DRAWTEXT) {
      filters.push(
        `drawtext=fontfile='${FONT_PATH}':text='${cleanHook}':fontcolor=white:fontsize=36:borderw=4:bordercolor=black@0.85:x=(w-text_w)/2:y=210:enable='between(t,0,2.8)'`
      );
      overlayApplied = true;
    }

    // Optional Brand & Edit assets. A path that is not a file on disk is ignored, never an error.
    const overlayFile = existingFile(overlayImagePath);
    const audioFile = existingFile(audioTrackPath);
    const keepOriginalAudio = Boolean(keepAudio && hasAudio);
    // "mixed": clip audio + asset; "replaced": asset only; "original": clip audio only; "none": silent export.
    let audioMode = keepOriginalAudio ? "original" : "none";

    const args = [
      "-y", "-hide_banner", "-loglevel", "error",
      "-protocol_whitelist", "file,pipe",
      "-ss", start.toFixed(2),
      "-i", inputPath
    ];

    if (!overlayFile && !audioFile) {
      args.push(
        "-t", clipLen.toFixed(2),
        "-vf", filters.join(","),
        "-r", "30",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p"
      );
      if (keepOriginalAudio) {
        args.push("-c:a", "aac", "-b:a", "128k");
      } else {
        args.push("-an");
      }
    } else {
      // Every extra input comes BEFORE -t, so -t stays an output option and still trims the cut.
      let nextInput = 1;
      let overlayInput = null;
      let audioInput = null;
      if (overlayFile) {
        args.push("-protocol_whitelist", "file,pipe", "-i", overlayFile);
        overlayInput = nextInput++;
      }
      if (audioFile) {
        args.push("-protocol_whitelist", "file,pipe", "-i", audioFile);
        audioInput = nextInput++;
      }

      // Same video chain as the plain path (crop + hook text), then the icon in the bottom-right safe area:
      // clear of TikTok's right-hand action rail and of the caption block along the bottom.
      const graph = [];
      if (overlayInput !== null) {
        graph.push(`[0:v]${filters.join(",")}[base]`);
        graph.push(`[${overlayInput}:v:0]scale=120:-1[brand]`);
        graph.push("[base][brand]overlay=W-w-32:H-h-140[vout]");
      } else {
        graph.push(`[0:v]${filters.join(",")}[vout]`);
      }

      let audioMap = null;
      if (audioInput !== null && keepOriginalAudio) {
        // Clip audio at full level, the asset underneath it at 45%. normalize=0 keeps those two levels as written
        // (amix would otherwise halve both); the clip's own audio decides how long the mix runs.
        graph.push(`[0:a:0]${CUT_AUDIO_FORMAT}[clipaudio]`);
        graph.push(`[${audioInput}:a:0]${CUT_AUDIO_FORMAT},volume=0.45[brandaudio]`);
        graph.push("[clipaudio][brandaudio]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]");
        audioMap = "[aout]";
        audioMode = "mixed";
      } else if (audioInput !== null) {
        // Silent clip (or original audio switched off): the asset becomes the soundtrack. It is padded to the cut
        // length first, so a one-second SFX can never make -shortest end the video early.
        graph.push(`[${audioInput}:a:0]${CUT_AUDIO_FORMAT},apad=whole_dur=${clipLen.toFixed(2)}[aout]`);
        audioMap = "[aout]";
        audioMode = "replaced";
      } else if (keepOriginalAudio) {
        audioMap = "0:a:0";
      }

      args.push("-filter_complex", graph.join(";"), "-map", "[vout]");
      if (audioMap) args.push("-map", audioMap);
      args.push(
        "-t", clipLen.toFixed(2),
        "-r", "30",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p"
      );
      if (audioMap) {
        args.push("-c:a", "aac", "-b:a", "128k");
      } else {
        args.push("-an");
      }
      if (audioMode === "replaced") args.push("-shortest");
    }
    args.push("-movflags", "+faststart", outputMp4);

    await execSafe("ffmpeg", args, FFMPEG_TIMEOUT_MS);

    const coverOffset = Math.min(Math.max(0.5, clipLen * 0.25), Math.max(0.1, clipLen - 0.1));
    await execSafe(
      "ffmpeg",
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-protocol_whitelist", "file,pipe",
        "-ss", coverOffset.toFixed(2),
        "-i", outputMp4,
        "-vframes", "1",
        outputCover
      ],
      FFPROBE_TIMEOUT_MS
    );

    return {
      start,
      end: start + clipLen,
      durationSec: Number(clipLen.toFixed(2)),
      overlayApplied,
      // What was really composited, so callers report the render that happened rather than the one requested.
      overlayImageApplied: Boolean(overlayFile),
      audioTrackApplied: Boolean(audioFile),
      audioMode
    };
  });
}

export function getQueueStatus() {
  return { activeJobs, queuedJobs: queue.length, maxConcurrent: MAX_FFMPEG_CONCURRENT };
}
