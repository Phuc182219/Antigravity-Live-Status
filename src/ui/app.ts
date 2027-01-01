import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/app-with-deps';
import { z } from 'zod';
import {
  formatCountdown,
  formatRelativeTime,
  getDict,
  resolveLang,
  type Dict,
  type LangCode,
} from './i18n';
import { renderMascotStage } from './mascot';
import { renderTradeFigure } from './figures';

interface AgentInfo {
  id: string;
  name: string;
  role: string;
  model: string;
  state: string;
  mood: string;
  doing: string;
  task: string;
  startedAt: number;
  endedAt: number;
  elapsedMs: number;
  etaMs: number;
  progressPct: number;
  tokens: number;
  recentCalls: Array<{ tool: string; detail: string; state: string; durationMs?: number }>;
}

interface UsageBucket {
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  totalTokens: number;
  nonCachedTokens: number;
  cacheHitPct: number;
  turns: number;
  modelCalls: number;
  budgetTokens: number;
  percentUsed: number;
  rollsOffAt: number;
  hourlyPace: number;
  topModels: Array<{ name: string; tokens: number }>;
}

interface PhotoItem {
  path: string;
  name: string;
  relPath: string;
  source: string;
  mtimeMs: number;
  sizeBytes: number;
  width: number;
  height: number;
  fileUri: string;
}

interface RoadmapData {
  path: string;
  fileUri: string;
  goal: string;
  phases: Array<{
    index: number;
    name: string;
    state: 'done' | 'review' | 'running' | 'open';
    hours: [number, number] | null;
    steps: Array<{ name: string; done: boolean }>;
  }>;
  doneCount: number;
  totalCount: number;
  reviewPhaseIndex: number;
  remainingHours: [number, number] | null;
}

interface DashboardState {
  generatedAt: number;
  conversationId: string;
  workspacePath: string;
  workspaceName: string;
  phase: string;
  toolCategory: string;
  model: string;
  turnStartedAt: number;
  turnEndedAt: number;
  elapsedMs: number;
  etaMs: number;
  progressPct: number;
  activeSubagentCount: number;
  leadAgent: AgentInfo;
  subagents: AgentInfo[];
  steps: Array<{ title: string; status: string; durationMs: number }>;
  recentCalls: Array<{ id: string; tool: string; detail: string; state: string; durationMs: number }>;
  usage: { fiveHour: UsageBucket; sevenDay: UsageBucket };
  suggestions: Array<{
    id: string;
    text: string;
    from: string;
    role: string;
    kind?: string;
    param?: string;
  }>;
  photos: { items: PhotoItem[]; selectedPath: string; previewDataUrl: string };
  roadmap: RoadmapData | null;
  settings: {
    order: string[];
    chimes: boolean;
    language: 'auto' | 'en' | 'de' | 'vi';
    tokenBudget5h: number;
    tokenBudget7d: number;
    showEmptyRoadmap: boolean;
  };
}

const ROADMAP_TEMPLATE = `{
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
}`;

const ToggleAuxPaneSchema = z.object({ isError: z.boolean().optional() }).passthrough();

const app = new App({ name: 'Live Status', version: '1.0.0' }, {});

let state: DashboardState | null = null;
let stateFetchedAt = Date.now();
let hostLocale = '';
let canMessage = false;
let canUpdateContext = false;
let connected = false;
let pollInFlight = false;
let pollTimer: number | null = null;

// Preserved UI interaction state across polls
let expandedAgentId = '';
let showAllSteps = false;
let showBudgetEditor = false;
let selectedPhotoPath = '';
const pickedIdeas = new Set<string>();
let lightbox: {
  name: string;
  fileUri: string;
  dataUrl: string;
  width: number;
  height: number;
} | null = null;
let toastText = '';
let toastTimer: number | null = null;

