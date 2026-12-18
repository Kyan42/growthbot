# GrowthBot

**A short-form video team for your product, powered by GPT-6.3 Astra.**

GrowthBot is a local-first pixel-art short-form video studio that runs on your machine using **GPT-6.3 Astra** native audio + video understanding (`video_read`), your own **Claude Code** or **Codex** CLI agents, shared **SQLite** memory, `yt-dlp`, and **FFmpeg**.

- **Milo (HQ — Growth Manager & Strategist):**
  - Autonomously researches viral TikTok & YouTube Shorts in your niche using a strict **2-pass blind → calibrated** protocol (watches & listens to the stripped clip with zero title or view counts first, then compares against real performance to avoid hindsight bias).
  - Scouts **multi-hour raw recordings** locally with FFmpeg for audio peaks and timeline coverage, sends a compact 90-second Highlight Scout Reel to `gpt-6.3-astra` (`video_read`), and remaps timestamps back to your real source files.
  - Builds durable **Strategy Memory** in SQLite (`studio.db`) and pitches concept-first multi-clip video ideas + **amber Shot Requests** whenever key footage is missing.
- **Ideas Board:** Review Milo's pinned concepts and shot requests, tweak hooks or brand assets, or click **Approve** to wake Rover.
- **Rover (Production Studio — Local Editing Agent):**
  - Runs as a real local **Claude Code CLI** or **Codex CLI** editing agent (or fast deterministic FFmpeg) inside an isolated scratch workspace with Milo's brief, your raw footage, and your **Brand & Edit Assets** folder (SFX, music, logos/icons).
  - Cuts, overlays, mixes audio, renders a 9:16 vertical MP4 + cover frame, and drops it into **Review Bay**.
- **Review Bay:** Watch the cut, edit the caption, or click **Request changes** — Milo reads your feedback, remembers permanent rules when checked, revises the idea automatically, and sends it back to Rover. Approve to download your ready-to-post video & export pack. **Zero auto-posting.**

---

## Quick Start

```bash
OPENAI_API_KEY=sk-... npx growthbot
```

GrowthBot starts a local server on `http://127.0.0.1:8765`, initializes `.growth-engine/studio.db` in your current working directory, and opens the studio in your browser automatically.

### Requirements
- **Node.js 22.13+** (uses built-in `node:sqlite` — zero npm runtime dependencies)
- **FFmpeg & FFprobe** on `PATH` (e.g. `brew install ffmpeg`)
- **OpenAI API key** (`OPENAI_API_KEY` env var, `.env` file, or browser session) for native `gpt-6.3-astra` `video_read`
- **Optional (recommended):**
  - **Claude Code CLI** (`claude`) or **Codex CLI** (`codex`) for agentic Rover video editing and Milo strategy runs
  - **`yt-dlp`** or **`uv`** (`uvx yt-dlp`) for autonomous YouTube Shorts & TikTok reference study

---

## Run from Source

```bash
git clone https://github.com/Kyan42/growthbot.git
cd growthbot
npm start
```

### Run Tests
```bash
npm test
```

---

## Privacy & Architecture

- **Your footage stays on your disk.** Only compact selected windows / highlight scout reels are sent to OpenAI's Responses API (`gpt-6.3-astra` `video_read`) for analysis and immediately deleted from the OpenAI Files API after each call.
- **Local-only runtime guard:** `/api/runtime/*` endpoints only accept connections from loopback (`127.0.0.1` / `::1`) with a localhost `Host` header.
- **Human-in-the-loop by design:** Nothing renders without your approval, nothing auto-posts to TikTok or YouTube, and you can stop any Milo or Rover agent immediately.

## License

MIT
