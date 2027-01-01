import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { playChime, readJson, resolveDataDir, saveSettings } from './storage.mjs';
import { buildDashboardState } from './telemetry.mjs';
import { getFullPhoto } from './photos.mjs';
import { approvePhase } from './roadmap.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const APP_URI = 'ui://live-status/app.html';
const APP_MIME = 'text/html;profile=mcp-app';

const dataDir = resolveDataDir(process.argv);

function readAppHtml() {
  const customPath = process.env.LIVE_STATUS_APP_HTML;
  const htmlPath =
    customPath && fs.existsSync(customPath)
      ? customPath
      : path.join(PLUGIN_ROOT, 'dist', 'app.html');
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`Live Status UI bundle missing at ${htmlPath}. Run npm run build.`);
  }
  return fs.readFileSync(htmlPath, 'utf8');
}

function collectAllowedRoots(explicitWorkspace) {
  const roots = [];
  if (explicitWorkspace) roots.push(explicitWorkspace);
  const active = readJson(path.join(dataDir, 'active.json'), null);
  if (active?.workspacePath) roots.push(active.workspacePath);
  try {
    const convDir = path.join(dataDir, 'conversations');
    if (fs.existsSync(convDir)) {
      for (const f of fs.readdirSync(convDir).slice(-20)) {
        if (!f.endsWith('.json')) continue;
        const c = readJson(path.join(convDir, f), null);
        if (Array.isArray(c?.workspacePaths)) roots.push(...c.workspacePaths);
        if (c?.cwd) roots.push(c.cwd);
      }
    }
  } catch {
    // Ignore scan errors.
  }
  return roots;
}

const server = new Server(
  {
    name: 'live-status',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'Antigravity Live Status',
      description: 'Interactive side-pane Live Status dashboard for Antigravity',
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const html = readAppHtml();
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_live_status',
      title: 'Live Status',
      description:
        'Open or update the Live Status side-pane dashboard showing active agents, steps, ETA, 5h/7d token pace, project pictures, and roadmap.',
      inputSchema: {
        type: 'object',
        properties: {
          language: {
            type: 'string',
            enum: ['auto', 'en', 'de', 'vi'],
            description: 'Optional UI language override.',
          },
          resetOrder: {
            type: 'boolean',
            description: 'Reset card order back to defaults.',
          },
        },
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Live Status' },
            { type: 'global', title: 'Live Status' },
          ],
        },
      },
    },
    {
      name: 'app_get_state',
      title: 'Get Live Status State',
      description: 'App-only polling endpoint returning the current Live Status telemetry snapshot.',
      inputSchema: {
        type: 'object',
        properties: {
          conversationId: { type: 'string' },
          workspacePath: { type: 'string' },
          selectedPhotoPath: { type: 'string' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'app_save_settings',
      title: 'Save Live Status Settings',
      description: 'App-only endpoint persisting panel card order, language, chimes, and token budgets.',
      inputSchema: {
        type: 'object',
        properties: {
          order: { type: 'array', items: { type: 'string' } },
          resetOrder: { type: 'boolean' },
          chimes: { type: 'boolean' },
          language: { type: 'string', enum: ['auto', 'en', 'de', 'vi'] },
          tokenBudget5h: { type: 'number' },
          tokenBudget7d: { type: 'number' },
          showEmptyRoadmap: { type: 'boolean' },
          testChime: { type: 'string', enum: ['done', 'ask'] },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'app_get_photo',
      title: 'Get Full Project Photo',
      description: 'App-only endpoint returning a lightbox-ready preview of a workspace or artifact image.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          workspacePath: { type: 'string' },
        },
        required: ['path'],
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    {
      name: 'app_approve_roadmap',
      title: 'Approve Roadmap Phase',
      description: 'App-only endpoint approving a review phase in docs/roadmap.json.',
      inputSchema: {
        type: 'object',
        properties: {
          workspacePath: { type: 'string' },
          phaseIndex: { type: 'number' },
        },
        required: ['workspacePath', 'phaseIndex'],
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  try {
    if (name === 'open_live_status') {
      if (args.language || args.resetOrder) {
        saveSettings(dataDir, {
          language: args.language,
          resetOrder: Boolean(args.resetOrder),
        });
      }
      const state = buildDashboardState({ dataDir });
      return {
        content: [
          {
            type: 'text',
            text: `Live Status opened (${state.phase}, ${state.model}, 5h tokens: ${state.usage.fiveHour.totalTokens.toLocaleString()}).`,
          },
        ],
        structuredContent: state,
      };
    }

    if (name === 'app_get_state') {
      const state = buildDashboardState({
        dataDir,
        conversationId: typeof args.conversationId === 'string' ? args.conversationId : '',
        workspacePath: typeof args.workspacePath === 'string' ? args.workspacePath : '',
        selectedPhotoPath: typeof args.selectedPhotoPath === 'string' ? args.selectedPhotoPath : '',
      });
      return {
        content: [{ type: 'text', text: `state:${state.phase}` }],
        structuredContent: state,
      };
    }

    if (name === 'app_save_settings') {
      const settings = saveSettings(dataDir, args);
      if (args.testChime === 'done' || args.testChime === 'ask') {
        playChime(args.testChime, PLUGIN_ROOT, dataDir, true);
      }
      return {
        content: [{ type: 'text', text: 'Settings updated.' }],
        structuredContent: { settings },
      };
    }

    if (name === 'app_get_photo') {
      const allowedRoots = collectAllowedRoots(
        typeof args.workspacePath === 'string' ? args.workspacePath : '',
      );
      const photo = getFullPhoto(args.path, allowedRoots, dataDir);
      return {
        content: [{ type: 'text', text: `Loaded photo ${photo.name}` }],
        structuredContent: photo,
      };
    }

    if (name === 'app_approve_roadmap') {
      const result = approvePhase(args.workspacePath, args.phaseIndex);
      return {
        content: [
          {
            type: 'text',
            text: `Approved roadmap phase "${result.approvedName}".`,
          },
        ],
        structuredContent: result,
      };
    }

    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`live-status MCP server error: ${err?.stack || err}\n`);
  process.exit(1);
});