function esc(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function localizeSuggestion(
  item: DashboardState['suggestions'][number],
  d: Dict,
): { text: string; from: string } {
  const kind = item.kind || item.id;
  const param = item.param || '';
  const fmt = (tpl: string, val: string) => tpl.replace('{0}', val);

  if (kind === 'roadmap_review') {
    const extracted = param || (item.text.match(/"([^"]+)"/)?.[1] ?? '');
    return {
      text: extracted ? fmt(d.ideaRoadmapReview, extracted) : item.text,
      from: d.srcRoadmap,
    };
  }
  if (kind === 'roadmap_next') {
    const extracted = param || item.text.replace(/^Start next roadmap phase:\s*/i, '');
    return { text: fmt(d.ideaRoadmapNext, extracted), from: d.srcRoadmap };
  }
  if (kind === 'next_step') {
    const extracted = param || item.text.replace(/^Continue with step:\s*/i, '');
    return { text: fmt(d.ideaNextStep, extracted), from: d.srcPlan };
  }
  if (kind === 'fix_error') {
    return { text: d.ideaFixError, from: d.srcDiagnostics };
  }
  if (kind === 'run_tests') {
    return { text: d.ideaRunTests, from: d.srcWorkspace };
  }
  if (kind === 'summarize_progress') {
    return { text: d.ideaSummarize, from: d.srcContext };
  }
  if (kind === 'review_edge_cases') {
    return { text: d.ideaReviewEdge, from: d.srcChecklist };
  }
  if (kind === 'latest_reply' || item.id.startsWith('reply_')) {
    return { text: param || item.text, from: d.srcLatestReply };
  }
  return { text: item.text, from: item.from };
}

function localizeAgentName(agent: AgentInfo, d: Dict): string {
  if (agent.id === 'lead') return d.leadAgentName;
  if (agent.name === 'Subagent') return d.subagentName;
  return agent.name;
}

function localizeAgentDoing(doing: string, d: Dict): string {
  if (doing === 'Ready for your next request') return d.readyDoing;
  if (doing === 'Working...') return d.workingDoing;
  return doing;
}

function phaseLabel(phase: string, d: Dict): string {
  switch (phase) {
    case 'thinking':
      return d.phaseThinking;
    case 'tool':
      return d.phaseTool;
    case 'waiting_user':
      return d.phaseWaiting;
    case 'done':
      return d.phaseDone;
    case 'error':
      return d.phaseError;
    default:
      return d.phaseReady;
  }
}

function showToast(msg: string) {
  toastText = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastText = '';
    renderToast();
  }, 2400);
  renderToast();
}

function renderToast() {
  const el = document.getElementById('toast-slot');
  if (!el) return;
  el.innerHTML = toastText ? `<div class="toast">${esc(toastText)}</div>` : '';
}

function applyThemeFromContext(ctx: ReturnType<App['getHostContext']>) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.locale) {
    hostLocale = ctx.locale;
  }
}

function isRunningPhase(phase: string): boolean {
  return phase === 'thinking' || phase === 'tool' || phase === 'waiting_user';
}

function renderCardHeader(id: string, title: string, badge: string, idx: number, total: number, d: Dict, extraHtml = ''): string {
  return `
    <div class="card-head">
      <div class="card-title-wrap">
        <span class="card-title">${esc(title)}</span>
        ${badge ? `<span class="card-badge">${esc(badge)}</span>` : ''}
      </div>
      <div class="card-actions">
        ${extraHtml}
        <button class="icon-btn arrow-btn" data-action="move-card" data-card="${esc(id)}" data-dir="-1" title="${esc(d.moveUp)}" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button class="icon-btn arrow-btn" data-action="move-card" data-card="${esc(id)}" data-dir="1" title="${esc(d.moveDown)}" ${idx >= total - 1 ? 'disabled' : ''}>↓</button>
      </div>
    </div>
  `;
}

function renderAgentRow(agent: AgentInfo, d: Dict): string {
  const isExpanded = expandedAgentId === agent.id;
  const active = agent.state === 'running';
  const liveElapsed = active ? agent.elapsedMs + (Date.now() - stateFetchedAt) : agent.elapsedMs;
  const etaText = active
    ? agent.etaMs > 2000
      ? `~${fmtDuration(Math.max(1000, agent.etaMs - (Date.now() - stateFetchedAt)))} ${d.left}`
      : d.wrappingUp
    : '';
  const fillColor =
    agent.state === 'error'
      ? 'red'
      : agent.mood === 'thinking'
        ? 'purple'
        : agent.state === 'running'
          ? 'amber'
          : 'green';

  const drawer = isExpanded
    ? `
      <div class="agent-drawer">
        <div class="drawer-kv">
          <span class="tiny-chip">${esc(agent.model)}</span>
          ${agent.tokens > 0 ? `<span class="tiny-chip">${esc(d.tokensLabel)}: ${fmtTokens(agent.tokens)}</span>` : ''}
        </div>
        ${agent.task ? `<div class="drawer-task"><strong>${esc(d.taskLabel)}:</strong> ${esc(agent.task)}</div>` : ''}
        ${
          agent.recentCalls.length > 0
            ? `<div class="call-list">${agent.recentCalls
                .slice(0, 5)
                .map(
                  (c) => `
                  <div class="call-row">
                    <span class="step-left">
                      <span class="step-mark mark-${esc(c.state)}">${c.state === 'running' ? '●' : c.state === 'error' ? '✗' : '✓'}</span>
                      <span class="step-text">${esc(c.tool)}: ${esc(c.detail)}</span>
                    </span>
                    ${c.durationMs ? `<span class="dur">${fmtDuration(c.durationMs)}</span>` : ''}
                  </div>`,
                )
                .join('')}</div>`
            : ''
        }
      </div>
    `
    : '';

  return `
    <div class="agent-row" data-action="toggle-agent" data-agent="${esc(agent.id)}">
      <div class="agent-main">
        ${renderTradeFigure(agent.role, agent.mood)}
        <div class="agent-info">
          <div class="agent-top">
            <span class="agent-name">${esc(localizeAgentName(agent, d))}</span>
            <span class="agent-meta" data-live-agent="${esc(agent.id)}">
              ${liveElapsed > 0 ? fmtDuration(liveElapsed) : ''}${etaText ? ` · ${esc(etaText)}` : ''}
            </span>
          </div>
          <div class="agent-doing">${esc(localizeAgentDoing(agent.doing, d))}</div>
          <div class="bar-track">
            <div class="bar-fill ${fillColor}" style="width: ${Math.max(4, Math.min(100, agent.progressPct))}%"></div>
          </div>
        </div>
      </div>
      ${drawer}
    </div>
  `;
}

