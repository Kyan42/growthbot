import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildZip } from "../lib/zip.js";

test("buildZip generates valid PK header and EOCD signature", () => {
  const buf = buildZip([
    { name: "hello.txt", data: "Growth Engine Astra" },
    { name: "meta.json", data: JSON.stringify({ ok: true }) }
  ]);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  // EOCD starts 22 bytes from end
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
});

test("demo-data.json has real Astra teardowns, audio vs muted proof, and valid media files", () => {
  const demoPath = path.join(process.cwd(), "public/demo/demo-data.json");
  const demo = JSON.parse(fs.readFileSync(demoPath, "utf8"));
  assert.ok(demo.teardowns.length >= 2);
  const chase = demo.teardowns[0];
  assert.equal(chase.astra.model, "gpt-6.3-astra");
  assert.equal(chase.astra.parsed.audio_detected, true);
  assert.equal(chase.mutedProof.parsed.audio_detected, false);
  assert.ok(chase.astra.trace.some((t) => t.type === "video_read_call"));

  for (const cut of demo.cuts) {
    assert.ok(fs.existsSync(path.join(process.cwd(), "public", cut.videoUrl)), `Missing ${cut.videoUrl}`);
    assert.ok(fs.existsSync(path.join(process.cwd(), "public", cut.coverUrl)), `Missing ${cut.coverUrl}`);
    assert.ok(fs.existsSync(path.join(process.cwd(), "public", cut.exportUrl)), `Missing ${cut.exportUrl}`);
  }
});
