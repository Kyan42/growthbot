<p align="center">
  <img src="assets/growthbot-title.gif" alt="GrowthBot — A short-form video team for your product" width="760" />
</p>

<p align="center">
  <a href="https://growthbot-production.up.railway.app/"><strong>Website</strong></a> ·
  <a href="https://www.npmjs.com/package/growthbot"><strong>npm (<code>npx growthbot</code>)</strong></a> ·
  <a href="https://github.com/Kyan42/growthbot"><strong>GitHub</strong></a>
</p>

<p align="center">
  <em>A local-first pixel-art short-form video team powered by <strong>GPT-6.3 Astra</strong>, your local <strong>Claude Code / Codex</strong> CLI, <strong>SQLite</strong>, and <strong>FFmpeg</strong>.</em>
</p>

---

## Quick Start

```bash
OPENAI_API_KEY=sk-... npx growthbot
```

Boots a local server on `http://127.0.0.1:8765`, creates `.growth-engine/studio.db` in your working directory, and opens GrowthBot Studio in your browser automatically.

<p align="center">
  <img src="assets/studio-preview.png" alt="GrowthBot 4-Room Pixel-Art Studio" width="840" />
</p>

---

## Meet Your Short-Form Team

| Room | Who | What They Do |
|---|---|---|
| **HQ** | **Milo** *(GPT-6.3 Astra + Codex/Claude)* | Autonomously researches TikTok & YouTube Shorts in your niche (**Blind → Calibrated** 2-pass study), scouts multi-hour raw footage locally with FFmpeg + `video_read`, saves durable rules to **SQLite Strategy Memory**, and pitches multi-clip concepts. |
| **Ideas Board** | **You** | Review grounded concepts & **amber Shot Requests** for footage you haven't filmed yet. Nothing renders until you click **Approve**. |
| **Production Studio** | **Rover** *(Claude Code / Codex CLI)* | Wakes up as a real local editing agent with Milo's brief, your raw footage, and your **Brand & Edit Assets** folder (SFX, music, logos) to edit 9:16 vertical cuts on your machine. |
| **Review Bay** | **You + Milo** | Screen every cut, edit captions, or **Request changes** so Milo learns permanent rules and revises the idea automatically. Download your MP4, cover, and caption pack — **zero auto-posting**. |

<p align="center">
  <img src="assets/rover-before-after.png" alt="Rover local editing — before and after" width="840" />
</p>

---

## Requirements

- **Node.js 22.13+** *(uses built-in `node:sqlite` — zero npm runtime dependencies)*
- **FFmpeg & FFprobe** on `PATH` (`brew install ffmpeg`)
- **OpenAI API key** (`OPENAI_API_KEY` env var, `.env`, or browser session) for native **`gpt-6.3-astra`** `video_read`
- **Recommended:**
  - **Claude Code CLI** (`claude`) or **Codex CLI** (`codex`) for agentic Rover editing & Milo strategy runs
  - **`yt-dlp`** or **`uv`** (`uvx yt-dlp`) for autonomous YouTube Shorts & TikTok reference study

---

## Run from Source & Tests

```bash
git clone https://github.com/Kyan42/growthbot.git
cd growthbot
npm start
```

```bash
npm test
```

---

## Privacy & Human-in-the-Loop Design

- **Your footage stays on your disk.** Only compact selected windows / highlight scout reels are uploaded to OpenAI's Responses API (`gpt-6.3-astra` `video_read`) for analysis and deleted from the OpenAI Files API immediately after each call.
- **Loopback-only runtime API:** `/api/runtime/*` accepts local loopback connections only.
- **No auto-posting:** You approve every render, review every cut, and publish to TikTok / Shorts yourself.

## License

MIT