function renderCard(
  id: string,
  idx: number,
  visibleIds: string[],
  st: DashboardState,
  d: Dict,
  lang: LangCode,
): string {
  const total = visibleIds.length;

  if (id === 'agents') {
    const allAgents = [st.leadAgent, ...st.subagents];
    const badge =
      st.activeSubagentCount > 0
        ? `+${st.activeSubagentCount} ${d.subagentsActive}`
        : `${allAgents.length}`;
    return `
      <section class="card" data-card-id="agents">
        ${renderCardHeader(id, d.cardAgents, badge, idx, total, d)}
        ${allAgents.map((a) => renderAgentRow(a, d)).join('')}
      </section>
    `;
  }

  if (id === 'steps') {
    const steps = st.steps || [];
    const doneSteps = steps.filter((s) => s.status === 'done' || s.status === 'skipped');
    const activeSteps = steps.filter((s) => s.status !== 'done' && s.status !== 'skipped');
    const badge = steps.length > 0 ? `${doneSteps.length}/${steps.length}` : `${st.recentCalls.length}`;

    let body = '';
    if (steps.length > 0) {
      const shown = showAllSteps ? steps : activeSteps;
      const toggleBtn =
        doneSteps.length > 0
          ? `<button class="link-btn" data-action="toggle-steps">${
              showAllSteps ? esc(d.hideCompleted) : `${esc(d.showCompleted)} (${doneSteps.length} ${esc(d.doneLabel)})`
            }</button>`
          : '';
      body = `
        ${toggleBtn}
        <div class="step-list">
          ${shown
            .map((s) => {
              const mark =
                s.status === 'done' || s.status === 'skipped'
                  ? '✓'
                  : s.status === 'in_progress'
                    ? '●'
                    : s.status === 'failed'
                      ? '✗'
                      : '○';
              return `
                <div class="step-row ${esc(s.status)}">
                  <span class="step-left">
                    <span class="step-mark mark-${esc(s.status)}">${mark}</span>
                    <span class="step-text">${esc(s.title)}</span>
                  </span>
                  ${s.durationMs > 0 ? `<span class="dur">${fmtDuration(s.durationMs)}</span>` : ''}
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    } else if (st.recentCalls.length > 0) {
      body = `
        <div class="empty-note">${esc(d.noStepsYet)}</div>
        <div class="call-list">
          ${st.recentCalls
            .slice(0, 7)
            .map(
              (c) => `
              <div class="call-row">
                <span class="step-left">
                  <span class="step-mark mark-${esc(c.state)}">${c.state === 'running' ? '●' : c.state === 'error' ? '✗' : '✓'}</span>
                  <span class="step-text">${esc(c.tool)}: ${esc(c.detail)}</span>
                </span>
                ${c.durationMs > 0 ? `<span class="dur">${fmtDuration(c.durationMs)}</span>` : ''}
              </div>
            `,
            )
            .join('')}
        </div>
      `;
    } else {
      body = `<div class="empty-note">${esc(d.noActivityYet)}</div>`;
    }

    return `
      <section class="card" data-card-id="steps">
        ${renderCardHeader(id, d.cardSteps, badge, idx, total, d)}
        ${body}
      </section>
    `;
  }

  if (id === 'limits') {
    const u5 = st.usage.fiveHour;
    const u7 = st.usage.sevenDay;
    const gearBtn = `<button class="icon-btn arrow-btn" data-action="toggle-budget" title="${esc(d.budgetTitle)}">⚙</button>`;

    const colorFor = (pct: number) => (pct >= 85 ? 'red' : pct >= 60 ? 'amber' : 'green');

    const budgetEditor = showBudgetEditor
      ? `
        <div class="budget-form">
          <div class="budget-row">
            <label for="inp-b5">${esc(d.budget5h)}</label>
            <input id="inp-b5" type="number" step="0.5" min="0.1" value="${(st.settings.tokenBudget5h / 1_000_000).toFixed(1)}" />
          </div>
          <div class="budget-row">
            <label for="inp-b7">${esc(d.budget7d)}</label>
            <input id="inp-b7" type="number" step="1" min="0.5" value="${(st.settings.tokenBudget7d / 1_000_000).toFixed(1)}" />
          </div>
          <div class="idea-footer">
            <button class="icon-btn" data-action="toggle-budget">${esc(d.cancel)}</button>
            <button class="primary-btn" data-action="save-budget">${esc(d.save)}</button>
          </div>
        </div>
      `
      : '';

    return `
      <section class="card" data-card-id="limits">
        ${renderCardHeader(id, d.cardLimits, `${u5.cacheHitPct}% ${d.cached}`, idx, total, d, gearBtn)}
        ${budgetEditor}
        <div class="usage-block">
          <div class="usage-top">
            <strong>${esc(d.fiveHours)}</strong>
            <span>${fmtTokens(u5.totalTokens)} / ${fmtTokens(u5.budgetTokens)} (${u5.percentUsed}%)</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill ${colorFor(u5.percentUsed)}" style="width: ${Math.max(2, u5.percentUsed)}%"></div>
          </div>
          <div class="usage-sub">
            <span>${esc(d.pace)}: ${fmtTokens(u5.hourlyPace)}${esc(d.perHour)} · ${u5.modelCalls} ${esc(d.callsUnit)}</span>
            ${u5.rollsOffAt ? `<span>${esc(d.rollsOff)} ${esc(formatCountdown(u5.rollsOffAt, lang))}</span>` : ''}
          </div>
        </div>
        <div class="usage-block">
          <div class="usage-top">
            <strong>${esc(d.sevenDays)}</strong>
            <span>${fmtTokens(u7.totalTokens)} / ${fmtTokens(u7.budgetTokens)} (${u7.percentUsed}%)</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill ${colorFor(u7.percentUsed)}" style="width: ${Math.max(2, u7.percentUsed)}%"></div>
          </div>
          <div class="usage-sub">
            <span>${fmtTokens(u7.nonCachedTokens)} ${esc(d.freshUnit)} + ${fmtTokens(u7.cacheReadTokens)} ${esc(d.cacheUnit)}</span>
            <span>${u7.turns} ${esc(d.turnsUnit)}</span>
          </div>
        </div>
        ${
          u5.topModels.length > 0
            ? `<div class="model-chips">${u5.topModels
                .map((m) => `<span class="tiny-chip">${esc(m.name)} · ${fmtTokens(m.tokens)}</span>`)
                .join('')}</div>`
            : ''
        }
        <div class="empty-note">${esc(d.quotaNote)}</div>
      </section>
    `;
  }

  if (id === 'ideas') {
    const items = st.suggestions || [];
    const activePicked = items.filter((it) => pickedIdeas.has(it.id));
    return `
      <section class="card" data-card-id="ideas">
        ${renderCardHeader(id, d.cardIdeas, `${items.length}`, idx, total, d)}
        <div class="empty-note">${esc(canUpdateContext ? d.pickIdeasHint : d.globalIdeasHint)}</div>
        <div class="idea-list">
          ${items
            .map((it) => {
              const picked = pickedIdeas.has(it.id);
              const loc = localizeSuggestion(it, d);
              return `
                <button class="idea-chip ${picked ? 'picked' : ''}" data-action="toggle-idea" data-idea="${esc(it.id)}">
                  <span class="idea-check">${picked ? '☑' : '☐'}</span>
                  <span class="idea-body">
                    <span>${esc(loc.text)}</span>
                    <span class="idea-src">${esc(loc.from)}</span>
                  </span>
                </button>
              `;
            })
            .join('')}
        </div>
        ${
          activePicked.length > 0
            ? `
              <div class="idea-footer">
                <span>${activePicked.length} ${esc(d.attachedCount)}</span>
                <div class="toolbar">
                  <button class="icon-btn" data-action="clear-ideas">${esc(d.clear)}</button>
                  <button class="primary-btn" data-action="send-ideas">${esc(canMessage ? d.sendSelected : d.copySelected)}</button>
                </div>
              </div>
            `
            : ''
        }
      </section>
    `;
  }

  if (id === 'photo') {
    const photos = st.photos?.items || [];
    const activeIdx = Math.max(
      0,
      photos.findIndex((p) => p.path === (selectedPhotoPath || st.photos.selectedPath)),
    );
    const current = photos[activeIdx] || null;
    const badge = photos.length > 0 ? `${activeIdx + 1}/${photos.length}` : '0';

    let body = `<div class="empty-note">${esc(d.noPhotos)}</div>`;
    if (current) {
      const dims = current.width && current.height ? `${current.width}×${current.height}` : '';
      body = `
        <div class="photo-frame" data-action="open-lightbox" data-path="${esc(current.path)}">
          ${
            st.photos.previewDataUrl
              ? `<img src="${st.photos.previewDataUrl}" alt="${esc(current.name)}" />`
              : `<div class="empty-note">${esc(current.name)}</div>`
          }
        </div>
        <div class="photo-bar">
          <button class="icon-btn arrow-btn" data-action="leaf-photo" data-delta="-1" ${photos.length <= 1 ? 'disabled' : ''}>‹</button>
          <span class="photo-meta" title="${esc(current.relPath)}">
            <strong>${esc(current.name)}</strong>${dims ? ` · ${dims}` : ''} · ${esc(formatRelativeTime(current.mtimeMs, lang))}
          </span>
          <button class="icon-btn arrow-btn" data-action="leaf-photo" data-delta="1" ${photos.length <= 1 ? 'disabled' : ''}>›</button>
        </div>
      `;
    }

    return `
      <section class="card" data-card-id="photo">
        ${renderCardHeader(id, d.cardPhoto, badge, idx, total, d)}
        ${body}
      </section>
    `;
  }

  if (id === 'way') {
    const rm = st.roadmap;
    if (!rm) {
      return `
        <section class="card" data-card-id="way">
          ${renderCardHeader(id, d.cardWay, '', idx, total, d)}
          <div class="empty-note">${esc(d.roadmapMissing)}</div>
          <pre class="template-pre">${esc(ROADMAP_TEMPLATE)}</pre>
          <div class="idea-footer">
            <button class="link-btn" data-action="toggle-empty-roadmap">${esc(d.roadmapHideLink)}</button>
            <button class="icon-btn" data-action="copy-roadmap-template">${esc(d.copyTemplate)}</button>
          </div>
        </section>
      `;
    }

    const hrsBadge = rm.remainingHours
      ? `${rm.remainingHours[0]}–${rm.remainingHours[1]}${d.hoursLeft}`
      : `${rm.doneCount}/${rm.totalCount}`;

    const stateLabel = (s: string) => {
      if (s === 'done') return d.stateDone;
      if (s === 'review') return d.stateReview;
      if (s === 'running') return d.stateRunning;
      return d.stateOpen;
    };

    return `
      <section class="card" data-card-id="way">
        ${renderCardHeader(id, d.cardWay, hrsBadge, idx, total, d)}
        ${rm.goal ? `<div class="roadmap-goal">${esc(rm.goal)}</div>` : ''}
        <div class="phase-list">
          ${rm.phases
            .map(
              (p) => `
              <div class="phase-item ${esc(p.state)}">
                <div class="phase-top">
                  <strong>${esc(p.name)}</strong>
                  <span class="phase-tag ${esc(p.state)}">
                    ${esc(stateLabel(p.state))}${p.hours ? ` · ${p.hours[0]}–${p.hours[1]}${esc(d.hourUnitShort)}` : ''}
                  </span>
                </div>
                ${
                  p.steps.length > 0
                    ? `<div class="phase-steps">${p.steps
                        .map(
                          (sp) =>
                            `<span class="phase-step-pill ${sp.done ? 'done' : ''}">${sp.done ? '✓' : '○'} ${esc(sp.name)}</span>`,
                        )
                        .join('')}</div>`
                    : ''
                }
                ${
                  p.state === 'review'
                    ? `<div><button class="primary-btn" data-action="approve-roadmap" data-phase-idx="${p.index}">${esc(d.approveBtn)}</button></div>`
                    : ''
                }
              </div>
            `,
            )
            .join('')}
        </div>
      </section>
    `;
  }

  return '';
}

