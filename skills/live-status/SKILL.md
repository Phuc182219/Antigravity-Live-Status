---
name: live-status
description: Open or configure the Antigravity Live Status side-pane dashboard (/live-status, /live-status en|de|vi|auto, /live-status reset).
---

# Live Status Panel

Use this skill when the user invokes `/live-status` or asks to open, refresh, change language, or reset the card order of the **Live Status** dashboard.

## Instructions

1. Parse optional arguments from the user's request:
   - `en`, `de`, `vi`, or `auto` -> pass `language` to `open_live_status`.
   - `reset` -> pass `resetOrder: true` to `open_live_status`.
2. Call the `open_live_status` tool provided by the `live-status_live-status` MCP server with the parsed arguments (or `{}` if none were given).
3. Keep the reply concise: confirm the panel is open/updated, and remind the user they can also open **Live Status** anytime from the **Side Pane `+` menu** or the **left sidebar**.
