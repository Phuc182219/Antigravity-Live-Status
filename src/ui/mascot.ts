export function renderMascotStage(params: {
  phase: string;
  toolCategory: string;
  activeSubagents: number;
}): string {
  const { phase, toolCategory, activeSubagents } = params;

  const screenMode =
    phase === 'waiting_user'
      ? 'ask'
      : phase === 'error'
        ? 'error'
        : phase === 'done'
          ? 'done'
          : phase === 'thinking'
            ? 'think'
            : phase === 'tool'
              ? toolCategory
              : 'idle';

  const bodyAnim =
    phase === 'tool'
      ? 'anim-type'
      : phase === 'thinking'
        ? 'anim-ponder'
        : phase === 'waiting_user'
          ? 'anim-wave'
          : phase === 'done'
            ? 'anim-celebrate'
            : 'anim-breathe';

  const screenContent = (() => {
    if (screenMode === 'code') {
      return `
        <rect x="44" y="25" width="22" height="3" rx="1.5" fill="#60A5FA"/>
        <rect x="44" y="31" width="32" height="3" rx="1.5" fill="#34D399"/>
        <rect x="48" y="37" width="18" height="3" rx="1.5" fill="#FBBF24"/>
        <rect x="44" y="43" width="28" height="3" rx="1.5" fill="#A78BFA" class="anim-blink"/>
      `;
    }
    if (screenMode === 'command') {
      return `
        <text x="44" y="33" font-family="monospace" font-size="9" fill="#34D399">$ _</text>
        <rect x="57" y="26" width="6" height="8" fill="#34D399" class="anim-blink"/>
        <rect x="44" y="39" width="30" height="2.5" rx="1" fill="#94A3B8"/>
        <rect x="44" y="44" width="20" height="2.5" rx="1" fill="#64748B"/>
      `;
    }
    if (screenMode === 'read' || screenMode === 'web' || screenMode === 'browser') {
      return `
        <circle cx="58" cy="34" r="6" fill="none" stroke="#38BDF8" stroke-width="2.2"/>
        <line x1="63" y1="39" x2="68" y2="44" stroke="#38BDF8" stroke-width="2.5" stroke-linecap="round"/>
        <rect x="44" y="25" width="10" height="2" rx="1" fill="#94A3B8"/>
        <rect x="44" y="43" width="14" height="2" rx="1" fill="#64748B"/>
      `;
    }
    if (screenMode === 'think') {
      return `
        <circle cx="50" cy="35" r="2.6" fill="#A78BFA" class="anim-dot-1"/>
        <circle cx="60" cy="35" r="2.6" fill="#818CF8" class="anim-dot-2"/>
        <circle cx="70" cy="35" r="2.6" fill="#60A5FA" class="anim-dot-3"/>
      `;
    }
    if (screenMode === 'ask') {
      return `
        <text x="55" y="40" font-family="system-ui, sans-serif" font-weight="800" font-size="16" fill="#FBBF24">?</text>
      `;
    }
    if (screenMode === 'done') {
      return `
        <polyline points="51,35 57,41 69,28" fill="none" stroke="#34D399" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    }
    if (screenMode === 'error') {
      return `
        <line x1="53" y1="29" x2="67" y2="41" stroke="#F87171" stroke-width="3" stroke-linecap="round"/>
        <line x1="67" y1="29" x2="53" y2="41" stroke="#F87171" stroke-width="3" stroke-linecap="round"/>
      `;
    }
    // Idle calm starfield
    return `
      <circle cx="48" cy="29" r="1.4" fill="#94A3B8"/>
      <circle cx="68" cy="28" r="1.8" fill="#34D399" class="anim-blink"/>
      <circle cx="58" cy="40" r="1.3" fill="#60A5FA"/>
      <circle cx="74" cy="38" r="1.2" fill="#94A3B8"/>
    `;
  })();

  const overheadFx = (() => {
    if (phase === 'thinking') {
      return `
        <g class="anim-float">
          <circle cx="112" cy="18" r="2" fill="#A78BFA"/>
          <circle cx="118" cy="13" r="3" fill="#818CF8"/>
          <circle cx="127" cy="10" r="4.5" fill="#60A5FA" opacity="0.9"/>
        </g>
      `;
    }
    if (phase === 'waiting_user') {
      return `
        <g class="anim-float">
          <rect x="112" y="6" width="18" height="14" rx="5" fill="#F59E0B"/>
          <text x="118" y="16.5" font-size="11" font-weight="800" fill="#111827">!</text>
        </g>
      `;
    }
    if (phase === 'done') {
      return `
        <g class="anim-float">
          <circle cx="116" cy="12" r="2.2" fill="#34D399"/>
          <circle cx="126" cy="9" r="2.5" fill="#FBBF24"/>
          <circle cx="133" cy="16" r="2" fill="#60A5FA"/>
        </g>
      `;
    }
    if (phase === 'ready') {
      return `
        <g class="anim-steam" opacity="0.7">
          <path d="M23 41 Q21 37 23 33" fill="none" stroke="#CBD5E1" stroke-width="1.5" stroke-linecap="round"/>
          <path d="M27 41 Q29 37 27 33" fill="none" stroke="#CBD5E1" stroke-width="1.5" stroke-linecap="round"/>
        </g>
      `;
    }
    return '';
  })();

  // Mini helper desks when subagents are working
  const helpersCount = Math.min(3, Math.max(0, activeSubagents));
  let helpersSvg = '';
  for (let i = 0; i < helpersCount; i += 1) {
    const x = 166 + i * 42;
    const colors = ['#38BDF8', '#A78BFA', '#34D399'];
    const c = colors[i % colors.length];
    helpersSvg += `
      <g transform="translate(${x}, 24)">
        <rect x="0" y="28" width="32" height="5" rx="2" fill="#475569"/>
        <rect x="4" y="15" width="14" height="11" rx="2" fill="#0F172A" stroke="#64748B" stroke-width="1.2"/>
        <rect x="6" y="18" width="8" height="2" rx="1" fill="${c}" class="anim-blink"/>
        <g class="anim-type">
          <rect x="19" y="12" width="11" height="10" rx="3" fill="${c}"/>
          <rect x="21" y="15" width="2" height="2" fill="#0F172A"/>
          <rect x="26" y="15" width="2" height="2" fill="#0F172A"/>
          <rect x="18" y="22" width="13" height="6" rx="2" fill="#334155"/>
        </g>
      </g>
    `;
  }

  const mailPacket =
    helpersCount > 0
      ? `<g class="anim-packet"><rect x="130" y="26" width="10" height="7" rx="1.5" fill="#FBBF24"/><polyline points="130,26 135,30 140,26" fill="none" stroke="#1E293B" stroke-width="1.2"/></g>`
      : '';

  const idleNote =
    helpersCount === 0
      ? `
        <g opacity="0.55">
          <rect x="182" y="20" width="96" height="34" rx="8" fill="#1E293B" stroke="#334155" stroke-width="1"/>
          <circle cx="196" cy="31" r="3" fill="#34D399"/>
          <rect x="204" y="29" width="58" height="3.5" rx="1.5" fill="#64748B"/>
          <rect x="193" y="40" width="46" height="3" rx="1.5" fill="#475569"/>
          <rect x="244" y="40" width="22" height="3" rx="1.5" fill="#38BDF8" opacity="0.8"/>
        </g>
      `
      : '';

  return `
    <svg class="mascot-svg" viewBox="0 0 300 66" width="100%" height="66" aria-hidden="true">
      <defs>
        <linearGradient id="stageBg" x1="0" y1="0" x2="300" y2="66" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#0F172A"/>
          <stop offset="100%" stop-color="#1E293B"/>
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="300" height="66" rx="10" fill="url(#stageBg)"/>
      <!-- Ambient stars -->
      <circle cx="14" cy="14" r="1.2" fill="#64748B"/>
      <circle cx="152" cy="12" r="1.4" fill="#475569"/>
      <circle cx="286" cy="12" r="1.2" fill="#64748B"/>

      <!-- Main Desk -->
      <rect x="14" y="52" width="136" height="6" rx="3" fill="#475569"/>
      <!-- Coffee mug -->
      <rect x="19" y="43" width="11" height="9" rx="2" fill="#E2E8F0"/>
      <path d="M30 45 C33 45 33 50 30 50" fill="none" stroke="#E2E8F0" stroke-width="1.6"/>
      <!-- Monitor -->
      <rect x="38" y="18" width="46" height="31" rx="4" fill="#090D16" stroke="#64748B" stroke-width="2"/>
      <rect x="57" y="49" width="8" height="3" fill="#64748B"/>
      ${screenContent}

      <!-- Lead Mascot Figure (pixel-inspired companion) -->
      <g class="${bodyAnim}" transform="translate(94, 21)">
        <!-- Antenna -->
        <line x1="14" y1="0" x2="14" y2="5" stroke="#38BDF8" stroke-width="2" stroke-linecap="round"/>
        <circle cx="14" cy="0" r="2.3" fill="${phase === 'error' ? '#F87171' : phase === 'waiting_user' ? '#FBBF24' : '#34D399'}"/>
        <!-- Head -->
        <rect x="3" y="5" width="22" height="16" rx="5" fill="#F97316"/>
        <!-- Visor / Eyes -->
        <rect x="6" y="10" width="5" height="4" rx="1.5" fill="#0F172A"/>
        <rect x="17" y="10" width="5" height="4" rx="1.5" fill="#0F172A"/>
        <rect x="7" y="11" width="1.8" height="1.8" fill="#F8FAFC"/>
        <rect x="18" y="11" width="1.8" height="1.8" fill="#F8FAFC"/>
        <!-- Torso -->
        <rect x="5" y="22" width="18" height="9" rx="3" fill="#3B82F6"/>
        <!-- Hands typing / resting -->
        <rect x="-1" y="25" width="6" height="4" rx="2" fill="#FB923C"/>
        <rect x="23" y="25" width="6" height="4" rx="2" fill="#FB923C"/>
      </g>

      ${overheadFx}
      ${mailPacket}
      ${helpersSvg}
      ${idleNote}
    </svg>
  `;
}