function renderLightbox(d: Dict) {
  const slot = document.getElementById('lightbox-slot');
  if (!slot) return;
  if (!lightbox) {
    slot.innerHTML = '';
    return;
  }
  const dims = lightbox.width && lightbox.height ? ` (${lightbox.width}×${lightbox.height})` : '';
  slot.innerHTML = `
    <div class="lightbox" data-action="close-lightbox">
      <img src="${lightbox.dataUrl}" alt="${esc(lightbox.name)}" data-action="noop" />
      <div class="lightbox-bar" data-action="noop">
        <span>${esc(lightbox.name)}${dims}</span>
        <button class="primary-btn" data-action="open-file-pane" data-uri="${esc(lightbox.fileUri)}">${esc(d.openInPane)}</button>
        <button class="icon-btn" data-action="close-lightbox">${esc(d.close)}</button>
      </div>
    </div>
  `;
}

function render() {
  const root = document.getElementById('app');
  if (!root || !state) return;

  const lang = resolveLang(state.settings.language, hostLocale);
  const d = getDict(lang);

  const visibleCards = state.settings.order.filter((id) => {
    if (id === 'way' && !state!.roadmap && !state!.settings.showEmptyRoadmap) return false;
    return true;
  });

  const liveTurnMs = isRunningPhase(state.phase)
    ? state.elapsedMs + (Date.now() - stateFetchedAt)
    : state.elapsedMs;

  const reviewPhase =
    state.roadmap && state.roadmap.reviewPhaseIndex >= 0
      ? state.roadmap.phases[state.roadmap.reviewPhaseIndex]
      : null;

  const approvalBanner = reviewPhase
    ? `
      <div class="approval-banner">
        <div class="approval-text">
          <span class="approval-kicker">${esc(d.approveTitle)}</span>
          <span class="approval-name">${esc(reviewPhase.name)}</span>
        </div>
        <button class="primary-btn" data-action="approve-roadmap" data-phase-idx="${reviewPhase.index}">${esc(d.approveBtn)}</button>
      </div>
    `
    : '';

  const langCodeLabel = state.settings.language.toUpperCase();

  root.innerHTML = `
    <div class="app-shell">
      <header class="stage-card">
        ${renderMascotStage({
          phase: state.phase,
          toolCategory: state.toolCategory,
          activeSubagents: state.activeSubagentCount,
        })}
        <div class="stage-bar">
          <div class="stage-left">
            <span class="phase-pill phase-${esc(state.phase)}">
              <span class="phase-dot"></span>
              <span>${esc(phaseLabel(state.phase, d))}</span>
            </span>
            <span class="clock-pill" id="main-clock">${liveTurnMs > 0 ? fmtDuration(liveTurnMs) : '0s'}</span>
            <span class="model-chip" title="${esc(state.model)}">${esc(state.model)}</span>
          </div>
          <div class="toolbar">
            <button class="icon-btn ${state.settings.chimes ? '' : 'muted'}" data-action="toggle-chimes" title="${esc(state.settings.chimes ? d.chimesOn : d.chimesOff)}">${state.settings.chimes ? '🔔' : '🔕'}</button>
            <button class="icon-btn" data-action="test-chime" title="${esc(d.testChime)}">♪</button>
            <button class="icon-btn" data-action="cycle-lang" title="${esc(d.languageTooltip)}">${esc(langCodeLabel)}</button>
            <button class="icon-btn" data-action="reset-order" title="${esc(d.resetOrder)}">↺</button>
          </div>
        </div>
      </header>

      ${approvalBanner}

      ${visibleCards.map((id, i) => renderCard(id, i, visibleCards, state!, d, lang)).join('')}

      <footer class="panel-footer">
        <span>${esc(state.workspaceName || 'Antigravity')} · ${esc(d.zeroTokenBadge)}</span>
        ${
          !state.roadmap
            ? `<button class="link-btn" data-action="toggle-empty-roadmap">${esc(
                state.settings.showEmptyRoadmap ? d.roadmapHideLink : d.roadmapHintLink,
              )}</button>`
            : ''
        }
      </footer>
    </div>
  `;

  renderLightbox(d);
  renderToast();
}

