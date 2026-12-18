// Shared SQLite store for local runtime mode (Node 22 built-in node:sqlite, zero npm deps).
// Hosted sandbox mode never imports this file — server.js loads it lazily when !HOSTED_MODE.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export function defaultDbPath() {
  return process.env.GROWTH_ENGINE_DB || path.join(process.cwd(), ".growth-engine", "studio.db");
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pitch TEXT,
  url TEXT,
  audience TEXT,
  goal TEXT,
  footage_dir TEXT,
  references_dir TEXT,
  driver TEXT,
  created_at TEXT,
  updated_at TEXT,
  brand_assets_dir TEXT,
  rover_driver TEXT
);
CREATE TABLE IF NOT EXISTS strategies (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  hypothesis TEXT,
  status TEXT DEFAULT 'active',
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS memory (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  strategy_id TEXT REFERENCES strategies(id) ON DELETE SET NULL,
  scope TEXT DEFAULT 'project',
  text TEXT NOT NULL,
  source TEXT DEFAULT 'user',
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  filename TEXT NOT NULL,
  file_path TEXT NOT NULL,
  duration_sec REAL,
  width INTEGER,
  height INTEGER,
  has_audio INTEGER,
  size_bytes INTEGER,
  teardown_json TEXT,
  created_at TEXT,
  source_url TEXT,
  source_meta_json TEXT,
  UNIQUE(project_id, file_path)
);
CREATE TABLE IF NOT EXISTS ideas (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  strategy_id TEXT REFERENCES strategies(id) ON DELETE SET NULL,
  kind TEXT DEFAULT 'idea',
  title TEXT NOT NULL,
  brief TEXT,
  hook_overlay TEXT,
  trim_start REAL,
  trim_end REAL,
  source_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  shot_spec TEXT,
  tiktok_caption TEXT,
  sound_note TEXT,
  status TEXT DEFAULT 'waiting',
  created_at TEXT,
  updated_at TEXT,
  audio_asset_id TEXT,
  overlay_asset_id TEXT,
  segments_json TEXT,
  parent_idea_id TEXT
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  driver TEXT NOT NULL,
  pid INTEGER,
  status TEXT NOT NULL,
  stage_label TEXT,
  prompt_summary TEXT,
  trace_json TEXT,
  result_json TEXT,
  error TEXT,
  started_at TEXT,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS cuts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  idea_id TEXT REFERENCES ideas(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  video_path TEXT NOT NULL,
  cover_path TEXT NOT NULL,
  duration_sec REAL,
  audio_policy TEXT,
  sound_note TEXT,
  caption TEXT,
  notes TEXT,
  status TEXT DEFAULT 'review',
  change_notes_json TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cut_id TEXT REFERENCES cuts(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  url TEXT NOT NULL,
  published_at TEXT,
  views INTEGER,
  likes INTEGER,
  notes TEXT,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_strategies_project ON strategies(project_id);
CREATE INDEX IF NOT EXISTS idx_memory_project ON memory(project_id);
CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id);
CREATE INDEX IF NOT EXISTS idx_ideas_project ON ideas(project_id);
CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id);
CREATE INDEX IF NOT EXISTS idx_cuts_project ON cuts(project_id);
CREATE INDEX IF NOT EXISTS idx_posts_project ON posts(project_id);
`;

// Columns added after the first release. CREATE TABLE IF NOT EXISTS never alters an existing table, so databases
// created by an older build get these through an additive ALTER TABLE (existing rows keep NULL).
const ADDED_COLUMNS = {
  assets: [
    ["source_url", "TEXT"],
    ["source_meta_json", "TEXT"]
  ],
  projects: [
    ["brand_assets_dir", "TEXT"],
    ["rover_driver", "TEXT"]
  ],
  ideas: [
    ["audio_asset_id", "TEXT"],
    ["overlay_asset_id", "TEXT"],
    ["segments_json", "TEXT"],
    ["parent_idea_id", "TEXT"]
  ]
};

// 'footage' and 'reference' are video clips; 'audio' (SFX / music) and 'visual' (icons / logos / overlays) come
// from the project's Brand & Edit Assets folder. Anything else is stored as footage, as it always was.
export const ASSET_KINDS = ["footage", "reference", "audio", "visual"];

// Runs after the additive migration: these indexes reference columns an older database only has once migrated.
const POST_MIGRATION_SCHEMA = `
CREATE INDEX IF NOT EXISTS idx_assets_source_url ON assets(project_id, source_url);
`;

function migrateAddedColumns(sql) {
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const existing = new Set(sql.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [column, type] of columns) {
      if (existing.has(column)) continue;
      try {
        sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      } catch (err) {
        // Another connection opening the same file can win the race; the column existing is the goal.
        if (!/duplicate column name/i.test(String(err?.message))) throw err;
      }
    }
  }
}

// ---------- value normalisers (node:sqlite rejects undefined and booleans) ----------

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function nowIso() {
  return new Date().toISOString();
}

function str(max) {
  return (v) => (v === undefined || v === null ? null : String(v).slice(0, max));
}

function num(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function int(v) {
  const n = num(v);
  return n === null ? null : Math.trunc(n);
}

function bool(v) {
  if (v === undefined || v === null) return null;
  return v ? 1 : 0;
}

// Which editor Rover uses for a project: an editing agent CLI ("claude" / "codex"), the deterministic "ffmpeg"
// renderer, or null to pick the best one this machine has. Anything else is stored as null.
const ROVER_DRIVERS = ["claude", "codex", "ffmpeg"]; // mirrors ROVER_DRIVERS in runtime.js
function roverDriver(v) {
  return ROVER_DRIVERS.includes(v) ? v : null;
}

function json(v) {
  return v === undefined || v === null ? null : JSON.stringify(v);
}

function parseJson(text, fallback) {
  if (text === null || text === undefined || text === "") return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function required(value, label, max) {
  const out = String(value ?? "").trim().slice(0, max);
  if (!out) throw new Error(`${label} is required.`);
  return out;
}

// An idea's multi-clip edit list (EDL): the ordered windows Rover stitches into one cut.
export const MAX_IDEA_SEGMENTS = 8;

// Shape only: [{ assetId, start, end, note? }] with a real window, at most 8 entries. Whether each assetId is this
// project's footage is checked where the project is known (addIdea / updateIdea); clamping a window to its clip's
// real duration is the caller's job (see normalizeIdeaSegments in runtime.js).
function cleanSegments(value) {
  const out = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (out.length >= MAX_IDEA_SEGMENTS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const assetId = typeof item.assetId === "string" ? item.assetId.trim().slice(0, 64) : "";
    const start = num(item.start);
    const end = num(item.end);
    if (!assetId || start === null || end === null || start < 0 || end <= start) continue;
    const note = typeof item.note === "string" ? item.note.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    out.push({
      assetId,
      start: Math.round(start * 100) / 100,
      end: Math.round(end * 100) / 100,
      ...(note ? { note } : {})
    });
  }
  return out;
}

// ---------- row mappers (snake_case rows -> camelCase API objects) ----------

const mapProject = (r) => r && {
  id: r.id,
  name: r.name,
  pitch: r.pitch,
  url: r.url,
  audience: r.audience,
  goal: r.goal,
  footageDir: r.footage_dir,
  referencesDir: r.references_dir,
  brandAssetsDir: r.brand_assets_dir ?? null,
  driver: r.driver,
  roverDriver: roverDriver(r.rover_driver),
  createdAt: r.created_at,
  updatedAt: r.updated_at
};

const mapStrategy = (r) => r && {
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  hypothesis: r.hypothesis,
  status: r.status,
  createdAt: r.created_at
};

const mapMemory = (r) => r && {
  id: r.id,
  projectId: r.project_id,
  strategyId: r.strategy_id,
  scope: r.scope,
  text: r.text,
  source: r.source,
  createdAt: r.created_at
};

const mapAsset = (r) => r && {
  id: r.id,
  projectId: r.project_id,
  kind: r.kind,
  filename: r.filename,
  filePath: r.file_path,
  durationSec: r.duration_sec,
  width: r.width,
  height: r.height,
  hasAudio: r.has_audio === null ? null : Boolean(r.has_audio),
  sizeBytes: r.size_bytes,
  teardown: parseJson(r.teardown_json, null),
  sourceUrl: r.source_url ?? null,
  sourceMeta: parseJson(r.source_meta_json, null),
  createdAt: r.created_at
};

const mapIdea = (r) => r && {
  id: r.id,
  projectId: r.project_id,
  strategyId: r.strategy_id,
  kind: r.kind,
  title: r.title,
  brief: r.brief,
  hookOverlay: r.hook_overlay,
  trimStart: r.trim_start,
  trimEnd: r.trim_end,
  sourceAssetId: r.source_asset_id,
  audioAssetId: r.audio_asset_id ?? null,
  overlayAssetId: r.overlay_asset_id ?? null,
  // Multi-clip EDL (empty for a single-clip idea) and the concept a shot request was written for.
  segments: cleanSegments(parseJson(r.segments_json, [])),
  parentIdeaId: r.parent_idea_id ?? null,
  shotSpec: r.shot_spec,
  tiktokCaption: r.tiktok_caption,
  soundNote: r.sound_note,
  status: r.status,
  createdAt: r.created_at,
  updatedAt: r.updated_at
};

const mapRun = (r) => r && {
  id: r.id,
  projectId: r.project_id,
  agent: r.agent,
  driver: r.driver,
  pid: r.pid,
  status: r.status,
  stageLabel: r.stage_label,
  promptSummary: r.prompt_summary,
  trace: parseJson(r.trace_json, []),
  result: parseJson(r.result_json, null),
  error: r.error,
  startedAt: r.started_at,
  finishedAt: r.finished_at
};

const mapCut = (r) => r && {
  id: r.id,
  projectId: r.project_id,
  ideaId: r.idea_id,
  title: r.title,
  videoPath: r.video_path,
  coverPath: r.cover_path,
  durationSec: r.duration_sec,
  audioPolicy: r.audio_policy,
  soundNote: r.sound_note,
  caption: r.caption,
  notes: r.notes,
  status: r.status,
  changeNotes: parseJson(r.change_notes_json, []),
  createdAt: r.created_at,
  updatedAt: r.updated_at
};

const mapPost = (r) => r && {
  id: r.id,
  projectId: r.project_id,
  cutId: r.cut_id,
  platform: r.platform,
  url: r.url,
  publishedAt: r.published_at,
  views: r.views,
  likes: r.likes,
  notes: r.notes,
  createdAt: r.created_at
};

// ---------- patch whitelists: API key -> [column, normaliser]. Caller keys never reach SQL. ----------

const PROJECT_PATCH = {
  name: ["name", str(120)],
  pitch: ["pitch", str(600)],
  url: ["url", str(500)],
  audience: ["audience", str(240)],
  goal: ["goal", str(400)],
  footageDir: ["footage_dir", str(1024)],
  referencesDir: ["references_dir", str(1024)],
  brandAssetsDir: ["brand_assets_dir", str(1024)],
  driver: ["driver", str(32)],
  roverDriver: ["rover_driver", roverDriver]
};

const IDEA_PATCH = {
  strategyId: ["strategy_id", str(64)],
  kind: ["kind", str(32)],
  title: ["title", str(160)],
  brief: ["brief", str(2000)],
  hookOverlay: ["hook_overlay", str(120)],
  trimStart: ["trim_start", num],
  trimEnd: ["trim_end", num],
  sourceAssetId: ["source_asset_id", str(64)],
  audioAssetId: ["audio_asset_id", str(64)],
  overlayAssetId: ["overlay_asset_id", str(64)],
  // Already validated by updateIdea; an empty list is stored as NULL.
  segments: ["segments_json", (v) => (Array.isArray(v) && v.length ? JSON.stringify(v) : null)],
  parentIdeaId: ["parent_idea_id", str(64)],
  shotSpec: ["shot_spec", str(2000)],
  tiktokCaption: ["tiktok_caption", str(600)],
  soundNote: ["sound_note", str(600)],
  status: ["status", str(32)]
};

const RUN_PATCH = {
  pid: ["pid", int],
  // Rover only: a run that started on an editing agent and fell back records the renderer that made the cut.
  driver: ["driver", str(32)],
  status: ["status", str(32)],
  stageLabel: ["stage_label", str(240)],
  promptSummary: ["prompt_summary", str(400)],
  trace: ["trace_json", json],
  result: ["result_json", json],
  error: ["error", str(1000)],
  finishedAt: ["finished_at", str(40)]
};

const CUT_PATCH = {
  title: ["title", str(160)],
  durationSec: ["duration_sec", num],
  audioPolicy: ["audio_policy", str(400)],
  soundNote: ["sound_note", str(600)],
  caption: ["caption", str(600)],
  notes: ["notes", str(1000)],
  status: ["status", str(32)],
  changeNotes: ["change_notes_json", json]
};

function buildPatch(patch, whitelist) {
  const sets = [];
  const values = [];
  for (const [key, [column, normalise]] of Object.entries(whitelist)) {
    if (!patch || patch[key] === undefined) continue;
    sets.push(`${column} = ?`);
    values.push(normalise(patch[key]));
  }
  return { sets, values };
}

export function openDatabase(dbPath = defaultDbPath()) {
  const inMemory = dbPath === ":memory:";
  const resolvedPath = inMemory ? dbPath : path.resolve(dbPath);
  if (!inMemory) fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

  const sql = new DatabaseSync(resolvedPath);
  sql.exec("PRAGMA journal_mode = WAL;");
  sql.exec("PRAGMA foreign_keys = ON;");
  sql.exec("PRAGMA busy_timeout = 5000;");
  sql.exec(SCHEMA);
  migrateAddedColumns(sql);
  sql.exec(POST_MIGRATION_SCHEMA);

  const all = (query, ...params) => sql.prepare(query).all(...params);
  const get = (query, ...params) => sql.prepare(query).get(...params);
  const run = (query, ...params) => sql.prepare(query).run(...params);

  let txDepth = 0;
  function transaction(fn) {
    if (txDepth > 0) return fn();
    sql.exec("BEGIN IMMEDIATE");
    txDepth++;
    try {
      const out = fn();
      sql.exec("COMMIT");
      return out;
    } catch (err) {
      sql.exec("ROLLBACK");
      throw err;
    } finally {
      txDepth--;
    }
  }

  // Optional cross-table references are only kept when the target row lives in the same project.
  const REF_TABLES = new Set(["strategies", "assets", "ideas", "cuts"]);
  function ownedRef(table, projectId, id) {
    if (!id || !REF_TABLES.has(table)) return null;
    const row = get(`SELECT id FROM ${table} WHERE id = ? AND project_id = ?`, String(id), projectId);
    return row ? row.id : null;
  }

  // Same as ownedRef for an asset that must also be of one kind: an idea's audio track has to be an 'audio'
  // asset and its overlay a 'visual' one, so a clip (or another project's file) can never be mixed into a cut.
  function ownedAssetOfKind(projectId, id, kind) {
    if (!id) return null;
    const row = get("SELECT id FROM assets WHERE id = ? AND project_id = ? AND kind = ?", String(id), projectId, kind);
    return row ? row.id : null;
  }

  // An idea's segments, keeping only the ones cut from this project's own footage (never a reference clip, a brand
  // asset or another project's file).
  function ownedSegments(projectId, value) {
    return cleanSegments(value).filter((seg) => ownedAssetOfKind(projectId, seg.assetId, "footage"));
  }

  function requireProject(projectId) {
    const row = get("SELECT id FROM projects WHERE id = ?", String(projectId ?? ""));
    if (!row) throw new Error("Project not found.");
    return row.id;
  }

  // ---------- projects ----------

  function listProjects() {
    return all("SELECT * FROM projects ORDER BY created_at, rowid").map(mapProject);
  }

  function getProject(id) {
    return mapProject(get("SELECT * FROM projects WHERE id = ?", String(id ?? ""))) || null;
  }

  function createProject(data = {}) {
    const id = data.id ? String(data.id).slice(0, 64) : newId("prj");
    const ts = nowIso();
    run(
      `INSERT INTO projects (id, name, pitch, url, audience, goal, footage_dir, references_dir, brand_assets_dir, driver, rover_driver, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      required(data.name, "Project name", 120),
      str(600)(data.pitch),
      str(500)(data.url),
      str(240)(data.audience),
      str(400)(data.goal),
      str(1024)(data.footageDir),
      str(1024)(data.referencesDir),
      str(1024)(data.brandAssetsDir),
      str(32)(data.driver),
      roverDriver(data.roverDriver),
      ts,
      ts
    );
    return getProject(id);
  }

  function updateProject(id, patch = {}) {
    const { sets, values } = buildPatch(patch, PROJECT_PATCH);
    if (patch.name !== undefined) required(patch.name, "Project name", 120);
    if (!sets.length) return getProject(id);
    sets.push("updated_at = ?");
    values.push(nowIso());
    run(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, ...values, String(id ?? ""));
    return getProject(id);
  }

  // ---------- strategies ----------

  function addStrategy(projectId, data = {}) {
    const pid = requireProject(projectId);
    const id = newId("str");
    run(
      "INSERT INTO strategies (id, project_id, title, hypothesis, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      id,
      pid,
      required(data.title, "Strategy title", 160),
      str(600)(data.hypothesis),
      str(32)(data.status) || "active",
      nowIso()
    );
    return mapStrategy(get("SELECT * FROM strategies WHERE id = ?", id));
  }

  function listStrategies(projectId) {
    return all("SELECT * FROM strategies WHERE project_id = ? ORDER BY created_at, rowid", String(projectId ?? "")).map(mapStrategy);
  }

  function updateStrategyStatus(projectId, strategyId, status) {
    run(
      "UPDATE strategies SET status = ? WHERE id = ? AND project_id = ?",
      required(status, "Strategy status", 32),
      String(strategyId ?? ""),
      String(projectId ?? "")
    );
    return mapStrategy(get("SELECT * FROM strategies WHERE id = ? AND project_id = ?", String(strategyId ?? ""), String(projectId ?? ""))) || null;
  }

  // ---------- strategy memory (durable creative rules) ----------

  function addMemory(projectId, data = {}) {
    const pid = requireProject(projectId);
    const id = newId("mem");
    const strategyId = ownedRef("strategies", pid, data.strategyId);
    run(
      "INSERT INTO memory (id, project_id, strategy_id, scope, text, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id,
      pid,
      strategyId,
      str(32)(data.scope) || (strategyId ? "strategy" : "project"),
      required(data.text, "Memory text", 600),
      str(32)(data.source) || "user",
      nowIso()
    );
    return mapMemory(get("SELECT * FROM memory WHERE id = ?", id));
  }

  function listMemory(projectId) {
    return all("SELECT * FROM memory WHERE project_id = ? ORDER BY created_at, rowid", String(projectId ?? "")).map(mapMemory);
  }

  function deleteMemory(projectId, memoryId) {
    const info = run("DELETE FROM memory WHERE id = ? AND project_id = ?", String(memoryId ?? ""), String(projectId ?? ""));
    return Number(info.changes) > 0;
  }

  // ---------- assets (footage / reference clips and brand audio / visual files registered from local folders) ----------

  function upsertAsset(projectId, data = {}) {
    const pid = requireProject(projectId);
    const filePath = required(data.filePath, "Asset file path", 2048);
    // Rescans must keep the asset id (ideas point at it) and its teardown: update probe fields only.
    // A folder rescan carries no source URL, so an imported reference keeps the one it was saved with.
    run(
      `INSERT INTO assets (id, project_id, kind, filename, file_path, duration_sec, width, height, has_audio, size_bytes, created_at,
         source_url, source_meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, file_path) DO UPDATE SET
         kind = excluded.kind,
         filename = excluded.filename,
         duration_sec = excluded.duration_sec,
         width = excluded.width,
         height = excluded.height,
         has_audio = excluded.has_audio,
         size_bytes = excluded.size_bytes,
         source_url = COALESCE(excluded.source_url, assets.source_url),
         source_meta_json = COALESCE(excluded.source_meta_json, assets.source_meta_json)`,
      newId("ast"),
      pid,
      ASSET_KINDS.includes(data.kind) ? data.kind : "footage",
      required(data.filename, "Asset filename", 255),
      filePath,
      num(data.durationSec),
      int(data.width),
      int(data.height),
      bool(data.hasAudio),
      int(data.sizeBytes),
      nowIso(),
      str(2048)(data.sourceUrl) || null,
      json(data.sourceMeta)
    );
    return mapAsset(get("SELECT * FROM assets WHERE project_id = ? AND file_path = ?", pid, filePath));
  }

  function getAsset(projectId, assetId) {
    return mapAsset(get("SELECT * FROM assets WHERE id = ? AND project_id = ?", String(assetId ?? ""), String(projectId ?? ""))) || null;
  }

  // URL de-duplication for imported references. Pass the NORMALIZED url (see normalizeReferenceUrl).
  // An analyzed row wins over an unanalyzed one, then the newest.
  function getAssetBySourceUrl(projectId, sourceUrl) {
    const url = String(sourceUrl ?? "").trim();
    if (!url) return null;
    return mapAsset(get(
      `SELECT * FROM assets WHERE project_id = ? AND source_url = ?
       ORDER BY (teardown_json IS NOT NULL) DESC, created_at DESC, rowid DESC LIMIT 1`,
      String(projectId ?? ""),
      url
    )) || null;
  }

  function listAssets(projectId, kind) {
    const rows = kind
      ? all("SELECT * FROM assets WHERE project_id = ? AND kind = ? ORDER BY kind, filename, rowid", String(projectId ?? ""), String(kind))
      : all("SELECT * FROM assets WHERE project_id = ? ORDER BY kind, filename, rowid", String(projectId ?? ""));
    return rows.map(mapAsset);
  }

  function saveAssetTeardown(projectId, assetId, teardown) {
    run(
      "UPDATE assets SET teardown_json = ? WHERE id = ? AND project_id = ?",
      json(teardown),
      String(assetId ?? ""),
      String(projectId ?? "")
    );
    return getAsset(projectId, assetId);
  }

  // ---------- ideas & shot requests ----------

  function addIdea(projectId, data = {}) {
    const pid = requireProject(projectId);
    const id = newId("idea");
    const ts = nowIso();
    const segments = ownedSegments(pid, data.segments);
    run(
      `INSERT INTO ideas (id, project_id, strategy_id, kind, title, brief, hook_overlay, trim_start, trim_end, source_asset_id,
         shot_spec, tiktok_caption, sound_note, status, created_at, updated_at, audio_asset_id, overlay_asset_id,
         segments_json, parent_idea_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      pid,
      ownedRef("strategies", pid, data.strategyId),
      data.kind === "shot_request" ? "shot_request" : "idea",
      required(data.title, "Idea title", 160),
      str(2000)(data.brief),
      str(120)(data.hookOverlay),
      num(data.trimStart),
      num(data.trimEnd),
      // A multi-clip idea with no source clip of its own points at its first segment's clip, so everything that
      // only knows sourceAssetId (thumbnails, older clients) still has a clip to show.
      ownedRef("assets", pid, data.sourceAssetId) ?? segments[0]?.assetId ?? null,
      str(2000)(data.shotSpec),
      str(600)(data.tiktokCaption),
      str(600)(data.soundNote),
      str(32)(data.status) || "waiting",
      ts,
      ts,
      ownedAssetOfKind(pid, data.audioAssetId, "audio"),
      ownedAssetOfKind(pid, data.overlayAssetId, "visual"),
      segments.length ? JSON.stringify(segments) : null,
      ownedRef("ideas", pid, data.parentIdeaId)
    );
    return getIdea(pid, id);
  }

  function getIdea(projectId, ideaId) {
    return mapIdea(get("SELECT * FROM ideas WHERE id = ? AND project_id = ?", String(ideaId ?? ""), String(projectId ?? ""))) || null;
  }

  function listIdeas(projectId) {
    return all("SELECT * FROM ideas WHERE project_id = ? ORDER BY created_at, rowid", String(projectId ?? "")).map(mapIdea);
  }

  function updateIdea(projectId, ideaId, patch = {}) {
    const pid = String(projectId ?? "");
    const clean = { ...patch };
    if (clean.title !== undefined) clean.title = required(clean.title, "Idea title", 160);
    if (clean.kind !== undefined) clean.kind = clean.kind === "shot_request" ? "shot_request" : "idea";
    if (clean.strategyId !== undefined) clean.strategyId = ownedRef("strategies", pid, clean.strategyId);
    if (clean.sourceAssetId !== undefined) clean.sourceAssetId = ownedRef("assets", pid, clean.sourceAssetId);
    if (clean.audioAssetId !== undefined) clean.audioAssetId = ownedAssetOfKind(pid, clean.audioAssetId, "audio");
    if (clean.overlayAssetId !== undefined) clean.overlayAssetId = ownedAssetOfKind(pid, clean.overlayAssetId, "visual");
    if (clean.segments !== undefined) {
      clean.segments = ownedSegments(pid, clean.segments);
      // Same compatibility rule as addIdea: an idea with segments always has a source clip.
      const sourceAssetId = clean.sourceAssetId !== undefined ? clean.sourceAssetId : getIdea(pid, ideaId)?.sourceAssetId;
      if (clean.segments.length && !sourceAssetId) clean.sourceAssetId = clean.segments[0].assetId;
    }
    if (clean.parentIdeaId !== undefined) {
      // An idea is never its own parent.
      const parentId = ownedRef("ideas", pid, clean.parentIdeaId);
      clean.parentIdeaId = parentId === String(ideaId ?? "") ? null : parentId;
    }
    const { sets, values } = buildPatch(clean, IDEA_PATCH);
    if (!sets.length) return getIdea(pid, ideaId);
    sets.push("updated_at = ?");
    values.push(nowIso());
    run(`UPDATE ideas SET ${sets.join(", ")} WHERE id = ? AND project_id = ?`, ...values, String(ideaId ?? ""), pid);
    return getIdea(pid, ideaId);
  }

  // ---------- runs (Milo / Rover agent executions) ----------

  function createRun(projectId, data = {}) {
    const pid = requireProject(projectId);
    const id = newId("run");
    run(
      `INSERT INTO runs (id, project_id, agent, driver, pid, status, stage_label, prompt_summary, trace_json, result_json, error, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL)`,
      id,
      pid,
      required(data.agent, "Run agent", 32),
      required(data.driver, "Run driver", 32),
      int(data.pid),
      str(32)(data.status) || "running",
      str(240)(data.stageLabel),
      str(400)(data.promptSummary),
      json(Array.isArray(data.trace) ? data.trace : []),
      nowIso()
    );
    return getRun(id);
  }

  function updateRun(runId, patch = {}) {
    const { sets, values } = buildPatch(patch, RUN_PATCH);
    if (!sets.length) return getRun(runId);
    run(`UPDATE runs SET ${sets.join(", ")} WHERE id = ?`, ...values, String(runId ?? ""));
    return getRun(runId);
  }

  function getRun(runId) {
    return mapRun(get("SELECT * FROM runs WHERE id = ?", String(runId ?? ""))) || null;
  }

  function listRuns(projectId, { limit = 25 } = {}) {
    const cap = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 25)));
    return all(
      "SELECT * FROM runs WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?",
      String(projectId ?? ""),
      cap
    ).map(mapRun);
  }

  // A run only exists while the server process that started it is alive. Call once at server boot so
  // pollers never wait forever on rows left "running" by a crash or restart.
  function markInterruptedRuns(message = "Interrupted: the Growth Engine server restarted while this run was in progress.") {
    const info = run(
      "UPDATE runs SET status = 'error', error = ?, finished_at = ? WHERE status = 'running'",
      String(message).slice(0, 1000),
      nowIso()
    );
    run("UPDATE ideas SET status = 'waiting', updated_at = ? WHERE status = 'producing'", nowIso());
    return Number(info.changes);
  }

  // ---------- cuts ----------

  function addCut(projectId, data = {}) {
    const pid = requireProject(projectId);
    const id = data.id ? String(data.id).slice(0, 64) : newId("cut");
    const ts = nowIso();
    run(
      `INSERT INTO cuts (id, project_id, idea_id, title, video_path, cover_path, duration_sec, audio_policy, sound_note, caption, notes,
         status, change_notes_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      pid,
      ownedRef("ideas", pid, data.ideaId),
      required(data.title, "Cut title", 160),
      required(data.videoPath, "Cut video path", 2048),
      required(data.coverPath, "Cut cover path", 2048),
      num(data.durationSec),
      str(400)(data.audioPolicy),
      str(600)(data.soundNote),
      str(600)(data.caption),
      str(1000)(data.notes),
      str(32)(data.status) || "review",
      json(Array.isArray(data.changeNotes) ? data.changeNotes : []),
      ts,
      ts
    );
    return getCut(pid, id);
  }

  function getCut(projectId, cutId) {
    return mapCut(get("SELECT * FROM cuts WHERE id = ? AND project_id = ?", String(cutId ?? ""), String(projectId ?? ""))) || null;
  }

  function listCuts(projectId) {
    return all("SELECT * FROM cuts WHERE project_id = ? ORDER BY created_at DESC, rowid DESC", String(projectId ?? "")).map(mapCut);
  }

  function updateCut(projectId, cutId, patch = {}) {
    const clean = { ...patch };
    if (clean.title !== undefined) clean.title = required(clean.title, "Cut title", 160);
    const { sets, values } = buildPatch(clean, CUT_PATCH);
    if (!sets.length) return getCut(projectId, cutId);
    sets.push("updated_at = ?");
    values.push(nowIso());
    run(`UPDATE cuts SET ${sets.join(", ")} WHERE id = ? AND project_id = ?`, ...values, String(cutId ?? ""), String(projectId ?? ""));
    return getCut(projectId, cutId);
  }

  // ---------- posts (manually logged published posts + metrics) ----------

  function addPost(projectId, data = {}) {
    const pid = requireProject(projectId);
    const id = newId("post");
    run(
      `INSERT INTO posts (id, project_id, cut_id, platform, url, published_at, views, likes, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      pid,
      ownedRef("cuts", pid, data.cutId),
      required(data.platform, "Post platform", 32),
      required(data.url, "Post URL", 500),
      str(40)(data.publishedAt),
      int(data.views),
      int(data.likes),
      str(1000)(data.notes),
      nowIso()
    );
    return mapPost(get("SELECT * FROM posts WHERE id = ?", id));
  }

  function listPosts(projectId) {
    return all("SELECT * FROM posts WHERE project_id = ? ORDER BY created_at DESC, rowid DESC", String(projectId ?? "")).map(mapPost);
  }

  function updatePostMetrics(projectId, postId, metrics = {}) {
    const sets = [];
    const values = [];
    if (metrics.views !== undefined) { sets.push("views = ?"); values.push(int(metrics.views)); }
    if (metrics.likes !== undefined) { sets.push("likes = ?"); values.push(int(metrics.likes)); }
    if (metrics.notes !== undefined) { sets.push("notes = ?"); values.push(str(1000)(metrics.notes)); }
    if (sets.length) {
      run(`UPDATE posts SET ${sets.join(", ")} WHERE id = ? AND project_id = ?`, ...values, String(postId ?? ""), String(projectId ?? ""));
    }
    return mapPost(get("SELECT * FROM posts WHERE id = ? AND project_id = ?", String(postId ?? ""), String(projectId ?? ""))) || null;
  }

  // ---------- snapshot ----------

  function getProjectSnapshot(projectId, { runLimit = 25 } = {}) {
    const project = getProject(projectId);
    if (!project) return null;
    return {
      project,
      strategies: listStrategies(project.id),
      memory: listMemory(project.id),
      assets: listAssets(project.id),
      ideas: listIdeas(project.id),
      runs: listRuns(project.id, { limit: runLimit }),
      cuts: listCuts(project.id),
      posts: listPosts(project.id)
    };
  }

  function journalMode() {
    return String(get("PRAGMA journal_mode")?.journal_mode || "").toLowerCase();
  }

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    sql.close();
  }

  return {
    path: resolvedPath,
    journalMode,
    transaction,
    close,
    listProjects, getProject, createProject, updateProject,
    addStrategy, listStrategies, updateStrategyStatus,
    addMemory, listMemory, deleteMemory,
    upsertAsset, getAsset, getAssetBySourceUrl, listAssets, saveAssetTeardown,
    addIdea, getIdea, listIdeas, updateIdea,
    createRun, updateRun, getRun, listRuns, markInterruptedRuns,
    addCut, getCut, listCuts, updateCut,
    addPost, listPosts, updatePostMetrics,
    getProjectSnapshot
  };
}
