#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { probeVideo, prepareForAstra, renderTikTokCut, getQueueStatus, clampSegmentWindow, scoutLongVideo, buildScoutReel } from "./lib/media.js";
import { runAstraAnalysis, runBlindReferenceAnalysis, steerAstraSession, normalizeMemoryRules } from "./lib/astra.js";
import { buildZip } from "./lib/zip.js";
import {
  DRIVERS,
  ROVER_DRIVERS,
  hasDrawtextFilter,
  hasActiveRun,
  buildRoverEditBrief,
  runRoverAgent,
  roverDriverLabel,
  detectEnvironment,
  getLocalOpenAiKey,
  findBinary,
  resolveDirectory,
  scanProjectFolders,
  AUDIO_EXTS,
  IMAGE_EXTS,
  buildMiloContextPrompt,
  normalizeIdeaSegments,
  spawnAgentRun,
  startTrackedRun,
  cancelRun,
  cancelAllRuns,
  forceKillActiveRuns,
  activeRunCount,
  MAX_MEMORY_RULES_PER_PROJECT,
  redactSecrets,
  normalizeReferenceUrl,
  resolveYtdlpCommand,
  fetchReferenceUrl,
  removeReferenceFiles,
  sanitizeTiktokHandle,
  sanitizeResearchQuery,
  buildDefaultResearchQuery,
  planNicheResearchQueries,
  discoverResearchCandidates,
  referenceUrlVariants,
  stripVideoMetadata,
  buildCalibratedReferencePrompt,
  parseCalibratedReview,
  applyCalibratedReview,
  runDriverPrompt,
  summarizeApplied,
  parseMiloActions,
  applyMiloActions,
  YTDLP_MISSING_MESSAGE
} from "./lib/runtime.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const WORKSPACE_ROOT = path.join(os.tmpdir(), "growth-engine-astra-sessions");
fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });

const PORT = Number(process.env.PORT || 8765);
const HOST = process.env.HOST || "0.0.0.0";
const HOSTED_MODE = process.env.HOSTED_MODE === "1" || Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB in hosted sandbox
const SESSION_TTL_MS = 60 * 60 * 1000;     // 60 minutes
const MAX_TOTAL_TEMP_BYTES = 500 * 1024 * 1024; // 500 MB
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX_REQ = 20;
const STEER_RATE_LIMIT_MAX_REQ = 60;   // follow-up messages to Milo per IP per hour
const MAX_ACTIVE_RUNTIME_RUNS = 4;     // concurrent local agent runs (Milo + Rover)
const VIDEO_EXTS = new Set([".mp4", ".mov", ".mkv", ".webm", ".m4v"]);

const sessions = new Map(); // sessionId -> { id, dir, createdAt, clipPath, astraClipPath, meta, product, astra, cuts: Map }
const jobs = new Map();     // jobId -> { id, type, status, stageLabel, trace, result, error, createdAt }
const ipHits = new Map();   // ip -> number[]

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".woff2": "font/woff2",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".svg": "image/svg+xml",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8"
};

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'"
  );
}

function sendJson(res, status, data) {
  setSecurityHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function clientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}

function checkRateLimit(req, bucket = "", maxReq = RATE_LIMIT_MAX_REQ) {
  const key = bucket ? `${bucket}|${clientIp(req)}` : clientIp(req);
  const now = Date.now();
  const list = (ipHits.get(key) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (list.length >= maxReq) return false;
  list.push(now);
  ipHits.set(key, list);
  return true;
}

function readJsonBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error("Request payload too large"));
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function writeBinaryStream(req, destPath, maxBytes) {
  return new Promise((resolve, reject) => {
    let total = 0;
    let failed = false;
    const out = fs.createWriteStream(destPath);

    req.on("data", (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > maxBytes) {
        failed = true;
        out.destroy();
        fs.rmSync(destPath, { force: true });
        req.destroy();
        reject(new Error(`File exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`));
        return;
      }
      out.write(chunk);
    });

    req.on("end", () => {
      if (failed) return;
      out.end(() => resolve(total));
    });

    req.on("error", (err) => {
      if (failed) return;
      failed = true;
      out.destroy();
      fs.rmSync(destPath, { force: true });
      reject(err);
    });

    out.on("error", (err) => {
      if (failed) return;
      failed = true;
      fs.rmSync(destPath, { force: true });
      reject(err);
    });
  });
}

function serveFileWithRange(req, res, filePath, cacheControl = "public, max-age=300") {
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
  } catch {
    return false;
  }

  setSecurityHeaders(res);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  res.setHeader("Content-Type", contentType);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", cacheControl);

  const range = req.headers.range;
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [startStr, endStr] = range.replace(/^bytes=/, "").split("-");
    const start = startStr ? parseInt(startStr, 10) : 0;
    const end = endStr ? Math.min(parseInt(endStr, 10), stat.size - 1) : stat.size - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${stat.size}`);
      res.end();
      return true;
    }
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    res.setHeader("Content-Length", String(end - start + 1));
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return true;
  }

  res.statusCode = 200;
  res.setHeader("Content-Length", String(stat.size));
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function dirSizeBytes(dir) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) total += dirSizeBytes(p);
      else total += fs.statSync(p).size;
    }
  } catch {}
  return total;
}

function cleanupSessions() {
  const now = Date.now();
  for (const [id, sess] of sessions.entries()) {
    if (now - sess.createdAt > SESSION_TTL_MS) {
      fs.rmSync(sess.dir, { recursive: true, force: true });
      sessions.delete(id);
    }
  }
  for (const [id, job] of jobs.entries()) {
    if (now - job.createdAt > SESSION_TTL_MS) {
      jobs.delete(id);
    }
  }
  // Enforce disk cap by evicting oldest sessions
  if (dirSizeBytes(WORKSPACE_ROOT) > MAX_TOTAL_TEMP_BYTES) {
    const sorted = [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt);
    while (sorted.length && dirSizeBytes(WORKSPACE_ROOT) > MAX_TOTAL_TEMP_BYTES * 0.7) {
      const oldest = sorted.shift();
      fs.rmSync(oldest.dir, { recursive: true, force: true });
      sessions.delete(oldest.id);
    }
  }
}

setInterval(cleanupSessions, 10 * 60 * 1000).unref();

const SAFE_ID = /^[a-zA-Z0-9_-]{4,64}$/;
const SAFE_FILE = /^[a-zA-Z0-9._-]{3,80}$/;

// Apply Milo's steering actions to an in-memory live session (hosted sandbox or local live mode).
function applyLiveActions(sess, actions) {
  const duration = Number(sess.meta?.duration) || 0;
  const clampTrims = (startRaw, endRaw) => {
    let start = Number.isFinite(Number(startRaw)) ? Math.max(0, Number(startRaw)) : 0;
    if (duration > 0) start = Math.min(start, Math.max(0, duration - 1));
    let end = Number.isFinite(Number(endRaw)) ? Number(endRaw) : start + 12;
    if (duration > 0) end = Math.min(end, duration);
    if (end < start + 1) end = start + 1;
    return { trimStart: Number(start.toFixed(2)), trimEnd: Number(end.toFixed(2)) };
  };
  const nextSeq = () => {
    sess.liveSeq = (sess.liveSeq || 1) + 1;
    return sess.liveSeq;
  };

  sess.ideas = sess.ideas || [];
  sess.strategies = sess.strategies || [];

  for (const item of actions.new_strategies) {
    if (sess.strategies.length >= 10) break;
    sess.strategies.push({ id: `strat-live-${nextSeq()}`, title: item.title, hypothesis: item.hypothesis || "", status: "active" });
  }

  for (const item of actions.update_ideas) {
    const idea = sess.ideas.find((i) => i.id === item.id);
    if (!idea) continue;
    if (item.title !== undefined) idea.title = item.title;
    if (item.brief !== undefined) idea.brief = item.brief;
    if (item.hook_overlay !== undefined) idea.hookOverlay = item.hook_overlay;
    if (item.tiktok_caption !== undefined) idea.tiktokCaption = item.tiktok_caption;
    if (item.sound_note !== undefined) idea.soundNote = item.sound_note;
    if (item.shot_spec !== undefined) idea.shotSpec = item.shot_spec;
    if (idea.kind !== "shot_request" && (item.trim_start !== undefined || item.trim_end !== undefined)) {
      Object.assign(idea, clampTrims(item.trim_start ?? idea.trimStart, item.trim_end ?? idea.trimEnd));
    }
  }

  const defaultStrategyId = sess.strategies[0]?.id || null;
  for (const item of actions.new_ideas) {
    if (sess.ideas.length >= 30) break;
    if (item.kind === "shot_request") {
      sess.ideas.push({
        id: `shot-live-${nextSeq()}`,
        kind: "shot_request",
        title: item.title,
        strategyId: defaultStrategyId,
        status: "waiting",
        brief: item.brief || "Capture this missing angle to strengthen your next TikTok hook.",
        shotSpec: item.shot_spec || ""
      });
      continue;
    }
    sess.ideas.push({
      id: `idea-live-${nextSeq()}`,
      kind: "idea",
      title: item.title,
      strategyId: defaultStrategyId,
      sourceClip: `${sess.clipId}.mp4`,
      status: "waiting",
      brief: item.brief || "",
      hookOverlay: item.hook_overlay || sess.product?.name || "",
      ...clampTrims(item.trim_start, item.trim_end),
      tiktokCaption: item.tiktok_caption || `${sess.product?.name || "Check this out"} #tiktok`,
      soundNote: item.sound_note || "Pair with a crisp sound cue on the main reveal."
    });
  }
}

// ---------------------------------------------------------------------------
// Local runtime (SQLite studio + pluggable Milo drivers). Never available in HOSTED_MODE.
// ---------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let dbHandle = null;
let dbLoading = null;

// node:sqlite is only ever imported here, on first local-runtime use — the hosted server stays stateless.
async function getDb() {
  if (HOSTED_MODE) throw new HttpError(403, "The local runtime is disabled in hosted sandbox mode.");
  if (dbHandle) return dbHandle;
  if (!dbLoading) {
    dbLoading = import("./lib/db.js")
      .then(({ openDatabase, defaultDbPath }) => {
        const db = openDatabase(defaultDbPath());
        db.markInterruptedRuns();
        dbHandle = db;
        return db;
      })
      .catch((err) => {
        dbLoading = null;
        console.error("Could not open local studio database:", err?.message);
        throw new HttpError(500, "The local studio database could not be opened (requires Node 22.13+ with node:sqlite).");
      });
  }
  return dbLoading;
}

function isLoopbackAddress(addr) {
  const a = String(addr || "");
  return a === "::1" || a.startsWith("127.") || a.startsWith("::ffff:127.");
}

// The runtime API can spawn local agents, read registered local files and spend the machine's OpenAI key, so it
// only answers this machine's own browser: loopback socket, loopback Host (blocks DNS rebinding) and no foreign
// Origin (blocks cross-site requests from other pages). GROWTH_ENGINE_ALLOW_REMOTE=1 relaxes the loopback checks
// for trusted setups such as a local Docker container; the same-origin check always applies.
function runtimeAccessError(req) {
  const allowRemote = process.env.GROWTH_ENGINE_ALLOW_REMOTE === "1";
  const host = String(req.headers.host || "");
  if (!allowRemote) {
    if (!isLoopbackAddress(req.socket?.remoteAddress)) {
      return "The local runtime API only accepts connections from this machine.";
    }
    let hostname = "";
    try { hostname = new URL(`http://${host}`).hostname; } catch {}
    if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
      return "The local runtime API must be opened via localhost.";
    }
  }
  const origin = req.headers.origin;
  if (origin) {
    let originHost = null;
    try { originHost = new URL(origin).host; } catch {}
    if (!originHost || originHost !== host) return "Cross-origin requests to the local runtime API are not allowed.";
  }
  if (req.headers["sec-fetch-site"] === "cross-site") {
    return "Cross-site requests to the local runtime API are not allowed.";
  }
  return null;
}

async function readRuntimeBody(req) {
  const hasBody = Number(req.headers["content-length"] || 0) > 0 || Boolean(req.headers["transfer-encoding"]);
  if (hasBody && !/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) {
    throw new HttpError(415, "Send JSON with Content-Type: application/json.");
  }
  try {
    const body = await readJsonBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid JSON body");
    return body;
  } catch (err) {
    throw new HttpError(400, err.message || "Invalid JSON body");
  }
}

function optionalNumber(value, label, { min = 0, max = Number.MAX_SAFE_INTEGER, integer = false } = {}) {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new HttpError(400, `${label} must be ${integer ? "a whole number" : "a number"} of at least ${min}.`);
  }
  return n;
}

function optionalText(value, max) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "object") return undefined;
  return String(value).trim().slice(0, max);
}

function runtimeDataDir(db) {
  return path.dirname(db.path);
}

function runtimeCutsDir(db, projectId) {
  return path.join(runtimeDataDir(db), "cuts", projectId);
}

function publicAsset(asset) {
  return {
    ...asset,
    analyzed: Boolean(asset.teardown),
    mediaUrl: `/api/runtime/media/${asset.projectId}/${asset.id}${path.extname(asset.filePath).toLowerCase()}`
  };
}

function publicCut(cut) {
  return {
    ...cut,
    videoUrl: `/api/runtime/media/${cut.projectId}/${cut.id}.mp4`,
    coverUrl: `/api/runtime/media/${cut.projectId}/${cut.id}-cover.png`,
    exportUrl: `/api/runtime/export/${cut.projectId}/${cut.id}`
  };
}

function runtimeSnapshot(db, projectId) {
  const snap = db.getProjectSnapshot(projectId);
  if (!snap) throw new HttpError(404, "Project not found.");
  return { ...snap, assets: snap.assets.map(publicAsset), cuts: snap.cuts.map(publicCut) };
}

function requireRunSlot() {
  if (activeRunCount() >= MAX_ACTIVE_RUNTIME_RUNS) {
    throw new HttpError(429, "Too many agent runs are in progress. Wait for one to finish or cancel it.");
  }
}

// Validates idea fields coming from the studio UI. Trims are clamped to the source clip's real duration.
function ideaPatchFromBody(db, projectId, body, current = {}) {
  const patch = {};
  if (body.kind === "shot_request" || body.kind === "idea") patch.kind = body.kind;
  for (const [key, max] of [["title", 160], ["brief", 2000], ["hookOverlay", 120], ["tiktokCaption", 600], ["soundNote", 600], ["shotSpec", 2000]]) {
    const value = optionalText(body[key], max);
    if (value !== undefined) patch[key] = value;
  }
  if (patch.title !== undefined && !patch.title) throw new HttpError(400, "Idea title cannot be empty.");

  let asset = current.sourceAssetId ? db.getAsset(projectId, current.sourceAssetId) : null;
  if (body.sourceAssetId !== undefined) {
    if (body.sourceAssetId === null || body.sourceAssetId === "") {
      patch.sourceAssetId = null;
      asset = null;
    } else {
      asset = db.getAsset(projectId, String(body.sourceAssetId));
      if (!asset || asset.kind !== "footage") throw new HttpError(400, "sourceAssetId must be a footage clip in this project.");
      patch.sourceAssetId = asset.id;
    }
  }

  // Brand & Edit assets Rover adds to the cut: an audio file to mix in and an icon / logo to overlay.
  for (const [key, kind, label] of [["audioAssetId", "audio", "an audio asset"], ["overlayAssetId", "visual", "a visual asset"]]) {
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === "") {
      patch[key] = null;
      continue;
    }
    const brand = db.getAsset(projectId, String(body[key]));
    if (!brand || brand.kind !== kind) throw new HttpError(400, `${key} must be ${label} from this project's Brand & Edit Assets folder.`);
    patch[key] = brand.id;
  }

  // Multi-clip edit list. Every segment must be cut from this project's own footage; windows are clamped to the
  // real clip. Anything else (unknown / cross-project / non-footage id, no window, over 8 segments or 45s) is a 400.
  // null or [] removes the segments.
  if (body.segments !== undefined) {
    const { segments, issues } = normalizeIdeaSegments(body.segments ?? [], db.listAssets(projectId, "footage"));
    if (issues.length) throw new HttpError(400, issues[0]);
    patch.segments = segments;
  }

  // The concept this idea (usually a shot request) belongs to.
  if (body.parentIdeaId !== undefined) {
    if (body.parentIdeaId === null || body.parentIdeaId === "") {
      patch.parentIdeaId = null;
    } else {
      const parent = db.getIdea(projectId, String(body.parentIdeaId));
      if (!parent || parent.id === current.id) throw new HttpError(400, "parentIdeaId must be another idea in this project.");
      patch.parentIdeaId = parent.id;
    }
  }

  const trimStart = optionalNumber(body.trimStart, "trimStart", { max: 86_400 });
  const trimEnd = optionalNumber(body.trimEnd, "trimEnd", { max: 86_400 });
  const editsWindow = body.sourceAssetId !== undefined || trimStart !== undefined || trimEnd !== undefined;
  const cutFrom = body.segments === undefined ? (current.segments || []) : [];
  if (editsWindow && cutFrom.length) {
    // Rover cuts a segmented idea from its segments, so a source-clip / trim edit that does not also send
    // `segments` must never be a silent no-op. One segment IS a single-clip window: it follows the edit, and the
    // single-clip fields are kept equal to it. Several segments have no one window to move: the caller must say
    // which segments it means.
    if (cutFrom.length > 1) {
      throw new HttpError(400, `This idea is stitched from ${cutFrom.length} segments. Send segments to change its edit, or segments: [] to cut it from one clip again.`);
    }
    if (patch.sourceAssetId === null) throw new HttpError(400, "This idea is cut from a segment. Send segments: [] before clearing its source clip.");
    const { segments, issues } = normalizeIdeaSegments([{
      ...cutFrom[0],
      assetId: patch.sourceAssetId ?? cutFrom[0].assetId,
      start: trimStart ?? cutFrom[0].start,
      end: trimEnd ?? cutFrom[0].end
    }], db.listAssets(projectId, "footage"));
    if (issues.length) throw new HttpError(400, issues[0]);
    patch.segments = segments;
    patch.sourceAssetId = segments[0].assetId;
    patch.trimStart = segments[0].start;
    patch.trimEnd = segments[0].end;
  } else if (trimStart !== undefined || trimEnd !== undefined) {
    let start = trimStart ?? current.trimStart ?? 0;
    let end = trimEnd ?? current.trimEnd ?? null;
    const duration = Number(asset?.durationSec);
    if (Number.isFinite(duration) && duration > 0) {
      start = Math.min(start, Math.max(0, duration - 1));
      if (end !== null) end = Math.min(end, duration);
    }
    if (end !== null && end - start < 1) throw new HttpError(400, "trimEnd must be at least 1 second after trimStart.");
    patch.trimStart = Math.round(start * 100) / 100;
    if (end !== null) patch.trimEnd = Math.round(end * 100) / 100;
  }
  return patch;
}