function updateLiveClocks() {
  if (!state) return;
  const lang = resolveLang(state.settings.language, hostLocale);
  const d = getDict(lang);
  const delta = Date.now() - stateFetchedAt;

  if (isRunningPhase(state.phase)) {
    const mainEl = document.getElementById('main-clock');
    if (mainEl) mainEl.textContent = fmtDuration(state.elapsedMs + delta);
  }

  for (const ag of [state.leadAgent, ...state.subagents]) {
    if (ag.state !== 'running') continue;
    const el = document.querySelector(`[data-live-agent="${CSS.escape(ag.id)}"]`);
    if (!el) continue;
    const liveElapsed = ag.elapsedMs + delta;
    const etaText =
      ag.etaMs > 2000
        ? `~${fmtDuration(Math.max(1000, ag.etaMs - delta))} ${d.left}`
        : d.wrappingUp;
    el.textContent = `${fmtDuration(liveElapsed)} · ${etaText}`;
  }
}

async function syncPickedContext() {
  if (!state) return;
  const lang = resolveLang(state.settings.language, hostLocale);
  const d = getDict(lang);
  const chosen = state.suggestions.filter((s) => pickedIdeas.has(s.id));

  if (!canUpdateContext) return;
  try {
    await app.updateModelContext({
      content: chosen.map((c) => {
        const loc = localizeSuggestion(c, d);
        return {
          type: 'text' as const,
          text: loc.text,
          _meta: {
            'com.google.antigravity/ui': {
              label: loc.text.slice(0, 48),
              description: `${loc.from}: ${loc.text}`,
              group: { label: d.suggestionsGroupLabel },
            },
          },
        };
      }),
    });
    if (chosen.length > 0) showToast(d.attachedToast);
  } catch {
    // Host declined or unsupported on current surface.
  }
}

