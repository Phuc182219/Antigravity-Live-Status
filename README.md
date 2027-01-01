# Antigravity Live Status

A native **Live Status** side-pane & sidebar dashboard plugin for **Google Antigravity**, inspired by [Claude-Live-Status](https://github.com/kromminga15-prog/Claude-Live-Status).

Built on Antigravity's **MCP Apps (`aux_pane` + `global`)** and **Lifecycle Hooks** with **zero extra model token overhead** — all telemetry is derived locally from hook events, `transcript.jsonl`, and workspace files. Available in **English (`EN`)**, **German (`DE`)**, and **Vietnamese (`VI`)**.

![The panel with one agent and with a whole team at work](images/live-status.png)

*Example data. A community plugin, not made by Google.*

---

## Install

Clone directly into your Antigravity global plugins folder and install dependencies:

```sh
git clone https://github.com/Phuc182219/Antigravity-Live-Status.git ~/.gemini/config/plugins/live-status
npm --prefix ~/.gemini/config/plugins/live-status install
```

Antigravity automatically discovers plugins placed in `~/.gemini/config/plugins/`. *(If the desktop app's Side Pane `+` menu hasn't cached the new plugin yet, refresh the UI or restart Antigravity once.)*

### Requirements
- **Node.js 20+**
- **Google Antigravity** (Desktop App / IDE)
- macOS optional extras: detached audio chimes via `/usr/bin/afplay` and large-image thumbnailing via `/usr/bin/sips` (gracefully degrades on other OSes).

---

## How to Open

- **Side Pane**: Click **`+`** in Antigravity's right-hand Side Pane and choose **Live Status**.
- **Left Sidebar**: Open **Live Status** full-page from the left sidebar.
- **Slash command**: Type `/live-status` in chat:
  - `/live-status` — open the panel
  - `/live-status en` | `de` | `vi` | `auto` — switch UI language
  - `/live-status reset` — reset card order back to defaults

---

## User Guide: What the Panel Shows

### 1. Animated Studio Mascot & Control Bar
- **Mascot Desk Scene**: Reacts in real time to agent activity — idle starfield + steaming coffee mug, code lines (`write_file`/`edit_file`), `$ _` terminal (`run_command`), magnifying glass (`read_file`/`search_web`), thought bubbles (`Thinking`), `!`/`?` alert (`ask_question`), celebratory sparkles (`Done`), and up to 3 mini helper desks with flying packets when subagents run in parallel.
- **Status Row**: Live phase pill, ticking turn clock, and active human-readable model chip.
- **Controls**: `🔔` mute/unmute audio chimes, `♪` test chime, `AUTO`/`EN`/`DE`/`VI` language cycle, and `↺` reset card order.

### 2. Reorderable Cards (`↑` / `↓` on every card)
- **Agents & Crew**: Animated trade avatars for the Lead Agent and spawned subagents, live focus/tool detail, ticking elapsed clock, and ETA bar. Click any row to expand its task prompt, model, session tokens, and last 5 tool calls.
- **Steps & Activity**: Mirrors the agent's live `update_steps` checklist with per-step durations and a **Collapse/Show completed** toggle (automatically falls back to a recent tool-call stream on short turns).
- **Usage & Pace (5 Hours & 7 Days)**: Aggregates real token counts from local Antigravity transcripts (fresh input, cache reads, cache-hit %, hourly pace, roll-off countdown, and per-model breakdown). Click `⚙` to customize your personal 5h / 7d soft token targets. *(Official plan quota remains in Settings → Models & Usage.)*
- **Suggestions (Context Pills)**: Zero-token next-step suggestions inferred from pending steps, roadmap phases, and session state. Checking items attaches them as removable **context pills** on your prompt box (`updateModelContext`) so you can add extra instructions before pressing Enter — or click **Send now** to send immediately.
- **Project Pictures**: `‹` / `›` carousel of the 12 newest images in your workspace and conversation artifacts. Click any preview for a full-size zoomable lightbox with one-click **Open in Pane**.
- **Road Map (`docs/roadmap.json`)**: Automatically appears when a project includes `docs/roadmap.json`. Tracks phases (`done`, `review`, `running`, `open`) and remaining hour estimates, and surfaces an **Approve & Continue** banner whenever a phase is in `review`.

### Example `docs/roadmap.json`

```json
{
  "goal": "Ship v1 milestone",
  "phases": [
    { "name": "Phase 1: Foundation", "state": "done" },
    { "name": "Phase 2: Core Feature", "state": "review" },
    {
      "name": "Phase 3: Polish & Tests",
      "state": "running",
      "hours": [2, 4],
      "steps": [{ "name": "UI states", "done": true }, { "name": "E2E checks" }]
    },
    { "name": "Phase 4: Release", "state": "open", "hours": [1, 2] }
  ]
}
```

---

## Architecture & Token Efficiency

- **1 model-visible MCP tool** (`open_live_status`), while all 4 polling and interactive endpoints (`app_get_state`, `app_save_settings`, `app_get_photo`, `app_approve_roadmap`) use `_meta.ui.visibility: ["app"]` so they never enter model context.
- **Zero-injection hooks** (`hooks/track.mjs`): records lifecycle events in `<35ms` and always returns strict empty/allow protojson (`{}` / `{"decision":"allow"}`) without injecting prompt steps.

---

## Development

```sh
npm run build    # Synthesize chimes & bundle src/ui -> dist/app.html
npm run verify   # Run self-contained hook, telemetry, photo, roadmap & MCP checks
npm run preview  # Re-render images/live-status.png with headless Chrome
```

## Credits & License

Inspired by [Claude-Live-Status](https://github.com/kromminga15-prog/Claude-Live-Status) by kromminga15-prog.

Released under the [MIT License](LICENSE).