// Clips up to this long are watched whole; anything longer goes through the Whole-Footage Highlight Scout.
const SCOUT_THRESHOLD_SEC = 90;

// 862 -> "00:14:22" (trace lines about positions in a long recording).
function fmtHms(totalSec) {
  const t = Math.max(0, Math.floor(Number(totalSec) || 0));
  return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

// One real gpt-6.3-astra video_read of a registered local clip, inside a tracked run (`ctx`). Shared by the
// "watch this clip" run (startAssetAnalysis) and kickoff Phase 2, so both watch a clip exactly the same way.
//  - `slice: { startSec, windowSec }`: the caller asked for one specific window -> that slice, as is.
//  - no slice ("auto"): a clip of 90s or less is watched whole. A longer recording is scouted locally with FFmpeg
//    (audio peaks + timeline coverage, free), the chosen windows are stitched into one Highlight Scout Reel, Astra
//    watches that reel in ONE call, and every timestamp it reports is mapped back to the real source file.
// `stage` receives progress labels (ctx.stage for a standalone run, ctx.log when a caller owns the stage label).
// Resolves { astra, teardown, fullMeta, sliceMeta, offset, scoutMap } with nothing saved yet — `teardown` is what
// the caller stores on the asset — or null when the run was cancelled.
async function watchAssetSmart(db, project, asset, apiKey, ctx, { slice = null, stage = ctx.stage } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(WORKSPACE_ROOT, "rt-"));
  try {
    const fullMeta = await probeVideo(asset.filePath, { maxDurationSec: null });
    const slicePath = path.join(tmpDir, "window.mp4");
    let offset = 0;
    let scoutMap = null;

    if (!slice && fullMeta.duration > SCOUT_THRESHOLD_SEC) {
      stage("Scouting the whole recording for highlights (local FFmpeg, no model call)...");
      ctx.log(`Scouting full ${(fullMeta.duration / 60).toFixed(1)}m recording for audio peaks & highlights…`);
      scoutMap = await scoutLongVideo(asset.filePath, fullMeta, { signal: ctx.signal, isCancelled: ctx.isCancelled });
      if (ctx.isCancelled()) return null;
      const first = scoutMap.windows[0];
      const last = scoutMap.windows[scoutMap.windows.length - 1];
      ctx.log(`Selected ${scoutMap.windows.length} highlight window${scoutMap.windows.length === 1 ? "" : "s"} spanning ${fmtHms(first.sourceStart)}–${fmtHms(last.sourceEnd)}`);
      ctx.log(`Building ${Math.round(scoutMap.totalReelSec)}s Highlight Scout Reel…`);
      await buildScoutReel(asset.filePath, scoutMap.windows, slicePath, fullMeta.hasAudio, { signal: ctx.signal });
    } else {
      const startSec = slice ? slice.startSec : 0;
      const windowSec = slice ? slice.windowSec : Math.ceil(fullMeta.duration);
      offset = Math.max(0, Math.min(startSec, Math.max(0, fullMeta.duration - 2)));
      const windowLen = Math.min(90, Math.max(3, windowSec), Math.max(2, fullMeta.duration - offset));
      await prepareForAstra(asset.filePath, slicePath, fullMeta.hasAudio, { startSec: offset, maxLengthSec: windowLen, signal: ctx.signal });
    }
    if (ctx.isCancelled()) return null;
    const sliceMeta = await probeVideo(slicePath, { maxDurationSec: null });
    if (!scoutMap) ctx.log(`Prepared ${sliceMeta.duration.toFixed(1)}s window starting at ${offset.toFixed(1)}s (audio=${sliceMeta.hasAudio}).`);

    const memory = db.listMemory(project.id);
    ctx.log(memory.length
      ? `Injecting ${memory.length} Strategy Memory rule${memory.length === 1 ? "" : "s"} as mandatory creative rules.`
      : "No Strategy Memory rules saved yet.");
    // Milo gets ids + filenames only (never local paths), so it can point at real SFX / icons in its edit.
    const brandAssets = db.listAssets(project.id)
      .filter((a) => a.kind === "audio" || a.kind === "visual")
      .map((a) => ({ id: a.id, kind: a.kind, filename: a.filename }));
    if (brandAssets.length) {
      ctx.log(`Sharing ${brandAssets.length} Brand & Edit asset${brandAssets.length === 1 ? "" : "s"} with Milo (audio + visual files Rover can add).`);
    }

    if (scoutMap) ctx.log("Milo watching & listening with GPT-6.3 Astra…");
    const astra = await runAstraAnalysis({
      apiKey,
      filePath: slicePath,
      filename: `${asset.id}.mp4`,
      product: {
        name: project.name,
        pitch: [project.pitch, project.goal ? `Goal: ${project.goal}` : ""].filter(Boolean).join(" "),
        audience: project.audience || "Short-form TikTok viewers"
      },
      meta: sliceMeta,
      memoryRules: memory,
      brandAssets,
      onStage: stage,
      signal: ctx.signal,
      scoutMap
    });
    if (ctx.isCancelled()) return null;
    if (scoutMap) ctx.log("Mapped findings back to real source timestamps.");

    const usage = astra.usage || {};
    const tokens = usage.total_tokens ?? ((usage.input_tokens || 0) + (usage.output_tokens || 0));
    ctx.log(`${astra.model} finished in ${(astra.elapsedMs / 1000).toFixed(1)}s${tokens ? ` (${tokens} tokens)` : ""}.`);

    const teardown = {
      ...astra,
      // A scout teardown's timestamps are already source time: `scout` (from runAstraAnalysis) holds the window map.
      ...(scoutMap ? { mode: "scout-reel" } : {}),
      windowOffsetSec: Number(offset.toFixed(2)),
      windowSec: Number(sliceMeta.duration.toFixed(2)),
      analyzedAt: new Date().toISOString()
    };
    return { astra, teardown, fullMeta, sliceMeta, offset, scoutMap };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Async Milo run: real gpt-6.3-astra video_read on one registered local clip, with Strategy Memory injected.
// `slice` is { startSec, windowSec } for one explicit window, or null to let watchAssetSmart decide (whole clip
// up to 90s, Highlight Scout Reel beyond that).
function startAssetAnalysis(db, project, asset, apiKey, { slice = null } = {}) {
  return startTrackedRun(
    {
      db,
      projectId: project.id,
      agent: "milo",
      driver: "openai-api",
      stageLabel: "Preparing a compact clip window for GPT-6.3 Astra...",
      promptSummary: `Watch & listen: ${asset.filename}`,
      trace: [`Milo picked up ${asset.filename} for a native video+audio teardown.`]
    },
    async (ctx) => {
      const watched = await watchAssetSmart(db, project, asset, apiKey, ctx, { slice });
      if (!watched) return null;
      const { astra, teardown, fullMeta, sliceMeta, offset, scoutMap } = watched;

      const parsed = astra.parsed || {};
      const rec = parsed.recommended_edit || {};
      const shot = parsed.shot_request || null;
      const isReference = asset.kind === "reference";
      const assetDuration = fullMeta.duration;
      // Astra's timestamps are relative to the analysed window; ideas store source-clip time for Rover.
      // A scout-reel teardown is already in source time (offset is 0): without a usable trim it falls back to
      // the first watched window, never to second 0 of a multi-hour file Milo did not watch.
      const fallbackStart = scoutMap ? scoutMap.windows[0].sourceStart : offset;
      const hasTrimStart = rec.trimStart !== undefined && rec.trimStart !== null && Number.isFinite(Number(rec.trimStart));
      const trimStart = Math.max(0, Math.min(hasTrimStart ? offset + Number(rec.trimStart) : fallbackStart, Math.max(0, assetDuration - 1)));
      const rawEnd = Number.isFinite(Number(rec.trimEnd)) && rec.trimEnd !== null
        ? offset + Number(rec.trimEnd)
        : (scoutMap ? trimStart + 12 : offset + Math.min(sliceMeta.duration, 12));
      const trimEnd = Math.min(assetDuration, Math.max(trimStart + 1, rawEnd));

      ctx.stage("Saving Milo's teardown, strategy and ideas...");
      const saved = db.transaction(() => {
        db.saveAssetTeardown(project.id, asset.id, teardown);

        let strategyId = null;
        if (parsed.strategy?.title) {
          const title = String(parsed.strategy.title).trim();
          const existing = db.listStrategies(project.id).find((s) => s.title.toLowerCase() === title.toLowerCase());
          strategyId = existing
            ? existing.id
            : db.addStrategy(project.id, { title, hypothesis: parsed.strategy.hypothesis || "" }).id;
        }

        // Reference clips are inspiration only: Rover never cuts from them, so no cut idea is created.
        const idea = isReference ? null : db.addIdea(project.id, {
          kind: "idea",
          strategyId,
          title: rec.title || `Tighten ${asset.filename} for TikTok`,
          brief: rec.reason || parsed.hook_verdict || "Cut directly into the visual hook identified by Milo.",
          hookOverlay: rec.hookOverlay || project.name,
          trimStart: Number(trimStart.toFixed(2)),
          trimEnd: Number(trimEnd.toFixed(2)),
          sourceAssetId: asset.id,
          // Kept only when the id is one of this project's audio / visual assets (db.addIdea checks both).
          audioAssetId: typeof rec.audioAssetId === "string" ? rec.audioAssetId : null,
          overlayAssetId: typeof rec.overlayAssetId === "string" ? rec.overlayAssetId : null,
          tiktokCaption: rec.tiktokCaption || `${project.name} #tiktok`,
          soundNote: rec.soundNote || "Pair with a crisp sound cue on the main reveal."
        });

        let shotRequest = null;
        if (shot && shot.title) {
          shotRequest = db.addIdea(project.id, {
            kind: "shot_request",
            strategyId,
            title: shot.title,
            brief: shot.why || "Capture this missing angle to strengthen your next TikTok hook.",
            shotSpec: shot.shotSpec || ""
          });
        }
        return { strategyId, ideaId: idea?.id || null, shotRequestId: shotRequest?.id || null };
      });

      ctx.log(`Saved teardown${saved.ideaId ? " + grounded idea" : ""}${saved.shotRequestId ? " + amber shot request" : ""} to the studio.`);
      return {
        assetId: asset.id,
        ...saved,
        responseId: astra.responseId,
        usage: astra.usage,
        elapsedMs: astra.elapsedMs,
        memoryRulesApplied: astra.memoryRulesApplied,
        summary: parsed.summary || "",
        mode: scoutMap ? "scout-reel" : (slice ? "slice" : "full-clip"),
        scout: scoutMap
      };
    }
  );
}

// Stage labels for a reference URL import, in order. Each one is also written to the run's trace.
const REFERENCE_STAGES = {
  fetch: "Fetching reference video & metadata via yt-dlp...",
  blind: "Pass 1 (Blind): Milo watching & listening with GPT-6.3 Astra...",
  calibrated: "Pass 2 (Calibrated): Comparing blind read vs. real metrics & updating memory...",
  done: "Done — saved reference teardown & updated board."
};
const REFERENCE_WINDOW_SEC = 90; // prepareForAstra's ceiling: Pass 1 watches at most the first 90s of a reference

// `${projectId}|${normalizedUrl}` of imports that are running right now, so a double paste cannot start two.
const referenceImportsInFlight = new Set();

function runtimeReferencesDir(db, projectId) {
  return path.join(runtimeDataDir(db), "references", projectId);
}

function tokenCount(usage) {
  if (!usage) return 0;
  return usage.total_tokens ?? ((usage.input_tokens || 0) + (usage.output_tokens || 0));
}

// What every two-pass reference teardown needs before a run may start: { apiKey, driver }, or a 400.
function requireReferenceTools(req, project) {
  // Pass 1 is always native gpt-6.3-astra video_read, so a key is required whichever driver runs Pass 2.
  const apiKey = getLocalOpenAiKey(req.headers["x-openai-key"]);
  if (!apiKey) throw new HttpError(400, "No OpenAI API key available. Add one in the studio or set OPENAI_API_KEY in .env.");
  if (!resolveYtdlpCommand()) throw new HttpError(400, YTDLP_MISSING_MESSAGE);
  const driver = project.driver || detectEnvironment().recommendedDriver;
  if (!DRIVERS.includes(driver)) throw new HttpError(400, "This project's driver must be codex, claude, or openai-api.");
  if (driver !== "openai-api" && !findBinary(driver)) {
    throw new HttpError(400, `${driver === "codex" ? "Codex CLI" : "Claude Code CLI"} is not installed on this machine. Pick another driver.`);
  }
  return { apiKey, driver };
}

// The two-pass reference teardown for ONE already-validated URL, run inside a tracked run (`ctx`): local yt-dlp
// download -> Pass 1 strictly blind gpt-6.3-astra video_read -> Pass 2 calibrated review against the real public
// metrics through the project's driver. Shared by a pasted URL (startReferenceImport) and autonomous research
// (startResearchRun), so both save exactly the same thing.
// Nothing is written to the board until BOTH passes succeed: the reference asset, its two-pass teardown and at
// most one new Strategy Memory rule are then saved in a single transaction. On failure or cancel the download is
// deleted, so "an asset row with this source URL exists" always means "imported and analyzed".
// Resolves { asset, result } — `result` is the JSON-safe summary a run row stores — or null when cancelled.
async function runReferencePipeline(db, project, ctx, { normalizedUrl, platform, apiKey, driver }) {
  const refId = "ref_" + crypto.randomBytes(8).toString("hex");
  const outDir = runtimeReferencesDir(db, project.id);
  const tmpDir = fs.mkdtempSync(path.join(WORKSPACE_ROOT, "ref-"));
  let saved = false;
  let downloaded = false;
  try {
    // ---- 1. acquire ------------------------------------------------------------------------------
    const fetched = await fetchReferenceUrl({
      url: normalizedUrl,
      outputDir: outDir,
      refId,
      signal: ctx.signal,
      onChild: ctx.attachChild
    });
    downloaded = true;
    if (ctx.isCancelled()) return null;
    const { probe, metadata } = fetched;
    const counts = [
      metadata.viewCount != null ? `${metadata.viewCount} views` : null,
      metadata.likeCount != null ? `${metadata.likeCount} likes` : null,
      metadata.commentCount != null ? `${metadata.commentCount} comments` : null
    ].filter(Boolean).join(", ") || "no public counts";
    ctx.log(`Downloaded ${probe.duration.toFixed(1)}s ${platform} clip via ${fetched.tool} (${probe.width}x${probe.height}, audio=${probe.hasAudio}; ${counts}).`);

    // ---- 2. Pass 1: strictly blind ---------------------------------------------------------------
    ctx.stage(REFERENCE_STAGES.blind);
    ctx.log(REFERENCE_STAGES.blind);
    const windowPath = path.join(tmpDir, "window.mp4");
    const preparedPath = path.join(tmpDir, "reference_clip.mp4");
    await prepareForAstra(fetched.videoPath, windowPath, probe.hasAudio, { maxLengthSec: REFERENCE_WINDOW_SEC });
    // The re-encode keeps the download's container tags (platform handler name, video-id comment): drop them.
    await stripVideoMetadata(windowPath, preparedPath, { signal: ctx.signal });
    const windowMeta = await probeVideo(preparedPath, { maxDurationSec: null });
    if (ctx.isCancelled()) return null;
    if (probe.duration - windowMeta.duration > 1) {
      ctx.log(`Clip is ${probe.duration.toFixed(0)}s — Milo watches the first ${windowMeta.duration.toFixed(0)}s.`);
    }
    ctx.log("Blind pass: Milo gets the video and audio only — no title, creator, caption, URL or metrics.");
    // Deliberately passed nothing but the prepared file and its probe: see buildBlindReferencePrompt.
    const blindRun = await runBlindReferenceAnalysis({
      apiKey,
      filePath: preparedPath,
      meta: { duration: windowMeta.duration, hasAudio: windowMeta.hasAudio },
      signal: ctx.signal
    });
    if (ctx.isCancelled()) return null;
    const blind = blindRun.parsed;
    const blindTokens = tokenCount(blindRun.usage);
    ctx.log(`${blindRun.model} locked its blind read in ${(blindRun.elapsedMs / 1000).toFixed(1)}s${blindTokens ? ` (${blindTokens} tokens)` : ""} — predicted retention: ${blind.predicted_retention || "not stated"}.`);

    // ---- 3. Pass 2: calibrated against real metrics ----------------------------------------------
    ctx.stage(REFERENCE_STAGES.calibrated);
    ctx.log(REFERENCE_STAGES.calibrated);
    const snapshot = db.getProjectSnapshot(project.id);
    const ruleCount = snapshot.memory.length;
    ctx.log(`Calibrating via ${driver} against ${ruleCount} existing Strategy Memory rule${ruleCount === 1 ? "" : "s"}.`);
    const review = await runDriverPrompt({
      driver,
      apiKey,
      prompt: buildCalibratedReferencePrompt({
        snapshot,
        blind,
        metadata,
        sourceUrl: normalizedUrl,
        watchedSec: windowMeta.duration
      }),
      // CLI agents run in an empty scratch folder, never inside the repo or the user's footage folder.
      cwd: path.join(runtimeDataDir(db), "agent-work", project.id),
      signal: ctx.signal,
      onLine: ctx.log,
      onChild: ctx.attachChild
    });
    if (ctx.isCancelled()) return null;
    const calibrated = parseCalibratedReview(review.text);
    if (!calibrated) throw new Error("Milo's calibrated review did not come back as JSON, so nothing was saved. Try the import again.");

    // ---- 4. save everything at once --------------------------------------------------------------
    const analyzedAt = new Date().toISOString();
    const out = db.transaction(() => {
      const asset = db.upsertAsset(project.id, {
        kind: "reference",
        filename: fetched.filename,
        filePath: fetched.videoPath,
        durationSec: Number(probe.duration.toFixed(2)),
        width: probe.width,
        height: probe.height,
        hasAudio: probe.hasAudio,
        sizeBytes: probe.size || fs.statSync(fetched.videoPath).size,
        sourceUrl: normalizedUrl,
        sourceMeta: { ...metadata, fetchedAt: analyzedAt }
      });
      db.saveAssetTeardown(project.id, asset.id, {
        mode: "two-pass-reference",
        blind,
        calibrated,
        metadata,
        sourceUrl: normalizedUrl,
        platform,
        // Same bookkeeping keys as a single-pass teardown, so Milo's follow-ups can chain onto the blind watch.
        model: blindRun.model,
        responseId: blindRun.responseId,
        drivers: { blind: "openai-api", calibrated: driver },
        usage: { blind: blindRun.usage, calibrated: review.usage },
        trace: blindRun.trace,
        windowOffsetSec: 0,
        windowSec: Number(windowMeta.duration.toFixed(2)),
        analyzedAt
      });
      const applied = applyCalibratedReview(db, project.id, calibrated);
      return { asset, applied };
    });
    saved = true;

    for (const note of out.applied.skipped) ctx.log(note);
    ctx.log(out.applied.memory.length
      ? "Milo added 1 new Strategy Memory rule from this reference."
      : "No new Strategy Memory rule — existing memory already covers this pattern.");
    ctx.log(summarizeApplied(out.applied));
    return {
      // Read back so the caller gets the row as saved (teardown included), not the pre-teardown upsert.
      asset: db.getAsset(project.id, out.asset.id) || out.asset,
      result: {
        assetId: out.asset.id,
        deduplicated: false,
        sourceUrl: normalizedUrl,
        platform,
        metadata,
        blind: { summary: blind.summary, hook_verdict: blind.hook_verdict, predicted_retention: blind.predicted_retention },
        calibrated,
        applied: out.applied,
        responseId: blindRun.responseId,
        usage: { blind: blindRun.usage, calibrated: review.usage },
        elapsedMs: blindRun.elapsedMs + review.elapsedMs
      }
    };
  } catch (err) {
    // Lets autonomous research tell "this link could not be downloaded" (try another candidate) from a failure
    // after Milo started watching (stop: another attempt would spend another model call).
    if (err && typeof err === "object" && !downloaded) err.downloadFailed = true;
    throw err;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (!saved) removeReferenceFiles(outDir, refId);
  }
}

// Async Milo run: paste a TikTok / YouTube URL -> the two-pass reference teardown above.
function startReferenceImport(db, project, { normalizedUrl, platform, apiKey, driver }) {
  return startTrackedRun(
    {
      db,
      projectId: project.id,
      agent: "milo",
      driver,
      stageLabel: REFERENCE_STAGES.fetch,
      promptSummary: `Import ${platform} reference: ${normalizedUrl}`,
      trace: [REFERENCE_STAGES.fetch],
      doneStageLabel: REFERENCE_STAGES.done
    },
    async (ctx) => {
      const imported = await runReferencePipeline(db, project, ctx, { normalizedUrl, platform, apiKey, driver });
      if (!imported) return null;
      ctx.stage(REFERENCE_STAGES.done);
      ctx.log(REFERENCE_STAGES.done);
      return imported.result;
    }
  );
}

// Stage labels for an autonomous research run. Each candidate it studies then goes through REFERENCE_STAGES.
const RESEARCH_STAGES = {
  discover: "Discovering short-form candidates via yt-dlp...",
  done: "Done — research complete."
};
const RESEARCH_DISCOVERY_LIMIT = 10;  // candidates asked of yt-dlp per run
const RESEARCH_MAX_ANALYZE = 2;       // two-pass teardowns one run may pay for
const RESEARCH_SPARE_DOWNLOADS = 2;   // extra candidates tried when a chosen one cannot be downloaded

// Projects with a research run in progress: a double click must not study (and pay for) the same clip twice.
const researchInFlight = new Set();

function describeCandidate(candidate) {
  const views = candidate.viewCount != null ? `${candidate.viewCount} views` : "views unknown";
  const length = candidate.durationSec != null ? `${Math.round(candidate.durationSec)}s` : "length unknown";
  return `${candidate.url} (${candidate.platform}, ${views}, ${length})`;
}

// Async Milo run: Milo finds its own references. yt-dlp lists short-form candidates (a YouTube Shorts search, or one
// TikTok profile), anything this project already studied is dropped, and the most-viewed `maxAnalyze` of the rest
// go through runReferencePipeline — the same download -> blind Pass 1 -> calibrated Pass 2 -> one transaction as a
// pasted URL. A candidate that cannot be downloaded is skipped for the next one; a failure after Milo started
// watching ends the run (or, if an earlier candidate was already saved, the run finishes with what it has).
async function discoverWithSmartQueries({ query, autoQuery, project, apiKey, tiktokHandle, limit, signal, onChild, log }) {
  if (tiktokHandle || !autoQuery) {
    const source = tiktokHandle ? `TikTok @${tiktokHandle}` : `YouTube Shorts search "${query}"`;
    const candidates = await discoverResearchCandidates({ query, tiktokHandle, limit, signal, onChild });
    return { candidates, query, source };
  }

  const queries = await planNicheResearchQueries(project, { apiKey, signal });
  if (signal?.aborted) return { candidates: [], query: queries[0] || query, source: `YouTube Shorts search "${queries[0] || query}"` };
  if (queries.length > 1) {
    log(`Milo picked niche Shorts queries: ${queries.slice(0, 3).map((q) => `"${q}"`).join(" · ")}`);
  }

  let lastQuery = queries[0] || query;
  let lastError = null;
  for (const q of queries.slice(0, 3)) {
    if (signal?.aborted) break;
    lastQuery = q;
    try {
      const candidates = await discoverResearchCandidates({ query: q, limit, signal, onChild });
      if (candidates.length > 0) {
        return { candidates, query: q, source: `YouTube Shorts search "${q}"` };
      }
      log(`No short-form candidates for "${q}" — trying broader niche query…`);
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return { candidates: [], query: lastQuery, source: `YouTube Shorts search "${lastQuery}"` };
}

function startResearchRun(db, project, { query, autoQuery = false, tiktokHandle, maxAnalyze, apiKey, driver }) {
  const sourceLabel = tiktokHandle ? `TikTok @${tiktokHandle}` : (autoQuery ? "niche YouTube Shorts" : `YouTube Shorts search "${query}"`);

  return startTrackedRun(
    {
      db,
      projectId: project.id,
      agent: "milo",
      driver,
      stageLabel: RESEARCH_STAGES.discover,
      promptSummary: `Research ${sourceLabel}`,
      trace: [RESEARCH_STAGES.discover],
      doneStageLabel: RESEARCH_STAGES.done
    },
    async (ctx) => {
      // ---- 1. discover ------------------------------------------------------------------------------
      const discovered = await discoverWithSmartQueries({
        query,
        autoQuery,
        project,
        apiKey,
        tiktokHandle,
        limit: RESEARCH_DISCOVERY_LIMIT,
        signal: ctx.signal,
        onChild: ctx.attachChild,
        log: ctx.log
      });
      const candidates = discovered.candidates;
      const source = discovered.source;
      if (ctx.isCancelled()) return null;
      ctx.log(`Discovered ${candidates.length} short-form candidate${candidates.length === 1 ? "" : "s"} from ${source}.`);
      const summary = (extra) => ({
        discovered: candidates.length,
        skippedDuplicates: 0,
        analyzed: 0,
        assets: [],
        candidates: candidates.slice(0, 5),
        ...extra
      });
      const finish = (extra) => {
        if (extra.message) ctx.log(extra.message);
        ctx.stage(RESEARCH_STAGES.done);
        ctx.log(RESEARCH_STAGES.done);
        return summary(extra);
      };
      if (!candidates.length) {
        return finish({ message: "No short-form candidates were found. Try a different search or TikTok handle." });
      }

      // ---- 2. drop what this project has already studied ----------------------------------------------
      // Any spelling of the link counts (a Short pasted as /shorts/ID is the /watch?v=ID yt-dlp lists).
      const isStudied = (c) => referenceUrlVariants(c.url).some((url) => db.getAssetBySourceUrl(project.id, url));
      const unstudied = candidates.filter((c) => !isStudied(c));
      let skippedDuplicates = candidates.length - unstudied.length;
      if (skippedDuplicates) ctx.log(`Skipped ${skippedDuplicates} already studied by this project.`);
      if (!unstudied.length) {
        return finish({ skippedDuplicates, message: "All discovered candidates were already studied." });
      }

      // ---- 3. the two-pass teardown, most-viewed unstudied first --------------------------------------
      const imported = [];
      let attempts = 0;
      let lastError = null;
      for (const candidate of unstudied) {
        if (imported.length >= maxAnalyze || attempts >= maxAnalyze + RESEARCH_SPARE_DOWNLOADS) break;
        // Checked again: a pasted import of this clip may have finished while an earlier candidate was studied.
        if (isStudied(candidate)) {
          skippedDuplicates++;
          ctx.log(`Skipping ${candidate.url} — it was studied in the meantime.`);
          continue;
        }
        const flightKey = `${project.id}|${candidate.url}`;
        if (referenceImportsInFlight.has(flightKey)) {
          ctx.log(`Skipping ${candidate.url} — it is already being imported.`);
          continue;
        }
        attempts++;
        referenceImportsInFlight.add(flightKey);
        try {
          ctx.stage(REFERENCE_STAGES.fetch);
          ctx.log(`Studying candidate ${imported.length + 1} of ${Math.min(maxAnalyze, unstudied.length)}: ${describeCandidate(candidate)}`);
          ctx.log(REFERENCE_STAGES.fetch);
          const done = await runReferencePipeline(db, project, ctx, {
            normalizedUrl: candidate.url,
            platform: candidate.platform,
            apiKey,
            driver
          });
          if (!done) return null;
          imported.push(done.asset);
        } catch (err) {
          if (ctx.isCancelled()) throw err;
          lastError = err;
          ctx.log(`Could not study ${candidate.url}: ${String(err?.message || err).slice(0, 300)}`);
          if (!err?.downloadFailed) break;
        } finally {
          referenceImportsInFlight.delete(flightKey);
        }
      }
      if (!imported.length && lastError) throw lastError;
      // Only reachable when every unstudied candidate is mid-import from a pasted URL.
      if (!imported.length) return finish({ skippedDuplicates, message: "The remaining candidates are already being imported." });

      return finish({ skippedDuplicates, analyzed: imported.length, assets: imported.map(publicAsset) });
    }
  );
}

// ---------------------------------------------------------------------------
// Autonomous studio kickoff: research -> whole-footage watching -> concept-first ideation, in ONE Milo run
// ---------------------------------------------------------------------------

const KICKOFF_STAGES = {
  research: "Phase 1/3 · Researching niche references…",
  ideation: "Phase 3/3 · Milo forming strategies & multi-clip ideas…",
  done: "Kickoff complete — ideas waiting on Ideas Board"
};
const KICKOFF_MAX_REFERENCES = 2;
const KICKOFF_MAX_FOOTAGE = 5;

// Projects with a kickoff in progress: a double click must not research, watch and ideate twice.
const kickoffInFlight = new Set();

// What Milo is asked for in Phase 3. Sent through buildMiloContextPrompt, which caps an instruction at 2000 chars.
const KICKOFF_INSTRUCTION = [
  "AUTONOMOUS STUDIO KICKOFF. This project was just set up and nobody has asked you anything yet: open the studio with a first plan, built from the PROJECT brief, every REFERENCE CLIP teardown and calibrated takeaway, STRATEGY MEMORY, the AVAILABLE FOOTAGE teardowns and the Brand & Edit Assets above.",
  "1. Strategies: create 1-2 concrete strategies in new_strategies, each a testable hypothesis grounded in the product brief, the studied references and Strategy Memory.",
  "2. Ideas: create 2-3 clearly different concept-first TikTok ideas in new_ideas (kind \"idea\"), each with strategy_title set to one of your strategies. When footage has been watched, give each idea \"segments\" with REAL timestamps taken from the teardowns: moments of one clip or several clips, in the order Rover should stitch them. For a long recording watched through a whole-footage scout, only use times inside its watched source ranges. Attach a listed Brand & Edit asset (audio_asset_id / overlay_asset_id) when one genuinely helps.",
  "3. Shot requests: create 1-2 new_ideas of kind \"shot_request\" for the highest-leverage footage that is still missing, each with a precise shot_spec and parent_idea_title set to the exact title of the idea in this reply it completes.",
  "Leave new_memory and update_ideas empty. In \"reply\", tell the founder in 2-3 sentences what you studied and what is now waiting on the Ideas Board."
].join("\n");

function clampCount(value, fallback, max) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : fallback;
}

function errorLine(err) {
  return redactSecrets(String(err?.message || err || "unknown error")).replace(/\s+/g, " ").slice(0, 300);
}

// Footage Milo has not watched yet and can still read from disk, in board order.
function unwatchedFootage(db, projectId) {
  return db.listAssets(projectId, "footage").filter((a) => !a.teardown && fs.existsSync(a.filePath));
}

// The three phases as the caller sees them in the 202 answer: what will run, and why a phase is skipped.
function planKickoff(db, project, { maxReferences, maxFootage, skipResearch, skipFootage }) {
  const studied = db.listAssets(project.id, "reference").filter((a) => a.teardown).length;
  let researchSkip = null;
  if (skipResearch || maxReferences === 0) researchSkip = "Skipped by request.";
  else if (studied > 0) researchSkip = `This project already has ${studied} studied reference${studied === 1 ? "" : "s"}.`;
  else if (!resolveYtdlpCommand()) researchSkip = YTDLP_MISSING_MESSAGE;

  const clips = skipFootage ? 0 : Math.min(maxFootage, unwatchedFootage(db, project.id).length);
  let footageSkip = null;
  if (skipFootage || maxFootage === 0) footageSkip = "Skipped by request.";
  else if (!clips) footageSkip = "No unwatched footage on disk.";

  return [
    { phase: 1, key: "research", label: "Autonomous Reference Research", willRun: !researchSkip, reason: researchSkip, maxReferences: researchSkip ? 0 : maxReferences },
    { phase: 2, key: "footage", label: "Whole-Footage Scouting & Watching", willRun: !footageSkip, reason: footageSkip, clips },
    { phase: 3, key: "ideation", label: "Strategy & Concept-First Ideation", willRun: true, reason: null }
  ];
}

// Kickoff Phase 1: Milo finds and studies up to `maxReferences` reference clips through the same two-pass teardown
// as a pasted URL. Nothing here is fatal: with no candidates, a failed listing or a failed download the kickoff
// simply moves on with what it has. Resolves { referencesStudied, memoryAdded, strategies, ideas, shotRequests }
// (what the calibrated reviews put on the board), or null when cancelled.
async function kickoffResearch(db, project, ctx, { query, autoQuery = false, tiktokHandle, maxReferences, apiKey, driver }) {
  const out = { referencesStudied: 0, memoryAdded: 0, strategies: 0, ideas: 0, shotRequests: 0 };
  let candidates;
  let source = tiktokHandle ? `TikTok @${tiktokHandle}` : `YouTube Shorts search "${query}"`;
  try {
    const discovered = await discoverWithSmartQueries({
      query,
      autoQuery,
      project,
      apiKey,
      tiktokHandle,
      limit: RESEARCH_DISCOVERY_LIMIT,
      signal: ctx.signal,
      onChild: ctx.attachChild,
      log: ctx.log
    });
    candidates = discovered.candidates;
    source = discovered.source;
  } catch (err) {
    if (ctx.isCancelled()) return null;
    ctx.log(`Could not list reference candidates from ${source} (${errorLine(err)}) — continuing without new references.`);
    return out;
  }
  if (ctx.isCancelled()) return null;
  ctx.log(`Discovered ${candidates.length} short-form candidate${candidates.length === 1 ? "" : "s"} from ${source}.`);
  if (!candidates.length) {
    ctx.log("No short-form candidates were found — continuing without new references.");
    return out;
  }

  const isStudied = (c) => referenceUrlVariants(c.url).some((url) => db.getAssetBySourceUrl(project.id, url));
  // The pipeline announces its own stages; inside a kickoff the stage label stays on the phase, so they only log.
  const pipelineCtx = { ...ctx, stage: () => {} };
  let attempts = 0;
  for (const candidate of candidates) {
    if (out.referencesStudied >= maxReferences || attempts >= maxReferences + RESEARCH_SPARE_DOWNLOADS) break;
    if (isStudied(candidate)) continue;
    const flightKey = `${project.id}|${candidate.url}`;
    if (referenceImportsInFlight.has(flightKey)) continue;
    attempts++;
    referenceImportsInFlight.add(flightKey);
    try {
      ctx.log(`Studying reference ${out.referencesStudied + 1} of ${maxReferences}: ${describeCandidate(candidate)}`);
      ctx.log(REFERENCE_STAGES.fetch);
      const done = await runReferencePipeline(db, project, pipelineCtx, {
        normalizedUrl: candidate.url,
        platform: candidate.platform,
        apiKey,
        driver
      });
      if (!done) return null;
      out.referencesStudied++;
      const applied = done.result.applied;
      out.memoryAdded += applied.memory.length;
      out.strategies += applied.strategies.length;
      for (const id of applied.ideas) {
        if (db.getIdea(project.id, id)?.kind === "shot_request") out.shotRequests++;
        else out.ideas++;
      }
    } catch (err) {
      if (ctx.isCancelled()) return null;
      ctx.log(`Could not study ${candidate.url}: ${errorLine(err)}`);
      // A link that cannot be downloaded costs nothing: try the next one. Anything later already spent a model call.
      if (!err?.downloadFailed) break;
    } finally {
      referenceImportsInFlight.delete(flightKey);
    }
  }
  if (!out.referencesStudied) ctx.log("No reference could be studied this time — continuing with footage and ideation.");
  return out;
}

// Async Milo run: the whole first session of a new project in one live, cancellable run.
//  Phase 1 — autonomous reference research (only when the project has no studied reference yet)
//  Phase 2 — watch up to `maxFootage` unwatched footage clips (whole clip, or a Highlight Scout Reel past 90s);
//            only teardowns are saved here, no per-clip ideas
//  Phase 3 — one concept-first ideation pass over everything now in SQLite, through the project's driver
// Phases 1 and 2 never fail the run: a problem is traced and the kickoff moves on. Cancel is checked between
// every step, and the run's signal / attached child stop whatever is in flight (yt-dlp, FFmpeg, a CLI, a fetch).
function startKickoffRun(db, project, { apiKey, driver, phases, maxReferences, maxFootage, query, autoQuery = false, tiktokHandle }) {
  const [researchPhase, footagePhase] = phases;
  const firstStage = researchPhase.willRun ? KICKOFF_STAGES.research : (footagePhase.willRun ? "Phase 2/3 · Scouting & watching footage…" : KICKOFF_STAGES.ideation);

  return startTrackedRun(
    {
      db,
      projectId: project.id,
      agent: "milo",
      driver,
      stageLabel: firstStage,
      promptSummary: "Autonomous studio kickoff",
      trace: ["Milo is kicking off the studio: references → footage → strategies & ideas."],
      doneStageLabel: KICKOFF_STAGES.done
    },
    async (ctx) => {
      const result = {
        referencesStudied: 0,
        footageWatched: 0,
        strategiesCreated: 0,
        ideasCreated: 0,
        shotRequestsCreated: 0,
        memoryAdded: 0,
        fallbackDriverUsed: false
      };

      // A CLI driver that is not installed cannot run Pass 2 or Phase 3: use the API for the whole kickoff.
      let activeDriver = driver;
      if (activeDriver !== "openai-api" && !findBinary(activeDriver)) {
        ctx.log(`${activeDriver === "codex" ? "Codex CLI" : "Claude Code CLI"} is not installed on this machine — using openai-api for this kickoff.`);
        activeDriver = "openai-api";
        result.fallbackDriverUsed = true;
      }

      // ---- Phase 1: autonomous reference research ----------------------------------------------------
      if (researchPhase.willRun) {
        ctx.stage(KICKOFF_STAGES.research);
        ctx.log(KICKOFF_STAGES.research);
        const research = await kickoffResearch(db, project, ctx, { query, autoQuery, tiktokHandle, maxReferences, apiKey, driver: activeDriver });
        if (!research || ctx.isCancelled()) return null;
        result.referencesStudied = research.referencesStudied;
        result.memoryAdded += research.memoryAdded;
        // A calibrated review may also add a strategy or a shot request: they count as kickoff output too.
        result.strategiesCreated += research.strategies;
        result.ideasCreated += research.ideas;
        result.shotRequestsCreated += research.shotRequests;
      } else {
        ctx.log(`Phase 1/3 skipped — ${researchPhase.reason}`);
      }
      if (ctx.isCancelled()) return null;

      // ---- Phase 2: whole-footage scouting & watching ------------------------------------------------
      if (footagePhase.willRun) {
        const clips = unwatchedFootage(db, project.id).slice(0, maxFootage);
        if (!clips.length) ctx.log("Phase 2/3 skipped — No unwatched footage on disk.");
        for (let i = 0; i < clips.length; i++) {
          if (ctx.isCancelled()) return null;
          const asset = clips[i];
          const label = `Phase 2/3 · Scouting & watching ${shortFilename(asset.filename, 60)} (${i + 1}/${clips.length})…`;
          ctx.stage(label);
          ctx.log(label);
          try {
            const watched = await watchAssetSmart(db, project, asset, apiKey, ctx, { stage: ctx.log });
            if (!watched || ctx.isCancelled()) return null;
            // Teardown only: Phase 3 forms the ideas, across every clip at once.
            db.saveAssetTeardown(project.id, asset.id, watched.teardown);
            result.footageWatched++;
            ctx.log(`Saved Milo's teardown of ${shortFilename(asset.filename, 60)}.`);
          } catch (err) {
            if (ctx.isCancelled()) return null;
            ctx.log(`Could not watch ${shortFilename(asset.filename, 60)}: ${errorLine(err)} — moving on.`);
          }
        }
      } else {
        ctx.log(`Phase 2/3 skipped — ${footagePhase.reason}`);
      }
      if (ctx.isCancelled()) return null;

      // ---- Phase 3: strategies & concept-first ideation ----------------------------------------------
      ctx.stage(KICKOFF_STAGES.ideation);
      ctx.log(KICKOFF_STAGES.ideation);
      // Read again: Phase 1's reference cards + memory rule and Phase 2's teardowns are in SQLite now.
      const snapshot = db.getProjectSnapshot(project.id);
      const prompt = buildMiloContextPrompt(snapshot, KICKOFF_INSTRUCTION);
      const ask = (via) => runDriverPrompt({
        driver: via,
        apiKey,
        prompt,
        // CLI agents run in an empty scratch folder, never inside the repo or the user's footage folder.
        cwd: path.join(runtimeDataDir(db), "agent-work", project.id),
        signal: ctx.signal,
        onLine: via === "openai-api" ? undefined : ctx.log,
        onChild: ctx.attachChild
      });
      const hasPlan = (actions) => actions.new_strategies.length + actions.new_ideas.length > 0;

      let answer;
      let actions;
      try {
        ctx.log(`Planning via ${activeDriver}...`);
        answer = await ask(activeDriver);
        actions = parseMiloActions(answer.text);
        // An unauthenticated CLI often exits 0 after printing a login hint: that is not a plan.
        if (activeDriver !== "openai-api" && !hasPlan(actions)) throw new Error("it returned no strategies or ideas");
      } catch (err) {
        if (ctx.isCancelled()) return null;
        if (activeDriver === "openai-api") throw new Error(`Phase 3 could not finish: ${errorLine(err)}`);
        ctx.log(`${activeDriver} could not produce the kickoff plan (${errorLine(err)}) — falling back to openai-api so the kickoff still completes.`);
        activeDriver = "openai-api";
        result.fallbackDriverUsed = true;
        try {
          answer = await ask(activeDriver);
        } catch (retryErr) {
          if (ctx.isCancelled()) return null;
          throw new Error(`Phase 3 could not finish: ${errorLine(retryErr)}`);
        }
        actions = parseMiloActions(answer.text);
      }
      if (ctx.isCancelled()) return null;

      const tokens = tokenCount(answer.usage);
      ctx.log(`Milo's plan came back via ${activeDriver} in ${(answer.elapsedMs / 1000).toFixed(1)}s${tokens ? ` (${tokens} tokens)` : ""}.`);
      const applied = applyMiloActions(db, project.id, actions, { source: "milo" });
      for (const note of applied.skipped) ctx.log(note);
      ctx.log(summarizeApplied(applied));

      // Counted from the rows that were really saved, not from what Milo asked for.
      const kinds = applied.ideas.map((id) => db.getIdea(project.id, id)?.kind);
      result.strategiesCreated += applied.strategies.length;
      result.ideasCreated += kinds.filter((kind) => kind === "idea").length;
      result.shotRequestsCreated += kinds.filter((kind) => kind === "shot_request").length;
      result.memoryAdded += applied.memory.length;
      ctx.log(KICKOFF_STAGES.done);
      return { ...result, driver: activeDriver, reply: actions.reply || "" };
    }
  );
}

// One of an idea's Brand & Edit assets, re-checked right before a render: it must still be this project's asset of
// the expected kind, with a matching file extension, and still be a file on disk. Returns
// { asset, path } when usable, { asset, missing: true } when the file is gone, or null when nothing is assigned.
function resolveBrandAsset(db, projectId, assetId, kind) {
  if (!assetId) return null;
  const asset = db.getAsset(projectId, assetId);
  if (!asset || asset.kind !== kind) return null;
  const allowed = kind === "audio" ? AUDIO_EXTS : IMAGE_EXTS;
  try {
    const real = fs.realpathSync(asset.filePath);
    if (allowed.has(path.extname(real).toLowerCase()) && fs.statSync(real).isFile()) return { asset, path: real };
  } catch {
    // File moved or deleted since it was scanned.
  }
  return { asset, missing: true };
}

// A multi-clip idea's segments, re-checked right before a render: every one must still be this project's footage
// and still be a file on disk. Returns [{ assetId, start, end, note?, asset }] (empty for a single-clip idea);
// throws a 400 naming the first segment that can no longer be cut.
function resolveIdeaSegments(db, projectId, idea) {
  return (idea.segments || []).map((segment, index) => {
    const asset = db.getAsset(projectId, segment.assetId);
    if (!asset || asset.kind !== "footage") {
      throw new HttpError(400, `Segment ${index + 1} of this idea is no longer a footage clip in this project. Edit its segments before approving it.`);
    }
    if (!fs.existsSync(asset.filePath)) throw new HttpError(400, `${asset.filename} is no longer on disk. Rescan the folder.`);
    return { ...segment, asset };
  });
}

// "1.0s", "4.25s": one decimal unless the second one carries information.
function fmtCutSeconds(value) {
  const n = Number(value) || 0;
  return `${Math.round(n * 100) % 10 === 0 ? n.toFixed(1) : n.toFixed(2)}s`;
}

// A filename cut to `max` characters with its extension kept, for one-line summaries.
function shortFilename(filename, max) {
  const name = String(filename ?? "");
  if (name.length <= max) return name;
  const ext = path.extname(name).slice(0, 6);
  return `${name.slice(0, Math.max(1, max - ext.length - 1))}…${ext}`;
}

// Async Rover run: real FFmpeg 9:16 cut + cover into <data dir>/cuts/<projectId>/, then a row in `cuts`.
// A single-clip idea is trimmed from `asset`; a multi-clip idea passes its resolved `segments` (see
// resolveIdeaSegments) and they are stitched in order into one cut — `asset` is not used then.
// The idea's Brand & Edit assets (audioAssetId / overlayAssetId) are mixed in and overlaid when still on disk.
//
// `roverDriver` picks the editor. "ffmpeg" is the deterministic render described above. "claude" / "codex" hand the
// idea to a local editing agent first (runRoverAgent): it gets Milo's brief, the footage, every Brand & Edit asset
// and Strategy Memory in a scratch folder under <data dir>/agent-work/, and its output.mp4 + cover.png become the
// cut. If the agent's CLI is missing or it does not leave a valid video behind, Rover says so in the trace and
// falls back to the deterministic render — unless the idea has no source footage picked (asset null, no segments),
// which only an agent can cut, so the run fails instead.
function startRoverRender(db, project, idea, asset, { keepAudio = true, segments = [], roverDriver = "ffmpeg" }) {
  const stitched = segments.length > 0;
  const agentic = roverDriver === "claude" || roverDriver === "codex";
  const agentReady = agentic && Boolean(findBinary(roverDriver));
  const agentLabel = roverDriverLabel(roverDriver);
  const canRenderDeterministic = stitched || Boolean(asset);
  const ffmpegStageLabel = stitched ? "Rover queued FFmpeg 9:16 multi-clip render..." : "Rover queued FFmpeg 9:16 render...";
  const cutId = "cut_" + crypto.randomBytes(8).toString("hex");
  const outDir = runtimeCutsDir(db, project.id);
  const outMp4 = path.join(outDir, `${cutId}.mp4`);
  const outCover = path.join(outDir, `${cutId}-cover.png`);
  const discard = () => {
    fs.rmSync(outMp4, { force: true });
    fs.rmSync(outCover, { force: true });
    try { db.updateIdea(project.id, idea.id, { status: "waiting" }); } catch { /* store closed during shutdown */ }
  };

  return startTrackedRun(
    {
      db,
      projectId: project.id,
      agent: "rover",
      driver: agentReady ? roverDriver : "ffmpeg",
      stageLabel: agentReady ? `Rover (${agentLabel}) editing video & mixing assets…` : ffmpegStageLabel,
      promptSummary: `Render 9:16 cut: ${idea.title}`,
      trace: [`Claimed approved idea "${idea.title}"`]
    },
    async (ctx) => {
      try {
        // Runs synchronously with the run row's creation, so an idea is never "producing" without a run.
        db.updateIdea(project.id, idea.id, { status: "producing" });
        fs.mkdirSync(outDir, { recursive: true });

        // An editing agent goes first. Whatever stops it short of a valid video — other than Stop — hands the idea
        // to the deterministic render below.
        let fallbackFrom = null;
        if (agentic) {
          let reason = `${agentLabel} CLI is not installed on this machine`;
          if (agentReady) {
            try {
              const delivered = await renderWithAgent(ctx);
              if (delivered) return delivered;
            } catch (err) {
              reason = redactSecrets(err?.message || "unknown error").slice(0, 200);
            }
            if (ctx.isCancelled()) {
              discard();
              return null;
            }
          }
          if (!canRenderDeterministic) {
            throw new Error(`Rover agent (${roverDriver}) could not finish (${reason}), and this idea has no source footage picked for a deterministic FFmpeg cut.`);
          }
          ctx.log(`Rover agent (${roverDriver}) could not finish (${reason}) — falling back to deterministic FFmpeg cut.`);
          fallbackFrom = roverDriver;
          // The run row names the editor that really made the cut.
          try { db.updateRun(ctx.runId, { driver: "ffmpeg" }); } catch { /* store closed during shutdown */ }
          ctx.stage(ffmpegStageLabel);
        }

        // Probe every source clip as it is on disk NOW (each distinct clip once) and report it in the trace.
        const probes = new Map();
        for (const clip of stitched ? segments.map((seg) => seg.asset) : [asset]) {
          if (probes.has(clip.id)) continue;
          const probe = await probeVideo(clip.filePath, { maxDurationSec: null });
          probes.set(clip.id, probe);
          ctx.log(`Validated ${clip.filename} (${probe.width}x${probe.height}, ${probe.duration.toFixed(1)}s, audio=${probe.hasAudio})`);
        }
        const meta = stitched ? null : probes.get(asset.id);

        // Multi-clip: clamp every window to its clip's real duration, then say exactly what gets stitched.
        // Trace lines, run results and saved copy name clips and brand assets by filename only — never by local path.
        const clips = segments.map((seg, index) => {
          const probe = probes.get(seg.asset.id);
          const window = clampSegmentWindow(seg.start, seg.end, probe.duration);
          if (!window) throw new Error(`Segment ${index + 1} no longer fits inside ${seg.asset.filename}. Edit the idea's segments.`);
          return { ...window, assetId: seg.asset.id, filename: seg.asset.filename, note: seg.note || "", inputPath: seg.asset.filePath, duration: probe.duration, hasAudio: probe.hasAudio };
        });
        if (stitched) {
          // One summary line (filenames shortened so 8 segments fit a trace line), then one full line per segment.
          ctx.log(`Stitching ${clips.length} segment${clips.length === 1 ? "" : "s"}: ${clips.map((c) => `${shortFilename(c.filename, 24)} (${fmtCutSeconds(c.start)}-${fmtCutSeconds(c.end)})`).join(" + ")}`);
          clips.forEach((c, index) => {
            const audio = c.hasAudio ? (keepAudio ? "clip audio" : "clip audio muted") : "silent clip";
            ctx.log(`Segment ${index + 1}/${clips.length}: ${shortFilename(c.filename, 120)} ${fmtCutSeconds(c.start)}-${fmtCutSeconds(c.end)} (${fmtCutSeconds(c.end - c.start)}, ${audio})${c.note ? ` — ${c.note}` : ""}`);
          });
        }
        const sourceHasAudio = stitched ? clips.some((c) => c.hasAudio) : meta.hasAudio;

        const audioAsset = resolveBrandAsset(db, project.id, idea.audioAssetId, "audio");
        const overlayAsset = resolveBrandAsset(db, project.id, idea.overlayAssetId, "visual");
        if (audioAsset?.path) {
          ctx.log(`Audio asset: ${audioAsset.asset.filename} (${Number(audioAsset.asset.durationSec || 0).toFixed(1)}s) — ${keepAudio && sourceHasAudio ? "mixing under the clip audio at 45%" : "using it as the soundtrack"}.`);
        } else if (audioAsset?.missing) {
          ctx.log(`Audio asset ${audioAsset.asset.filename} is no longer on disk — rendering without it.`);
        }
        if (overlayAsset?.path) {
          ctx.log(`Visual overlay: ${overlayAsset.asset.filename} (${overlayAsset.asset.width}x${overlayAsset.asset.height}) — placing it in the bottom-right safe area.`);
        } else if (overlayAsset?.missing) {
          ctx.log(`Visual overlay ${overlayAsset.asset.filename} is no longer on disk — rendering without it.`);
        }

        ctx.stage(stitched
          ? `Running hardened FFmpeg 9:16 (720x1280) stitch of ${clips.length} segment${clips.length === 1 ? "" : "s"} & cover extraction...`
          : "Running hardened FFmpeg 9:16 (720x1280) crop, trim & cover extraction...");
        const brandOptions = {
          outputMp4: outMp4,
          outputCover: outCover,
          hookOverlay: idea.hookOverlay || "",
          keepAudio,
          audioTrackPath: audioAsset?.path || null,
          overlayImagePath: overlayAsset?.path || null
        };
        const rendered = await renderTikTokCut(stitched
          ? { ...brandOptions, segments: clips.map(({ inputPath, start, end, duration, hasAudio }) => ({ inputPath, start, end, duration, hasAudio })) }
          : {
            ...brandOptions,
            inputPath: asset.filePath,
            trimStart: idea.trimStart ?? 0,
            trimEnd: idea.trimEnd ?? Math.min(meta.duration, 12),
            duration: meta.duration,
            hasAudio: meta.hasAudio
          });
        if (ctx.isCancelled()) {
          discard();
          return null;
        }

        // Describe the audio that is really in the file, from what the renderer reports it did.
        const audioName = audioAsset?.asset.filename;
        let audioPolicy = keepAudio && sourceHasAudio ? "Preserved original clip audio." : "Silent export — add a trending TikTok sound in-app.";
        if (stitched && keepAudio && sourceHasAudio && clips.some((c) => !c.hasAudio)) {
          audioPolicy = "Preserved original clip audio; segments cut from silent clips stay silent.";
        }
        if (rendered.audioMode === "mixed") {
          audioPolicy = `Preserved original clip audio, mixed with brand audio "${audioName}" at 45%.`;
        } else if (rendered.audioMode === "replaced") {
          const silentSource = stitched && clips.length > 1 ? "source clips are silent" : "source clip is silent";
          audioPolicy = `Soundtrack: brand audio "${audioName}" (${sourceHasAudio ? "original clip audio muted" : silentSource}).`;
        }
        const overlayNote = rendered.overlayImageApplied ? ` Overlay: ${overlayAsset.asset.filename} (bottom-right).` : "";
        const segmentCount = rendered.segmentCount ?? 1;
        const editNote = stitched
          ? `Stitched ${segmentCount} segment${segmentCount === 1 ? "" : "s"} (9:16 720x1280): ${clips.map((c) => `${shortFilename(c.filename, 60)} ${fmtCutSeconds(c.start)}-${fmtCutSeconds(c.end)}`).join(" + ")}.`
          : `Trimmed ${rendered.start.toFixed(1)}s -> ${rendered.end.toFixed(1)}s of ${asset.filename} (9:16 720x1280).`;

        const cut = db.transaction(() => {
          const row = db.addCut(project.id, {
            id: cutId,
            ideaId: idea.id,
            title: idea.title,
            videoPath: outMp4,
            coverPath: outCover,
            durationSec: rendered.durationSec,
            audioPolicy,
            soundNote: idea.soundNote || "Pair with a crisp beat drop on the opening reveal.",
            caption: idea.tiktokCaption || `${project.name} #tiktok`,
            notes: `${editNote}${overlayNote}`,
            status: "review"
          });
          db.updateIdea(project.id, idea.id, { status: "delivered" });
          return row;
        });
        ctx.log(`Rendered ${cutId}.mp4 (${rendered.durationSec}s 9:16 H.264${stitched ? `, ${segmentCount} segment${segmentCount === 1 ? "" : "s"} stitched` : ""}) + ${cutId}-cover.png`);
        ctx.log("Packaged ready-to-post TikTok Export Pack (.zip) — delivered to Review Bay.");
        return {
          cutId: cut.id,
          ideaId: idea.id,
          cut: publicCut(cut),
          segmentCount,
          // What a multi-clip cut was really stitched from, in order (empty for a single-clip cut).
          segments: clips.map(({ assetId, filename, start, end, note }) => ({ assetId, filename, start, end, ...(note ? { note } : {}) })),
          audioAssetId: rendered.audioTrackApplied ? audioAsset.asset.id : null,
          overlayAssetId: rendered.overlayImageApplied ? overlayAsset.asset.id : null,
          audioMode: rendered.audioMode,
          roverDriver: "ffmpeg",
          ...(fallbackFrom ? { roverFallbackFrom: fallbackFrom } : {})
        };
      } catch (err) {
        discard();
        throw err;
      }
    }
  );

  // The agentic edit. Resolves the run result once the agent's cut is in Review Bay, null when the run was
  // stopped, and throws when the agent did not leave a valid video (the caller falls back). The scratch folder
  // is removed on every path.
  async function renderWithAgent(ctx) {
    const workDir = path.join(runtimeDataDir(db), "agent-work", project.id, ctx.runId);
    try {
      const brief = buildRoverEditBrief(db.getProjectSnapshot(project.id), idea, {
        outputMp4: path.join(workDir, "output.mp4"),
        coverPng: path.join(workDir, "cover.png"),
        drawtextAvailable: hasDrawtextFilter(),
        keepSourceAudio: keepAudio
      });
      const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
      ctx.log(`Briefed Rover (${agentLabel}): ${count(brief.idea.segments.length, "planned segment")}, ${count(brief.footageAssets.length, "footage clip")}, ${count(brief.brandAssets.length, "brand asset")}, ${count(brief.strategyMemory.length, "Strategy Memory rule")}, ${count(brief.revisionNotes.length, "revision note")}.`);

      const out = await runRoverAgent({
        driver: roverDriver,
        workDir,
        brief,
        onLine: ctx.log,
        onChild: ctx.attachChild,
        signal: ctx.signal
      });
      if (ctx.isCancelled()) return null;

      fs.copyFileSync(out.outputMp4, outMp4);
      fs.copyFileSync(out.coverPng, outCover);
      const { meta } = out;
      const durationSec = Math.round(meta.duration * 10) / 10;
      ctx.log(`Validated output.mp4 with ffprobe (${meta.width}x${meta.height}, ${meta.videoCodec}, ${durationSec}s, audio=${meta.hasAudio})`);
      if (meta.width !== 720 || meta.height !== 1280) ctx.log(`Note: the agent's cut is ${meta.width}x${meta.height}, not 720x1280.`);

      const audioPolicy = out.audioPolicy
        || (meta.hasAudio ? `Audio mixed by Rover (${agentLabel}).` : "Silent export — add a trending TikTok sound in-app.");
      const notes = [
        `Edited by Rover (${agentLabel}) — ${meta.width}x${meta.height}, ${durationSec}s.`,
        out.summary,
        out.editsApplied.length ? `Edits: ${out.editsApplied.join("; ")}.` : "",
        out.assetsUsed.length ? `Assets: ${out.assetsUsed.join(", ")}.` : ""
      ].filter(Boolean).join(" ");

      const cut = db.transaction(() => {
        const row = db.addCut(project.id, {
          id: cutId,
          ideaId: idea.id,
          title: idea.title,
          videoPath: outMp4,
          coverPath: outCover,
          durationSec,
          audioPolicy: audioPolicy.slice(0, 400),
          soundNote: idea.soundNote || "Pair with a crisp beat drop on the opening reveal.",
          caption: idea.tiktokCaption || `${project.name} #tiktok`,
          notes: notes.slice(0, 1000),
          status: "review"
        });
        db.updateIdea(project.id, idea.id, { status: "delivered" });
        return row;
      });
      ctx.log(`Rover (${agentLabel}) delivered ${cutId}.mp4 (${durationSec}s) + ${cutId}-cover.png in ${(out.elapsedMs / 1000).toFixed(1)}s`);
      ctx.log("Packaged ready-to-post TikTok Export Pack (.zip) — delivered to Review Bay.");
      return {
        cutId: cut.id,
        ideaId: idea.id,
        cut: publicCut(cut),
        roverDriver,
        summary: out.summary,
        editsApplied: out.editsApplied,
        assetsUsed: out.assetsUsed,
        audioPolicy: cut.audioPolicy,
        elapsedMs: out.elapsedMs,
        video: { width: meta.width, height: meta.height, durationSec, hasAudio: meta.hasAudio, videoCodec: meta.videoCodec }
      };
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

// What Rover edits with when nothing narrower is set: the request body, then the project, then the best this
// machine has. Returns a member of ROVER_DRIVERS or null ("auto"); anything else is a 400.
function roverDriverFromBody(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !ROVER_DRIVERS.includes(value)) throw new HttpError(400, "roverDriver must be claude, codex, or ffmpeg.");
  return value;
}

// The newest Astra conversation of a project, so a follow-up to Milo keeps what it saw and heard.
function latestAstraResponseId(snapshot) {
  const lastSteer = snapshot.runs.find((r) => r.agent === "milo" && r.status === "done" && r.result?.responseId);
  const lastTeardown = snapshot.assets
    .filter((a) => a.teardown?.responseId)
    .sort((a, b) => String(b.teardown.analyzedAt || "").localeCompare(String(a.teardown.analyzedAt || "")))[0];
  return lastSteer?.result?.responseId || lastTeardown?.teardown?.responseId || null;
}

// Review Bay -> Milo: the founder asked for changes on a cut, so Milo revises the reopened idea with update_ideas.
// Never throws — a review is saved whether or not Milo could be woken. Returns { miloRunId, miloDriver } or
// { miloRunId: null, miloSkippedReason }.
function wakeMiloForRevision(db, req, project, { cut, idea, note, remembered }) {
  const skipped = (miloSkippedReason) => ({ miloRunId: null, miloDriver: null, miloSkippedReason });
  try {
    if (hasActiveRun(project.id, "milo")) return skipped("Milo is already working on this project.");
    if (activeRunCount() >= MAX_ACTIVE_RUNTIME_RUNS) return skipped("Too many agent runs are in progress.");

    let driver = project.driver || detectEnvironment().recommendedDriver;
    if (!DRIVERS.includes(driver) || (driver !== "openai-api" && !findBinary(driver))) driver = "openai-api";
    const apiKey = driver === "openai-api" ? getLocalOpenAiKey(req.headers["x-openai-key"]) : "";
    if (driver === "openai-api" && !apiKey) return skipped("No agent CLI or OpenAI API key is available to wake Milo.");

    const instruction = [
      `REVIEW BAY FEEDBACK on the cut "${cut.title}" (idea id "${idea.id}").`,
      `The founder requested changes: "${note}"`,
      remembered ? "This note was also saved to Strategy Memory as a standing rule." : "This is a one-off note for this cut; it was not added to Strategy Memory.",
      `Use update_ideas on id "${idea.id}" to revise its edit plan (segments, hook_overlay, brief, sound_note, audio_asset_id, overlay_asset_id, tiktok_caption) so it directly addresses the founder's feedback and is ready to send straight back to Rover.`,
      "Change only what the feedback calls for. Do not create new ideas for this."
    ].join(" ");
    const snapshot = db.getProjectSnapshot(project.id);
    const run = spawnAgentRun({
      db,
      projectId: project.id,
      agent: "milo",
      driver,
      prompt: buildMiloContextPrompt(snapshot, instruction),
      promptSummary: `Revise "${cut.title}" from Review Bay feedback: ${note}`,
      cwd: path.join(runtimeDataDir(db), "agent-work", project.id),
      apiKey,
      previousResponseId: driver === "openai-api" ? latestAstraResponseId(snapshot) : null
    });
    return { miloRunId: run.runId, miloDriver: driver };
  } catch (err) {
    return skipped(redactSecrets(err?.message || "Milo could not be started.").slice(0, 300));
  }
}

function sendRuntimeExport(res, db, projectId, cutId) {
  const cut = db.getCut(projectId, cutId);
  if (!cut) throw new HttpError(404, "Export pack not found.");
  const cutsDir = runtimeCutsDir(db, projectId) + path.sep;
  const videoPath = path.resolve(cut.videoPath);
  const coverPath = path.resolve(cut.coverPath);
  if (!videoPath.startsWith(cutsDir) || !coverPath.startsWith(cutsDir) || !fs.existsSync(videoPath) || !fs.existsSync(coverPath)) {
    throw new HttpError(404, "The rendered files for this cut are no longer on disk.");
  }

  const posts = db.listPosts(projectId).filter((p) => p.cutId === cut.id);
  const copyTxt = [
    `TITLE: ${cut.title}`,
    `DURATION: ${cut.durationSec}s (9:16 vertical)`,
    `AUDIO POLICY: ${cut.audioPolicy}`,
    ``,
    `TIKTOK CAPTION:`,
    cut.caption,
    ``,
    `MILO SOUND & TIMING NOTE (GPT-6.3 Astra):`,
    cut.soundNote,
    ``,
    `EDIT NOTES:`,
    cut.notes
  ].join("\n");
  const notes = {
    id: cut.id,
    title: cut.title,
    status: cut.status,
    durationSec: cut.durationSec,
    audioPolicy: cut.audioPolicy,
    soundNote: cut.soundNote,
    caption: cut.caption,
    notes: cut.notes,
    changeNotes: cut.changeNotes,
    posts: posts.map((p) => ({ platform: p.platform, url: p.url, publishedAt: p.publishedAt, views: p.views, likes: p.likes })),
    createdAt: cut.createdAt
  };

  const zipBuf = buildZip([
    { name: `${cut.id}/video.mp4`, data: fs.readFileSync(videoPath) },
    { name: `${cut.id}/cover.png`, data: fs.readFileSync(coverPath) },
    { name: `${cut.id}/post_copy.txt`, data: copyTxt },
    { name: `${cut.id}/astra_notes.json`, data: JSON.stringify(notes, null, 2) }
  ]);

  setSecurityHeaders(res);
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", `attachment; filename="${cut.id}-tiktok-pack.zip"`);
  res.setHeader("Content-Length", String(zipBuf.length));
  res.end(zipBuf);
}

// Serves ONLY files SQLite already knows about: a registered asset by its id, or a rendered cut by its id.
// The URL never contributes a path segment, so there is no way to read an arbitrary file.
// A registered asset is only served as what its kind says it is: video for footage / references, an audio file for
// 'audio' brand assets, a still image for 'visual' ones.
function sendRuntimeMedia(req, res, db, projectId, fileName) {
  let filePath = null;

  const cutMatch = fileName.match(/^(cut_[a-f0-9]{8,32})(\.mp4|-cover\.png)$/);
  const assetMatch = fileName.match(/^(ast_[a-f0-9]{8,32})(\.[a-z0-9]{2,5})$/);
  if (cutMatch) {
    const cut = db.getCut(projectId, cutMatch[1]);
    if (cut) {
      const candidate = path.resolve(cutMatch[2] === ".mp4" ? cut.videoPath : cut.coverPath);
      if (candidate.startsWith(runtimeCutsDir(db, projectId) + path.sep)) filePath = candidate;
    }
  } else if (assetMatch) {
    const asset = db.getAsset(projectId, assetMatch[1]);
    if (asset && path.extname(asset.filePath).toLowerCase() === assetMatch[2]) {
      try {
        const real = fs.realpathSync(asset.filePath);
        const allowed = asset.kind === "audio" ? AUDIO_EXTS : (asset.kind === "visual" ? IMAGE_EXTS : VIDEO_EXTS);
        if (allowed.has(path.extname(real).toLowerCase())) filePath = real;
      } catch {
        // File moved or deleted since it was scanned.
      }
    }
  } else {
    throw new HttpError(400, "Invalid media path.");
  }

  if (!filePath || !serveFileWithRange(req, res, filePath, "private, no-store")) {
    throw new HttpError(404, "Media file not found.");
  }
}

async function routeRuntime(req, res, url) {
  const { pathname } = url;
  const method = req.method;
  const db = await getDb();
  let m;

  // GET /api/runtime/status
  if (method === "GET" && pathname === "/api/runtime/status") {
    return sendJson(res, 200, {
      hostedMode: false,
      env: detectEnvironment(),
      projects: db.listProjects(),
      activeRuns: activeRunCount()
    });
  }

  // GET /api/runtime/projects
  if (method === "GET" && pathname === "/api/runtime/projects") {
    return sendJson(res, 200, { projects: db.listProjects() });
  }

  // POST /api/runtime/projects
  if (method === "POST" && pathname === "/api/runtime/projects") {
    const body = await readRuntimeBody(req);
    const name = optionalText(body.name, 120);
    if (!name) throw new HttpError(400, "Project name is required.");
    const driver = optionalText(body.driver, 32);
    if (driver && !DRIVERS.includes(driver)) throw new HttpError(400, "driver must be codex, claude, or openai-api.");

    const roverDriver = roverDriverFromBody(body.roverDriver);

    const footageRaw = optionalText(body.footageDir, 1024);
    const referencesRaw = optionalText(body.referencesDir, 1024);
    const brandAssetsRaw = optionalText(body.brandAssetsDir, 1024);
    const project = db.createProject({
      name,
      pitch: optionalText(body.pitch, 600),
      url: optionalText(body.url, 500),
      audience: optionalText(body.audience, 240),
      goal: optionalText(body.goal, 400),
      // Store the canonical folder when it exists; otherwise keep what was typed so a rescan can pick it up later.
      footageDir: footageRaw ? (resolveDirectory(footageRaw) || footageRaw) : null,
      referencesDir: referencesRaw ? (resolveDirectory(referencesRaw) || referencesRaw) : null,
      brandAssetsDir: brandAssetsRaw ? (resolveDirectory(brandAssetsRaw) || brandAssetsRaw) : null,
      driver: driver || null,
      roverDriver
    });
    const scan = await scanProjectFolders(db, project);
    return sendJson(res, 201, { ...runtimeSnapshot(db, project.id), scan });
  }

  // GET /api/runtime/runs/:runId
  if (method === "GET" && (m = pathname.match(/^\/api\/runtime\/runs\/([a-zA-Z0-9_-]{4,64})$/))) {
    const run = db.getRun(m[1]);
    if (!run) throw new HttpError(404, "Run not found.");
    return sendJson(res, 200, run);
  }

  // POST /api/runtime/runs/:runId/cancel
  if (method === "POST" && (m = pathname.match(/^\/api\/runtime\/runs\/([a-zA-Z0-9_-]{4,64})\/cancel$/))) {
    const outcome = cancelRun(db, m[1]);
    if (!outcome.found) throw new HttpError(404, "Run not found.");
    return sendJson(res, 200, { cancelled: outcome.cancelled, run: outcome.run });
  }

  // GET /api/runtime/media/:projectId/:assetOrCutFile
  if (method === "GET" && (m = pathname.match(/^\/api\/runtime\/media\/([a-zA-Z0-9_-]{4,64})\/([a-zA-Z0-9._-]{3,80})$/))) {
    return sendRuntimeMedia(req, res, db, m[1], m[2]);
  }

  // GET /api/runtime/export/:projectId/:cutId
  if (method === "GET" && (m = pathname.match(/^\/api\/runtime\/export\/([a-zA-Z0-9_-]{4,64})\/([a-zA-Z0-9_-]{4,64})$/))) {
    return sendRuntimeExport(res, db, m[1], m[2]);
  }

  // Everything below is scoped to one project: /api/runtime/projects/:id[/...]
  m = pathname.match(/^\/api\/runtime\/projects\/([a-zA-Z0-9_-]{4,64})(\/.*)?$/);
  if (!m) throw new HttpError(404, "Not found");
  const project = db.getProject(m[1]);
  if (!project) throw new HttpError(404, "Project not found.");
  const projectId = project.id;
  const rest = m[2] || "";

  // GET /api/runtime/projects/:id
  if (method === "GET" && rest === "") {
    return sendJson(res, 200, runtimeSnapshot(db, projectId));
  }

  // PATCH /api/runtime/projects/:id
  if (method === "PATCH" && rest === "") {
    const body = await readRuntimeBody(req);
    const patch = {};
    for (const [key, max] of [["name", 120], ["pitch", 600], ["url", 500], ["audience", 240], ["goal", 400]]) {
      const value = optionalText(body[key], max);
      if (value !== undefined) patch[key] = value;
    }
    if (patch.name !== undefined && !patch.name) throw new HttpError(400, "Project name cannot be empty.");
    for (const key of ["footageDir", "referencesDir", "brandAssetsDir"]) {
      const value = optionalText(body[key], 1024);
      if (value !== undefined) patch[key] = value ? (resolveDirectory(value) || value) : null;
    }
    if (body.driver !== undefined) {
      const driver = optionalText(body.driver, 32) || null;
      if (driver && !DRIVERS.includes(driver)) throw new HttpError(400, "driver must be codex, claude, or openai-api.");
      patch.driver = driver;
    }
    if (body.roverDriver !== undefined) patch.roverDriver = roverDriverFromBody(body.roverDriver);
    db.updateProject(projectId, patch);
    return sendJson(res, 200, runtimeSnapshot(db, projectId));
  }

  // POST /api/runtime/projects/:id/scan
  if (method === "POST" && rest === "/scan") {
    const scan = await scanProjectFolders(db, project);
    return sendJson(res, 200, { ...runtimeSnapshot(db, projectId), scan });
  }

  // POST /api/runtime/projects/:id/memory
  if (method === "POST" && rest === "/memory") {
    const body = await readRuntimeBody(req);
    const text = optionalText(body.text, 600);
    if (!text) throw new HttpError(400, "Memory rule text is required.");
    let strategyId = null;
    if (body.strategyId) {
      const strategy = db.listStrategies(projectId).find((s) => s.id === String(body.strategyId));
      if (!strategy) throw new HttpError(400, "strategyId does not belong to this project.");
      strategyId = strategy.id;
    }
    const scope = body.scope === "strategy" || (strategyId && body.scope === undefined) ? "strategy" : "project";
    if (db.listMemory(projectId).length >= MAX_MEMORY_RULES_PER_PROJECT) {
      throw new HttpError(409, `Strategy Memory is full (${MAX_MEMORY_RULES_PER_PROJECT} rules). Delete a rule first.`);
    }
    const memory = db.addMemory(projectId, { text, strategyId, scope, source: "user" });
    return sendJson(res, 201, { memory, memoryRules: db.listMemory(projectId) });
  }

  // DELETE /api/runtime/projects/:id/memory/:memId
  if (method === "DELETE" && (m = rest.match(/^\/memory\/([a-zA-Z0-9_-]{4,64})$/))) {
    if (!db.deleteMemory(projectId, m[1])) throw new HttpError(404, "Memory rule not found.");
    return sendJson(res, 200, { deleted: true, memoryRules: db.listMemory(projectId) });
  }

  // PATCH /api/runtime/projects/:id/strategies/:strategyId
  if (method === "PATCH" && (m = rest.match(/^\/strategies\/([a-zA-Z0-9_-]{4,64})$/))) {
    const body = await readRuntimeBody(req);
    const status = optionalText(body.status, 24);
    if (!status || !/^[a-z_]{2,24}$/.test(status)) throw new HttpError(400, "status is required (for example active, paused, retired).");
    const strategy = db.updateStrategyStatus(projectId, m[1], status);
    if (!strategy) throw new HttpError(404, "Strategy not found.");
    return sendJson(res, 200, { strategy });
  }

  // POST /api/runtime/projects/:id/milo/analyze-asset
  if (method === "POST" && rest === "/milo/analyze-asset") {
    const body = await readRuntimeBody(req);
    const asset = db.getAsset(projectId, String(body.assetId || ""));
    if (!asset) throw new HttpError(404, "Asset not found in this project.");
    if (asset.kind !== "footage" && asset.kind !== "reference") {
      throw new HttpError(400, "Milo can only watch video clips. Brand & Edit assets are added to cuts by Rover.");
    }
    if (!fs.existsSync(asset.filePath)) throw new HttpError(400, `${asset.filename} is no longer on disk. Rescan the folder.`);
    const startSec = optionalNumber(body.startSec, "startSec", { max: 86_400 });
    const windowSec = optionalNumber(body.windowSec, "windowSec", { min: 3, max: 90 });
    // An explicit window (startSec and/or windowSec) zooms into that slice. With neither, or mode "auto", Milo
    // decides: the whole clip up to 90s, a Whole-Footage Highlight Scout Reel for anything longer.
    const auto = body.mode === "auto" || (startSec === undefined && windowSec === undefined);
    const slice = auto ? null : { startSec: startSec ?? 0, windowSec: windowSec ?? 30 };
    const apiKey = getLocalOpenAiKey(req.headers["x-openai-key"]);
    if (!apiKey) throw new HttpError(400, "No OpenAI API key available. Add one in the studio or set OPENAI_API_KEY in .env.");
    requireRunSlot();
    const run = startAssetAnalysis(db, project, asset, apiKey, { slice });
    const durationSec = Number(asset.durationSec) || 0;
    return sendJson(res, 202, { runId: run.runId, mode: slice ? "slice" : (durationSec > SCOUT_THRESHOLD_SEC ? "scout-reel" : "full-clip") });
  }

  // POST /api/runtime/projects/:id/references/import  { url }
  // Paste a TikTok / YouTube Shorts link: local yt-dlp download, then the two-pass blind -> calibrated teardown.
  if (method === "POST" && rest === "/references/import") {
    const body = await readRuntimeBody(req);
    let ref;
    try {
      ref = normalizeReferenceUrl(body.url);
    } catch (err) {
      throw new HttpError(400, err.message);
    }

    // Already imported and analyzed: answer from SQLite. No download, no key needed, no model call.
    const existing = db.getAssetBySourceUrl(projectId, ref.normalizedUrl);
    if (existing?.teardown) {
      return sendJson(res, 200, { deduplicated: true, asset: publicAsset(existing) });
    }

    const { apiKey, driver } = requireReferenceTools(req, project);

    const flightKey = `${projectId}|${ref.normalizedUrl}`;
    if (referenceImportsInFlight.has(flightKey)) throw new HttpError(409, "That reference is already being imported.");
    requireRunSlot();

    referenceImportsInFlight.add(flightKey);
    let run;
    try {
      run = startReferenceImport(db, project, { normalizedUrl: ref.normalizedUrl, platform: ref.platform, apiKey, driver });
    } catch (err) {
      referenceImportsInFlight.delete(flightKey);
      throw err;
    }
    run.done.finally(() => referenceImportsInFlight.delete(flightKey));
    return sendJson(res, 202, { runId: run.runId, driver, platform: ref.platform, url: ref.normalizedUrl });
  }

  // POST /api/runtime/projects/:id/research/run  { query?, tiktokHandle?, maxAnalyze? }
  // Milo finds its own references: yt-dlp lists short-form candidates (a YouTube Shorts search by default, or one
  // TikTok profile), then the best unstudied one(s) get the same two-pass teardown as a pasted URL.
  if (method === "POST" && rest === "/research/run") {
    const body = await readRuntimeBody(req);
    const given = (value) => value !== undefined && value !== null && value !== "";

    let tiktokHandle = null;
    if (given(body.tiktokHandle)) {
      try {
        tiktokHandle = sanitizeTiktokHandle(body.tiktokHandle);
      } catch (err) {
        throw new HttpError(400, err.message);
      }
    }
    // A handle picks the mode; a search query is only used (and only validated) without one.
    let query = null;
    let autoQuery = false;
    if (!tiktokHandle) {
      if (given(body.query)) {
        query = typeof body.query === "string" ? sanitizeResearchQuery(body.query) : "";
        if (!query) throw new HttpError(400, "query must be text with at least one letter or number.");
      } else {
        query = buildDefaultResearchQuery(project);
        autoQuery = true;
      }
    }
    const wanted = Math.trunc(Number(body.maxAnalyze));
    const maxAnalyze = Number.isFinite(wanted) ? Math.min(Math.max(wanted, 1), RESEARCH_MAX_ANALYZE) : 1;

    const { apiKey, driver } = requireReferenceTools(req, project);
    if (researchInFlight.has(projectId)) throw new HttpError(409, "Milo is already researching for this project.");
    if (kickoffInFlight.has(projectId)) throw new HttpError(409, "Milo's studio kickoff is still running for this project.");
    requireRunSlot();

    researchInFlight.add(projectId);
    let run;
    try {
      run = startResearchRun(db, project, { query, autoQuery, tiktokHandle, maxAnalyze, apiKey, driver });
    } catch (err) {
      researchInFlight.delete(projectId);
      throw err;
    }
    run.done.finally(() => researchInFlight.delete(projectId));
    return sendJson(res, 202, { runId: run.runId, mode: tiktokHandle ? "tiktok-handle" : "youtube-search", query, tiktokHandle });
  }

  // POST /api/runtime/projects/:id/kickoff
  //   { maxReferences?, maxFootage?, skipResearch?, skipFootage?, researchQuery?, tiktokHandle? }
  // Right after a project is created: research -> whole-footage watching -> strategies & ideas, in one Milo run.
  if (method === "POST" && rest === "/kickoff") {
    const body = await readRuntimeBody(req);
    const given = (value) => value !== undefined && value !== null && value !== "";
    const maxReferences = clampCount(body.maxReferences, 1, KICKOFF_MAX_REFERENCES);
    const maxFootage = clampCount(body.maxFootage, 3, KICKOFF_MAX_FOOTAGE);
    const skipResearch = body.skipResearch === true;
    const skipFootage = body.skipFootage === true;

    // Same input rules as /research/run: a handle picks the mode, a query is only used without one.
    let tiktokHandle = null;
    let query = null;
    let autoQuery = false;
    if (!skipResearch && maxReferences > 0) {
      if (given(body.tiktokHandle)) {
        try {
          tiktokHandle = sanitizeTiktokHandle(body.tiktokHandle);
        } catch (err) {
          throw new HttpError(400, err.message);
        }
      }
      if (!tiktokHandle) {
        if (given(body.researchQuery)) {
          query = typeof body.researchQuery === "string" ? sanitizeResearchQuery(body.researchQuery) : "";
          if (!query) throw new HttpError(400, "researchQuery must be text with at least one letter or number.");
        } else {
          query = buildDefaultResearchQuery(project);
          autoQuery = true;
        }
      }
    }

    // Phase 2 always watches with gpt-6.3-astra, so a key is required whichever driver plans Phase 3.
    const apiKey = getLocalOpenAiKey(req.headers["x-openai-key"]);
    if (!apiKey) throw new HttpError(400, "No OpenAI API key available. Add one in the studio or set OPENAI_API_KEY in .env.");
    if (kickoffInFlight.has(projectId)) throw new HttpError(409, "Milo's studio kickoff is already running for this project.");
    if (researchInFlight.has(projectId)) throw new HttpError(409, "Milo is already researching for this project. Wait for it to finish, then kick off.");
    requireRunSlot();

    // A missing or unauthenticated CLI never blocks a kickoff: the run falls back to openai-api by itself.
    const wanted = project.driver || detectEnvironment().recommendedDriver;
    const driver = DRIVERS.includes(wanted) ? wanted : "openai-api";
    const phases = planKickoff(db, project, { maxReferences, maxFootage, skipResearch, skipFootage });

    kickoffInFlight.add(projectId);
    let run;
    try {
      run = startKickoffRun(db, project, { apiKey, driver, phases, maxReferences, maxFootage, query, autoQuery, tiktokHandle });
    } catch (err) {
      kickoffInFlight.delete(projectId);
      throw err;
    }
    run.done.finally(() => kickoffInFlight.delete(projectId));
    return sendJson(res, 202, { runId: run.runId, driver, phases });
  }

  // POST /api/runtime/projects/:id/milo/steer
  if (method === "POST" && rest === "/milo/steer") {
    const body = await readRuntimeBody(req);
    const instruction = optionalText(body.instruction, 2000);
    if (!instruction) throw new HttpError(400, "Tell Milo what you want (instruction is required).");
    const driver = optionalText(body.driver, 32) || project.driver || detectEnvironment().recommendedDriver;
    if (!DRIVERS.includes(driver)) throw new HttpError(400, "driver must be codex, claude, or openai-api.");

    const snapshot = db.getProjectSnapshot(projectId);
    let apiKey = "";
    let previousResponseId = null;
    if (driver === "openai-api") {
      apiKey = getLocalOpenAiKey(req.headers["x-openai-key"]);
      if (!apiKey) throw new HttpError(400, "No OpenAI API key available. Add one in the studio or set OPENAI_API_KEY in .env.");
      // Continue the newest Astra conversation for this project so Milo keeps what it saw and heard.
      previousResponseId = optionalText(body.previousResponseId, 128) || latestAstraResponseId(snapshot);
    } else if (!findBinary(driver)) {
      throw new HttpError(400, `${driver === "codex" ? "Codex CLI" : "Claude Code CLI"} is not installed on this machine. Pick another driver.`);
    }
    requireRunSlot();

    // CLI agents run in an empty scratch folder, never inside the repo or the user's footage folder.
    const agentDir = path.join(runtimeDataDir(db), "agent-work", projectId);
    const run = spawnAgentRun({
      db,
      projectId,
      agent: "milo",
      driver,
      prompt: buildMiloContextPrompt(snapshot, instruction),
      promptSummary: instruction,
      cwd: agentDir,
      apiKey,
      previousResponseId
    });
    return sendJson(res, 202, { runId: run.runId, driver, pid: run.pid });
  }

  // POST /api/runtime/projects/:id/ideas  (manual idea or shot request from the board)
  if (method === "POST" && rest === "/ideas") {
    const body = await readRuntimeBody(req);
    const patch = ideaPatchFromBody(db, projectId, body);
    if (!patch.title) throw new HttpError(400, "Idea title is required.");
    let strategyId = null;
    if (body.strategyId) {
      const strategy = db.listStrategies(projectId).find((s) => s.id === String(body.strategyId));
      if (!strategy) throw new HttpError(400, "strategyId does not belong to this project.");
      strategyId = strategy.id;
    }
    // Created with segments and no window of its own: the single-clip fields mirror the opening segment.
    const opening = patch.segments?.[0];
    if (opening && patch.trimStart === undefined && patch.trimEnd === undefined && (patch.sourceAssetId ?? opening.assetId) === opening.assetId) {
      patch.trimStart = opening.start;
      patch.trimEnd = opening.end;
    }
    const idea = db.addIdea(projectId, { ...patch, strategyId, kind: body.kind === "shot_request" ? "shot_request" : "idea" });
    return sendJson(res, 201, { idea });
  }

  // PATCH /api/runtime/projects/:id/ideas/:ideaId
  if (method === "PATCH" && (m = rest.match(/^\/ideas\/([a-zA-Z0-9_-]{4,64})$/))) {
    const idea = db.getIdea(projectId, m[1]);
    if (!idea) throw new HttpError(404, "Idea not found.");
    if (idea.status !== "waiting") throw new HttpError(409, `This idea is ${idea.status} and can no longer be edited.`);
    const body = await readRuntimeBody(req);
    const updated = db.updateIdea(projectId, idea.id, ideaPatchFromBody(db, projectId, body, idea));
    return sendJson(res, 200, { idea: updated });
  }

  // POST /api/runtime/projects/:id/ideas/:ideaId/approve
  if (method === "POST" && (m = rest.match(/^\/ideas\/([a-zA-Z0-9_-]{4,64})\/approve$/))) {
    const idea = db.getIdea(projectId, m[1]);
    if (!idea) throw new HttpError(404, "Idea not found.");
    const body = await readRuntimeBody(req);
    if (idea.kind === "shot_request") throw new HttpError(400, "Shot requests need new footage before Rover can cut them.");
    if (idea.status !== "waiting") throw new HttpError(409, `This idea is already ${idea.status}.`);
    // Rover's editor: this request, else the project's setting, else the best editor this machine has.
    const roverDriver = roverDriverFromBody(body.roverDriver) || project.roverDriver || detectEnvironment().recommendedRoverDriver;
    const agentReady = roverDriver !== "ffmpeg" && Boolean(findBinary(roverDriver));
    // A multi-clip idea is cut from its segments; any other idea from its single source clip.
    const segments = resolveIdeaSegments(db, projectId, idea);
    let asset = null;
    if (!segments.length) {
      asset = idea.sourceAssetId ? db.getAsset(projectId, idea.sourceAssetId) : null;
      if (!asset || asset.kind !== "footage") {
        // A concept with no clip picked yet: an editing agent gets the whole footage list and picks the moments
        // itself. The deterministic renderer cannot, so it still needs a source clip.
        const footageOnDisk = db.listAssets(projectId, "footage").some((clip) => fs.existsSync(clip.filePath));
        if (!agentReady || !footageOnDisk) throw new HttpError(400, "Pick a source footage clip for this idea before approving it.");
        asset = null;
      } else if (!fs.existsSync(asset.filePath)) {
        throw new HttpError(400, `${asset.filename} is no longer on disk. Rescan the folder.`);
      }
    }
    requireRunSlot();
    const run = startRoverRender(db, project, idea, asset, { keepAudio: body.keepAudio !== false, segments, roverDriver });
    return sendJson(res, 202, { runId: run.runId, roverDriver: agentReady ? roverDriver : "ffmpeg", requestedRoverDriver: roverDriver });
  }

  // POST /api/runtime/projects/:id/cuts/:cutId/review
  if (method === "POST" && (m = rest.match(/^\/cuts\/([a-zA-Z0-9_-]{4,64})\/review$/))) {
    const cut = db.getCut(projectId, m[1]);
    if (!cut) throw new HttpError(404, "Cut not found.");
    const body = await readRuntimeBody(req);
    const decision = body.decision;
    if (decision !== "approved" && decision !== "changes") throw new HttpError(400, "decision must be 'approved' or 'changes'.");
    const note = optionalText(body.note, 600) || "";
    const remember = body.remember === true && Boolean(note);
    const existingRules = remember ? db.listMemory(projectId) : [];
    const sameRule = existingRules.find((rule) => rule.text.trim().toLowerCase() === note.toLowerCase()) || null;
    if (remember && !sameRule && existingRules.length >= MAX_MEMORY_RULES_PER_PROJECT) {
      throw new HttpError(409, `Strategy Memory is full (${MAX_MEMORY_RULES_PER_PROJECT} rules). Delete a rule or submit without "remember".`);
    }

    const outcome = db.transaction(() => {
      // Same shape the studio UI already renders ({ text, at }), newest first.
      const changeNotes = [...cut.changeNotes];
      if (note) changeNotes.unshift({ text: note, decision, remembered: remember, at: new Date().toISOString() });
      const updated = db.updateCut(projectId, cut.id, {
        status: decision, changeNotes,
        ...(typeof body.caption === "string" ? { caption: body.caption.trim().slice(0, 600) } : {})
      });

      const memory = remember
        ? (sameRule || db.addMemory(projectId, { text: note, scope: "project", source: "review" }))
        : null;

      // Requested changes reopen the idea so it can be edited and sent back to Rover.
      let idea = cut.ideaId ? db.getIdea(projectId, cut.ideaId) : null;
      let reopened = false;
      if (decision === "changes" && idea && idea.status === "delivered") {
        const changes = body.revision ? ideaPatchFromBody(db, projectId, body.revision, idea) : {};
        if (body.revision && note) changes.brief = [note, idea.brief].filter(Boolean).join("\n").slice(0, 2000);
        idea = db.updateIdea(projectId, idea.id, { ...changes, status: "waiting" });
        reopened = true;
      }
      return { cut: updated, memory, idea, reopened };
    });

    // Requested changes with a note wake Milo to revise the idea — after the review is committed, so a Milo that
    // cannot start never loses it. By default that happens when this review is what reopened the idea; an explicit
    // reviseWithMilo: true also covers a later note on an idea that is still waiting. A manual `revision` patch or
    // reviseWithMilo: false keeps Milo out of it.
    const milo = {};
    const editable = outcome.idea?.status === "waiting";
    const wantsMilo = body.reviseWithMilo === true ? editable : (body.reviseWithMilo === undefined && outcome.reopened);
    if (decision === "changes" && note && !body.revision && wantsMilo) {
      Object.assign(milo, wakeMiloForRevision(db, req, project, { cut: outcome.cut, idea: outcome.idea, note, remembered: remember }));
    }
    return sendJson(res, 200, { cut: publicCut(outcome.cut), memory: outcome.memory, idea: outcome.idea, ...milo });
  }

  // POST /api/runtime/projects/:id/cuts/:cutId/post
  if (method === "POST" && (m = rest.match(/^\/cuts\/([a-zA-Z0-9_-]{4,64})\/post$/))) {
    const cut = db.getCut(projectId, m[1]);
    if (!cut) throw new HttpError(404, "Cut not found.");
    const body = await readRuntimeBody(req);
    const platform = (optionalText(body.platform, 32) || "").toLowerCase();
    if (!/^[a-z0-9_-]{2,32}$/.test(platform)) throw new HttpError(400, "platform is required (for example tiktok).");
    let postUrl;
    try {
      postUrl = new URL(String(body.url || "").trim());
      if (postUrl.protocol !== "https:" && postUrl.protocol !== "http:") throw new Error("bad protocol");
    } catch {
      throw new HttpError(400, "url must be the http(s) link of the published post.");
    }
    if (postUrl.href.length > 500) throw new HttpError(400, "url is too long.");
    let publishedAt = new Date().toISOString();
    if (body.publishedAt) {
      const parsedDate = new Date(String(body.publishedAt));
      if (Number.isNaN(parsedDate.getTime())) throw new HttpError(400, "publishedAt must be a valid date.");
      publishedAt = parsedDate.toISOString();
    }
    const outcome = db.transaction(() => {
      const post = db.addPost(projectId, {
        cutId: cut.id,
        platform,
        url: postUrl.href,
        publishedAt,
        views: optionalNumber(body.views, "views", { integer: true }),
        likes: optionalNumber(body.likes, "likes", { integer: true }),
        notes: optionalText(body.notes, 1000)
      });
      return { post };
    });
    // The cut keeps its review status (approved / changes); posts are tracked in their own table.
    return sendJson(res, 201, { post: outcome.post, cut: publicCut(cut), posts: db.listPosts(projectId).filter((p) => p.cutId === cut.id) });
  }

  // PATCH /api/runtime/projects/:id/posts/:postId  (update logged metrics)
  if (method === "PATCH" && (m = rest.match(/^\/posts\/([a-zA-Z0-9_-]{4,64})$/))) {
    const body = await readRuntimeBody(req);
    const post = db.updatePostMetrics(projectId, m[1], {
      views: optionalNumber(body.views, "views", { integer: true }),
      likes: optionalNumber(body.likes, "likes", { integer: true }),
      notes: optionalText(body.notes, 1000)
    });
    if (!post) throw new HttpError(404, "Post not found.");
    return sendJson(res, 200, { post });
  }

  throw new HttpError(404, "Not found");
}

async function handleRuntimeRequest(req, res, url) {
  // Hosted sandbox: every runtime route is refused before any body parsing, key lookup or database access.
  if (HOSTED_MODE) {
    return sendJson(res, 403, { error: "The local runtime is disabled in hosted sandbox mode. Run Growth Engine locally to use it." });
  }
  const denied = runtimeAccessError(req);
  if (denied) return sendJson(res, 403, { error: denied });

  try {
    return await routeRuntime(req, res, url);
  } catch (err) {
    if (err instanceof HttpError) {
      if (res.headersSent) return;
      return sendJson(res, err.status, { error: err.message });
    }
    throw err;
  }
}


async function handleRequest(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  // Healthcheck for Railway
  if (req.method === "GET" && pathname === "/healthz") {
    return sendJson(res, 200, {
      ok: true,
      hostedMode: HOSTED_MODE,
      sessions: sessions.size,
      ffmpegQueue: getQueueStatus()
    });
  }

  // Runtime mode config (hosted sandbox vs unlimited local folder mode)
  if (req.method === "GET" && pathname === "/api/config") {
    return sendJson(res, 200, {
      hostedMode: HOSTED_MODE,
      maxUploadMb: 25,
      maxDurationSec: 30,
      // Local mode only: which drivers/binaries exist and whether a local key EXISTS (never the key itself).
      env: HOSTED_MODE ? null : detectEnvironment()
    });
  }

  // Local runtime API (SQLite studio, Milo drivers, Rover renders). 403 for every route in hosted mode.
  if (pathname === "/api/runtime" || pathname.startsWith("/api/runtime/")) {
    return handleRuntimeRequest(req, res, url);
  }

  // LOCAL MODE ONLY: scan a local footage folder directly from disk (zero uploads, no duration cap)
  if (req.method === "POST" && pathname === "/api/local/scan-folder") {
    if (HOSTED_MODE) {
      return sendJson(res, 403, { error: "Local folder scanning is disabled in hosted sandbox mode." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const rawFolder = String(body.folderPath || "").trim().replace(/^~(?=\/|$)/, os.homedir());
    if (!rawFolder) return sendJson(res, 400, { error: "Enter a local folder path." });
    const folderPath = path.resolve(rawFolder);
    let stat;
    try {
      stat = fs.statSync(folderPath);
      if (!stat.isDirectory()) throw new Error("Not a directory");
    } catch {
      return sendJson(res, 400, { error: `Folder not found: ${folderPath}` });
    }

    const entries = fs.readdirSync(folderPath, { withFileTypes: true })
      .filter((e) => e.isFile() && VIDEO_EXTS.has(path.extname(e.name).toLowerCase()))
      .slice(0, 40);

    const clips = [];
    for (const entry of entries) {
      const fullPath = path.join(folderPath, entry.name);
      try {
        const meta = await probeVideo(fullPath, { maxDurationSec: null });
        clips.push({
          name: entry.name,
          fullPath,
          duration: Number(meta.duration.toFixed(1)),
          width: meta.width,
          height: meta.height,
          hasAudio: meta.hasAudio,
          sizeMb: Number((meta.size / (1024 * 1024)).toFixed(1))
        });
      } catch {
        // Skip unreadable video files
      }
    }
    return sendJson(res, 200, { folderPath, clips });
  }

  // LOCAL MODE ONLY: select a local clip + analysis window directly from disk (supports multi-hour source videos)
  if (req.method === "POST" && pathname === "/api/local/select-clip") {
    if (HOSTED_MODE) {
      return sendJson(res, 403, { error: "Local clip selection is disabled in hosted sandbox mode." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const fullPath = path.resolve(String(body.filePath || ""));
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      return sendJson(res, 400, { error: "Selected video file was not found on disk." });
    }

    const sessionId = "s_" + crypto.randomBytes(10).toString("hex");
    const clipId = "c_" + crypto.randomBytes(6).toString("hex");
    const sessDir = path.join(WORKSPACE_ROOT, sessionId);
    fs.mkdirSync(sessDir, { recursive: true });

    try {
      const fullMeta = await probeVideo(fullPath, { maxDurationSec: null });
      const startSec = Math.max(0, Math.min(Number(body.startSec || 0), Math.max(0, fullMeta.duration - 2)));
      const windowLen = Math.min(90, Math.max(3, Number(body.windowSec || 30)), Math.max(2, fullMeta.duration - startSec));

      const webPath = path.join(sessDir, `${clipId}-source.mp4`);
      await prepareForAstra(fullPath, webPath, fullMeta.hasAudio, { startSec, maxLengthSec: windowLen });
      const sliceMeta = await probeVideo(webPath, { maxDurationSec: null });

      sessions.set(sessionId, {
        id: sessionId,
        dir: sessDir,
        createdAt: Date.now(),
        clipId,
        rawPath: webPath,
        webPath,
        meta: sliceMeta,
        sourcePath: fullPath,
        sourceDuration: fullMeta.duration,
        windowOffsetSec: startSec,
        product: null,
        astra: null,
        cuts: new Map()
      });

      return sendJson(res, 200, {
        sessionId,
        clipId,
        meta: sliceMeta,
        sourceDuration: fullMeta.duration,
        windowOffsetSec: startSec,
        previewUrl: `/api/live/media/${sessionId}/${clipId}-source.mp4`
      });
    } catch (err) {
      fs.rmSync(sessDir, { recursive: true, force: true });
      return sendJson(res, 400, { error: err.message || "Could not prepare local clip." });
    }
  }

  // POST /api/live/upload
  if (req.method === "POST" && pathname === "/api/live/upload") {
    if (!checkRateLimit(req)) {
      return sendJson(res, 429, { error: "Rate limit reached for this IP. Try again in a bit or run Growth Engine locally." });
    }
    cleanupSessions();
    const sessionId = "s_" + crypto.randomBytes(10).toString("hex");
    const clipId = "c_" + crypto.randomBytes(6).toString("hex");
    const sessDir = path.join(WORKSPACE_ROOT, sessionId);
    fs.mkdirSync(sessDir, { recursive: true });
    const rawPath = path.join(sessDir, `${clipId}.bin`);

    try {
      const bytes = await writeBinaryStream(req, rawPath, MAX_UPLOAD_BYTES);
      if (bytes < 1024) throw new Error("Uploaded file is empty or too small.");
      const meta = await probeVideo(rawPath);
      const webPath = path.join(sessDir, `${clipId}-source.mp4`);
      await prepareForAstra(rawPath, webPath, meta.hasAudio);

      sessions.set(sessionId, {
        id: sessionId,
        dir: sessDir,
        createdAt: Date.now(),
        clipId,
        rawPath,
        webPath,
        meta,
        product: null,
        astra: null,
        cuts: new Map()
      });

      return sendJson(res, 200, {
        sessionId,
        clipId,
        meta,
        previewUrl: `/api/live/media/${sessionId}/${clipId}-source.mp4`
      });
    } catch (err) {
      fs.rmSync(sessDir, { recursive: true, force: true });
      return sendJson(res, 400, { error: err.message || "Invalid video upload." });
    }
  }

  // POST /api/live/analyze
  if (req.method === "POST" && pathname === "/api/live/analyze") {
    if (!checkRateLimit(req)) {
      return sendJson(res, 429, { error: "Rate limit reached for this IP." });
    }
    const apiKey = String(req.headers["x-openai-key"] || "").trim();
    if (!apiKey || !apiKey.startsWith("sk-")) {
      return sendJson(res, 400, { error: "Missing or invalid X-OpenAI-Key header." });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    const sess = sessions.get(body.sessionId);
    if (!sess) return sendJson(res, 404, { error: "Upload session expired or not found. Please re-upload your clip." });

    const product = {
      name: String(body.product?.name || "My Product").slice(0, 80),
      pitch: String(body.product?.pitch || "").slice(0, 220),
      audience: String(body.product?.audience || "Short-form TikTok viewers").slice(0, 120)
    };
    sess.product = product;
    // Optional durable rules held by the browser (hosted mode stores nothing server-side beyond this session).
    if (Array.isArray(body.memoryRules)) sess.memoryRules = normalizeMemoryRules(body.memoryRules);

    const jobId = "j_" + crypto.randomBytes(8).toString("hex");
    const job = {
      id: jobId,
      type: "analyze",
      status: "running",
      stageLabel: "Starting GPT-6.3 Astra native video+audio analysis...",
      trace: [],
      result: null,
      error: null,
      createdAt: Date.now()
    };
    jobs.set(jobId, job);

    // Run asynchronously (never hold the HTTP request open for 30s+)
    (async () => {
      try {
        const astra = await runAstraAnalysis({
          apiKey,
          filePath: sess.webPath,
          filename: `${sess.clipId}.mp4`,
          product,
          meta: sess.meta,
          memoryRules: sess.memoryRules || [],
          onStage: (label) => { job.stageLabel = label; }
        });
        sess.astra = astra;

        const parsed = astra.parsed || {};
        const rec = parsed.recommended_edit || {};
        const sr = parsed.shot_request || null;

        const strategies = parsed.strategy
          ? [{ id: "strat-live-1", title: parsed.strategy.title || "Primary TikTok Hook", hypothesis: parsed.strategy.hypothesis || "", status: "active" }]
          : [];

        const ideas = [
          {
            id: "idea-live-1",
            kind: "idea",
            title: rec.title || `Tighten ${product.name} clip for TikTok`,
            strategyId: "strat-live-1",
            sourceClip: `${sess.clipId}.mp4`,
            status: "waiting",
            brief: rec.reason || parsed.hook_verdict || "Cut directly into the visual hook identified by Milo.",
            hookOverlay: rec.hookOverlay || product.name,
            trimStart: Number.isFinite(Number(rec.trimStart)) ? Number(rec.trimStart) : 0,
            trimEnd: Number.isFinite(Number(rec.trimEnd)) ? Number(rec.trimEnd) : Math.min(sess.meta.duration, 12),
            tiktokCaption: rec.tiktokCaption || `${product.name} #tiktok`,
            soundNote: rec.soundNote || "Pair with a crisp sound cue on the main reveal."
          }
        ];

        if (sr && sr.title) {
          ideas.push({
            id: "shot-live-1",
            kind: "shot_request",
            title: sr.title,
            strategyId: "strat-live-1",
            status: "waiting",
            brief: sr.why || "Capture this missing angle to strengthen your next TikTok hook.",
            shotSpec: sr.shotSpec || ""
          });
        }

        sess.ideas = ideas;
        sess.strategies = strategies;

        job.result = {
          strategies,
          teardown: {
            id: "td-live-1",
            title: `${product.name} · Uploaded Clip (${sess.meta.duration.toFixed(1)}s)`,
            videoUrl: `/api/live/media/${sess.id}/${sess.clipId}-source.mp4`,
            coverUrl: null,
            durationSec: Number(sess.meta.duration.toFixed(2)),
            hasAudio: sess.meta.hasAudio,
            astra,
            mutedProof: null
          },
          ideas
        };
        job.status = "done";
        job.stageLabel = "Analysis complete";
      } catch (err) {
        job.status = "error";
        job.error = err.message || "Analysis failed.";
      }
    })();

    return sendJson(res, 202, { jobId });
  }

  // POST /api/live/steer — ask Milo a follow-up or revise an idea/hook/trim (hosted sandbox AND local live session).
  // Stateless on the server side beyond the in-memory upload session; the key comes from the request header only.
  if (req.method === "POST" && pathname === "/api/live/steer") {
    if (!checkRateLimit(req, "steer", STEER_RATE_LIMIT_MAX_REQ)) {
      return sendJson(res, 429, { error: "Rate limit reached for this IP. Try again in a bit." });
    }
    const apiKey = String(req.headers["x-openai-key"] || "").trim();
    if (!apiKey || !apiKey.startsWith("sk-")) {
      return sendJson(res, 400, { error: "Missing or invalid X-OpenAI-Key header." });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    const sess = sessions.get(body.sessionId);
    if (!sess) return sendJson(res, 404, { error: "Session expired or not found. Please re-upload your clip." });
    const instruction = String(body.instruction || "").trim().slice(0, 2000);
    if (!instruction) return sendJson(res, 400, { error: "Tell Milo what you want (instruction is required)." });
    if (sess.steering) return sendJson(res, 409, { error: "Milo is still answering your last message." });

    // Hosted mode keeps no durable state: memory rules live in the session and/or are re-sent by the browser.
    const memoryRules = normalizeMemoryRules([
      ...(sess.memoryRules || []),
      ...(Array.isArray(body.memoryRules) ? body.memoryRules : [])
    ]);
    const parsed = sess.astra?.parsed || {};
    const projectContext = {
      product: sess.product || { name: "My Product" },
      clip: sess.meta ? `${sess.meta.duration.toFixed(1)}s, ${sess.meta.width}x${sess.meta.height}, ${sess.meta.hasAudio ? "has audio" : "silent"}` : null,
      teardownSummary: parsed.summary || "",
      hookVerdict: parsed.hook_verdict || "",
      strategies: sess.strategies || [],
      ideas: sess.ideas || [],
      memoryRules
    };

    sess.steering = true;
    try {
      const out = await steerAstraSession({
        apiKey,
        previousResponseId: sess.steerResponseId || sess.astra?.responseId || null,
        instruction,
        projectContext
      });
      applyLiveActions(sess, out.actions);
      sess.memoryRules = normalizeMemoryRules([...memoryRules, ...out.actions.new_memory]);
      if (out.responseId) sess.steerResponseId = out.responseId;
      return sendJson(res, 200, {
        reply: out.reply,
        actions: out.actions,
        ideas: sess.ideas,
        strategies: sess.strategies,
        memoryRules: sess.memoryRules,
        contextRetained: out.contextRetained,
        usage: out.usage,
        elapsedMs: out.elapsedMs
      });
    } catch (err) {
      return sendJson(res, 502, { error: redactSecrets(err.message || "Milo could not answer.") });
    } finally {
      sess.steering = false;
    }
  }

  // POST /api/live/render
  if (req.method === "POST" && pathname === "/api/live/render") {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    const sess = sessions.get(body.sessionId);
    if (!sess) return sendJson(res, 404, { error: "Session expired or not found." });

    const jobId = "j_" + crypto.randomBytes(8).toString("hex");
    const cutId = "cut_" + crypto.randomBytes(4).toString("hex");
    const job = {
      id: jobId,
      type: "render",
      status: "running",
      stageLabel: "Rover queued FFmpeg 9:16 render...",
      trace: [
        `Validated source clip (${sess.meta.width}x${sess.meta.height}, ${sess.meta.duration.toFixed(1)}s, audio=${sess.meta.hasAudio})`,
        "Waiting for FFmpeg worker slot..."
      ],
      result: null,
      error: null,
      createdAt: Date.now()
    };
    jobs.set(jobId, job);

    (async () => {
      try {
        const outMp4Name = `${cutId}.mp4`;
        const outCoverName = `${cutId}-cover.png`;
        const outMp4 = path.join(sess.dir, outMp4Name);
        const outCover = path.join(sess.dir, outCoverName);

        job.trace.push("Running hardened FFmpeg 9:16 (720x1280) crop, trim & cover extraction...");
        const rendered = await renderTikTokCut({
          inputPath: sess.rawPath,
          outputMp4: outMp4,
          outputCover: outCover,
          trimStart: body.trimStart ?? 0,
          trimEnd: body.trimEnd ?? sess.meta.duration,
          duration: sess.meta.duration,
          hookOverlay: body.hookOverlay || "",
          keepAudio: body.keepAudio !== false,
          hasAudio: sess.meta.hasAudio
        });

        const matchingIdea = (sess.ideas || []).find((i) => i.id === body.ideaId) || {};
        const astraRec = sess.astra?.parsed?.recommended_edit || {};

        const cut = {
          id: cutId,
          title: String(body.title || matchingIdea.title || `${sess.product?.name || "Custom"} 9:16 cut`).slice(0, 90),
          status: "review",
          videoUrl: `/api/live/media/${sess.id}/${outMp4Name}`,
          coverUrl: `/api/live/media/${sess.id}/${outCoverName}`,
          exportUrl: `/api/live/export/${sess.id}/${cutId}`,
          durationSec: rendered.durationSec,
          audioPolicy: sess.meta.hasAudio ? "Preserved original clip audio." : "Silent export — add a trending TikTok sound in-app.",
          soundNote: matchingIdea.soundNote || astraRec.soundNote || "Pair with a crisp beat drop on the opening reveal.",
          caption: matchingIdea.tiktokCaption || astraRec.tiktokCaption || `${sess.product?.name || "Check this out"} #tiktok`,
          notes: `Trimmed ${rendered.start.toFixed(1)}s -> ${rendered.end.toFixed(1)}s (9:16 720x1280).`,
          astraSummary: sess.astra?.parsed?.summary || "",
          changeNotes: []
        };

        sess.cuts.set(cutId, { cut, mp4Path: outMp4, coverPath: outCover });
        job.trace.push(`Rendered ${outMp4Name} (${rendered.durationSec}s 9:16 H.264) + ${outCoverName}`);
        job.trace.push("Packaged ready-to-post TikTok Export Pack (.zip)");
        job.result = { cut };
        job.status = "done";
      } catch (err) {
        job.status = "error";
        job.error = err.message || "Render failed.";
      }
    })();

    return sendJson(res, 202, { jobId });
  }

  // GET /api/live/jobs/:jobId
  const jobMatch = pathname.match(/^\/api\/live\/jobs\/([a-zA-Z0-9_-]+)$/);
  if (req.method === "GET" && jobMatch) {
    const job = jobs.get(jobMatch[1]);
    if (!job) return sendJson(res, 404, { error: "Job not found or expired." });
    return sendJson(res, 200, {
      id: job.id,
      type: job.type,
      status: job.status,
      stageLabel: job.stageLabel,
      trace: job.trace,
      result: job.result,
      error: job.error
    });
  }

  // GET /api/live/media/:sessionId/:filename
  const mediaMatch = pathname.match(/^\/api\/live\/media\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9._-]+)$/);
  if (req.method === "GET" && mediaMatch) {
    const [, sid, fname] = mediaMatch;
    if (!SAFE_ID.test(sid) || !SAFE_FILE.test(fname) || fname.includes("..")) {
      return sendJson(res, 400, { error: "Invalid media path." });
    }
    const sess = sessions.get(sid);
    if (!sess) return sendJson(res, 404, { error: "Session expired." });
    const full = path.join(sess.dir, path.basename(fname));
    if (!serveFileWithRange(req, res, full, "private, no-store")) {
      return sendJson(res, 404, { error: "Media file not found." });
    }
    return;
  }

  // GET /api/live/export/:sessionId/:cutId
  const expMatch = pathname.match(/^\/api\/live\/export\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)$/);
  if (req.method === "GET" && expMatch) {
    const [, sid, cutId] = expMatch;
    const sess = sessions.get(sid);
    const entry = sess?.cuts?.get(cutId);
    if (!entry) return sendJson(res, 404, { error: "Export pack not found or expired." });

    const { cut, mp4Path, coverPath } = entry;
    const copyTxt = [
      `TITLE: ${cut.title}`,
      `DURATION: ${cut.durationSec}s (9:16 vertical)`,
      `AUDIO POLICY: ${cut.audioPolicy}`,
      ``,
      `TIKTOK CAPTION:`,
      cut.caption,
      ``,
      `MILO SOUND & TIMING NOTE (GPT-6.3 Astra):`,
      cut.soundNote,
      ``,
      `EDIT NOTES:`,
      cut.notes
    ].join("\n");

    const zipBuf = buildZip([
      { name: `${cut.id}/video.mp4`, data: fs.readFileSync(mp4Path) },
      { name: `${cut.id}/cover.png`, data: fs.readFileSync(coverPath) },
      { name: `${cut.id}/post_copy.txt`, data: copyTxt },
      { name: `${cut.id}/astra_notes.json`, data: JSON.stringify(cut, null, 2) }
    ]);

    setSecurityHeaders(res);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${cut.id}-tiktok-pack.zip"`);
    res.setHeader("Content-Length", String(zipBuf.length));
    res.end(zipBuf);
    return;
  }

  // Static file serving from public/ (HOSTED_MODE=1 serves landing page only; local mode serves full studio at /app)
  if (req.method === "GET" || req.method === "HEAD") {
    if (HOSTED_MODE && (pathname === "/app" || pathname === "/app/" || pathname === "/app.html")) {
      res.writeHead(302, { Location: "/" });
      res.end();
      return;
    }
    let rel;
    if (pathname === "/") rel = "index.html";
    else if (pathname === "/app" || pathname === "/app/") rel = "app.html";
    else rel = pathname.replace(/^\/+/, "");
    const resolved = path.resolve(PUBLIC_DIR, rel);
    if (resolved.startsWith(PUBLIC_DIR + path.sep) || resolved === PUBLIC_DIR) {
      const cache = rel.startsWith("demo/media/") ? "public, max-age=86400" : "public, max-age=60";
      if (serveFileWithRange(req, res, resolved, cache)) return;
    }
  }

  sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    // Never log request headers (could contain X-OpenAI-Key)
    console.error("Unhandled error on", req.method, req.url, err?.message);
    if (!res.headersSent) sendJson(res, 500, { error: "Internal server error" });
  });
});

function openBrowserUrl(url) {
  try {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
    const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.unref();
  } catch {}
}

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : PORT;
  const baseUrl = `http://${HOST === "0.0.0.0" ? "127.0.0.1" : HOST}:${actualPort}`;
  console.log(`Growth Engine listening on ${baseUrl}`);

  const shouldOpen = !HOSTED_MODE
    && PORT !== 0
    && !process.argv.includes("--no-open")
    && process.env.GROWTH_ENGINE_NO_OPEN !== "1"
    && (process.argv.includes("--open") || Boolean(process.stdout.isTTY));

  if (!HOSTED_MODE && PORT !== 0) {
    const env = detectEnvironment();
    const mark = (ok) => (ok ? "✓" : "·");
    console.log("");
    console.log("  Growth Engine · Local CLI Runtime");
    console.log(`  ├── Studio DB:  ${process.env.GROWTH_ENGINE_DB || path.join(process.cwd(), ".growth-engine", "studio.db")}`);
    console.log(`  ├── Drivers:    codex ${mark(env.binaries.codex.available)}  claude ${mark(env.binaries.claude.available)}  OPENAI_API_KEY ${mark(env.openaiApiKeyAvailable)}`);
    console.log(`  ├── Tools:      ffmpeg ${mark(env.ffmpegReady)}  yt-dlp/uvx ${mark(env.ytdlp)}`);
    console.log(`  └── Dashboard:  ${baseUrl}/app${shouldOpen ? "  (opening browser...)" : ""}`);
    console.log("  Press Ctrl+C to stop the runtime and any active agents.\n");
  }

  if (shouldOpen) {
    openBrowserUrl(`${baseUrl}/app`);
  }
});

// Stop any CLI agents we spawned and close SQLite cleanly so nothing is orphaned on Ctrl-C / SIGTERM.
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (dbHandle) {
    try { cancelAllRuns(dbHandle); } catch {}   // SIGTERM + rows marked cancelled
  }
  server.close();
  // Agents run in their own process groups, so they would outlive us: give them a moment, then SIGKILL stragglers.
  setTimeout(() => {
    try { forceKillActiveRuns(); } catch {}
    try { dbHandle?.close(); } catch {}
    process.exit(0);
  }, 400);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