async function saveSettingsPatch(patch: Record<string, unknown>) {
  if (!connected) return;
  try {
    const res = await app.callServerTool({
      name: 'app_save_settings',
      arguments: patch,
    });
    const sc = (res as { structuredContent?: { settings?: DashboardState['settings'] } })
      .structuredContent;
    if (sc?.settings && state) {
      state.settings = sc.settings;
      render();
    }
  } catch {
    // Ignore transient failure.
  }
}

async function pollState() {
  if (!connected || pollInFlight) return;
  pollInFlight = true;
  try {
    const res = await app.callServerTool({
      name: 'app_get_state',
      arguments: selectedPhotoPath ? { selectedPhotoPath } : {},
    });
    const sc = (res as { structuredContent?: DashboardState }).structuredContent;
    if (sc && sc.leadAgent) {
      state = sc;
      stateFetchedAt = Date.now();
      if (!selectedPhotoPath && sc.photos?.selectedPath) {
        selectedPhotoPath = sc.photos.selectedPath;
      }
      render();
    }
  } catch {
    // Keep last state visible if a poll is aborted during reload.
  } finally {
    pollInFlight = false;
  }
}

function schedulePoll() {
  if (pollTimer) window.clearTimeout(pollTimer);
  const delay = document.hidden ? 5000 : 1500;
  pollTimer = window.setTimeout(async () => {
    await pollState();
    schedulePoll();
  }, delay);
}

async function handleAction(target: HTMLElement) {
  if (!state) return;
  const action = target.dataset.action;
  if (!action || action === 'noop') return;

  const lang = resolveLang(state.settings.language, hostLocale);
  const d = getDict(lang);

  if (action === 'move-card') {
    const cardId = target.dataset.card || '';
    const dir = Number(target.dataset.dir || 0);
    const order = [...state.settings.order];
    const visible = order.filter((id) => id !== 'way' || state!.roadmap || state!.settings.showEmptyRoadmap);
    const vIdx = visible.indexOf(cardId);
    const swapTarget = visible[vIdx + dir];
    if (!swapTarget) return;
    const iA = order.indexOf(cardId);
    const iB = order.indexOf(swapTarget);
    if (iA < 0 || iB < 0) return;
    [order[iA], order[iB]] = [order[iB], order[iA]];
    state.settings.order = order;
    render();
    await saveSettingsPatch({ order });
    return;
  }

  if (action === 'reset-order') {
    await saveSettingsPatch({ resetOrder: true });
    return;
  }

  if (action === 'toggle-chimes') {
    const next = !state.settings.chimes;
    state.settings.chimes = next;
    render();
    await saveSettingsPatch({ chimes: next });
    return;
  }

  if (action === 'test-chime') {
    await saveSettingsPatch({ testChime: 'done' });
    return;
  }

  if (action === 'cycle-lang') {
    const seq: Array<'auto' | 'en' | 'de' | 'vi'> = ['auto', 'en', 'de', 'vi'];
    const cur = seq.indexOf(state.settings.language);
    const next = seq[(cur + 1) % seq.length];
    state.settings.language = next;
    render();
    await saveSettingsPatch({ language: next });
    return;
  }

  if (action === 'toggle-agent') {
    const id = target.dataset.agent || '';
    expandedAgentId = expandedAgentId === id ? '' : id;
    render();
    return;
  }

  if (action === 'toggle-steps') {
    showAllSteps = !showAllSteps;
    render();
    return;
  }

  if (action === 'toggle-budget') {
    showBudgetEditor = !showBudgetEditor;
    render();
    return;
  }

  if (action === 'save-budget') {
    const i5 = document.getElementById('inp-b5') as HTMLInputElement | null;
    const i7 = document.getElementById('inp-b7') as HTMLInputElement | null;
    const v5 = Math.max(0.1, Number(i5?.value || 2.5)) * 1_000_000;
    const v7 = Math.max(0.5, Number(i7?.value || 15)) * 1_000_000;
    showBudgetEditor = false;
    await saveSettingsPatch({ tokenBudget5h: Math.round(v5), tokenBudget7d: Math.round(v7) });
    await pollState();
    return;
  }

  if (action === 'toggle-idea') {
    const id = target.dataset.idea || '';
    if (pickedIdeas.has(id)) pickedIdeas.delete(id);
    else pickedIdeas.add(id);
    render();
    await syncPickedContext();
    return;
  }

  if (action === 'clear-ideas') {
    pickedIdeas.clear();
    render();
    await syncPickedContext();
    return;
  }

  if (action === 'send-ideas') {
    const chosen = state.suggestions
      .filter((s) => pickedIdeas.has(s.id))
      .map((s) => localizeSuggestion(s, d));
    if (chosen.length === 0) return;
    const text =
      chosen.length === 1
        ? chosen[0].text
        : `${d.sendIdeasPrefix}\n${chosen.map((c) => `- ${c.text}`).join('\n')}`;
    if (canMessage) {
      try {
        await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
        pickedIdeas.clear();
        await syncPickedContext();
        render();
        showToast(d.sentToast);
        return;
      } catch {
        // Fallback to clipboard below.
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast(d.copied);
    } catch {
      // Ignore clipboard failure in strict sandbox.
    }
    return;
  }

  if (action === 'leaf-photo') {
    const items = state.photos?.items || [];
    if (items.length <= 1) return;
    const delta = Number(target.dataset.delta || 0);
    const curIdx = Math.max(
      0,
      items.findIndex((p) => p.path === (selectedPhotoPath || state!.photos.selectedPath)),
    );
    const nextIdx = (curIdx + delta + items.length) % items.length;
    selectedPhotoPath = items[nextIdx].path;
    await pollState();
    return;
  }

  if (action === 'open-lightbox') {
    const photoPath = target.dataset.path || '';
    if (!photoPath) return;
    try {
      const res = await app.callServerTool({
        name: 'app_get_photo',
        arguments: { path: photoPath, workspacePath: state.workspacePath },
      });
      const sc = (res as {
        structuredContent?: {
          name: string;
          fileUri: string;
          dataUrl: string;
          width: number;
          height: number;
        };
      }).structuredContent;
      if (sc?.dataUrl) {
        lightbox = sc;
        renderLightbox(d);
      }
    } catch {
      // Ignore load failure.
    }
    return;
  }

  if (action === 'close-lightbox') {
    lightbox = null;
    renderLightbox(d);
    return;
  }

  if (action === 'open-file-pane') {
    const uri = target.dataset.uri || '';
    if (!uri) return;
    try {
      await app.request(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri },
        },
        ToggleAuxPaneSchema,
      );
      lightbox = null;
      renderLightbox(d);
    } catch {
      // Host surface (e.g. global view) does not support aux pane toggle.
    }
    return;
  }

  if (action === 'toggle-empty-roadmap') {
    const next = !state.settings.showEmptyRoadmap;
    state.settings.showEmptyRoadmap = next;
    render();
    await saveSettingsPatch({ showEmptyRoadmap: next });
    return;
  }

  if (action === 'copy-roadmap-template') {
    try {
      await navigator.clipboard.writeText(ROADMAP_TEMPLATE);
      showToast(d.copied);
    } catch {
      // Ignore.
    }
    return;
  }

  if (action === 'approve-roadmap') {
    const idx = Number(target.dataset.phaseIdx ?? -1);
    if (idx < 0 || !state.workspacePath) return;
    try {
      const res = await app.callServerTool({
        name: 'app_approve_roadmap',
        arguments: { workspacePath: state.workspacePath, phaseIndex: idx },
      });
      const sc = (res as {
        structuredContent?: {
          approvedName: string;
          nextPhaseName: string;
          roadmap: RoadmapData | null;
        };
      }).structuredContent;
      if (sc) {
        state.roadmap = sc.roadmap;
        render();
        showToast(d.approvedToast);
        if (canMessage) {
          const msg = sc.nextPhaseName
            ? `Approved "${sc.approvedName}" in docs/roadmap.json. Please proceed with "${sc.nextPhaseName}".`
            : `Approved "${sc.approvedName}" in docs/roadmap.json. Please proceed to the next step.`;
          await app.sendMessage({ role: 'user', content: [{ type: 'text', text: msg }] });
        }
      }
    } catch {
      // Ignore error.
    }
  }
}

document.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement | null)?.closest('[data-action]') as HTMLElement | null;
  if (!el) return;
  void handleAction(el);
});

document.addEventListener('visibilitychange', () => {
  schedulePoll();
});

// Register handlers BEFORE connect() per MCP Apps lifecycle rules.
app.ontoolinput = () => {
  if (!state) {
    const d = getDict(resolveLang('auto', hostLocale));
    const root = document.getElementById('app');
    if (root) root.innerHTML = `<div class="app-shell"><div class="card">${esc(d.loading)}</div></div>`;
  }
};

app.ontoolresult = (result) => {
  const sc = (result as { structuredContent?: DashboardState }).structuredContent;
  if (sc && sc.leadAgent) {
    state = sc;
    stateFetchedAt = Date.now();
    if (!selectedPhotoPath && sc.photos?.selectedPath) {
      selectedPhotoPath = sc.photos.selectedPath;
    }
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  applyThemeFromContext(ctx);
  render();
};

async function boot() {
  try {
    await app.connect();
    connected = true;
    applyThemeFromContext(app.getHostContext());
    const caps = app.getHostCapabilities();
    canMessage = Boolean(caps?.message);
    canUpdateContext = Boolean(caps?.updateModelContext);

    if (!state) {
      await pollState();
    } else {
      render();
    }
    schedulePoll();
    window.setInterval(updateLiveClocks, 1000);
  } catch (err) {
    const d = getDict(resolveLang('auto', hostLocale));
    const root = document.getElementById('app');
    if (root) {
      root.innerHTML = `<div class="app-shell"><div class="card">${esc(d.connError)}: ${esc(err)}</div></div>`;
    }
  }
}

void boot();
