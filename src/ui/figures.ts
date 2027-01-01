const ROLE_PALETTE: Record<string, { accent: string; hat: string; badge: string }> = {
  planner: { accent: '#818CF8', hat: '#4F46E5', badge: '◈' },
  research: { accent: '#38BDF8', hat: '#0284C7', badge: '⌕' },
  coder: { accent: '#34D399', hat: '#059669', badge: '</>' },
  tester: { accent: '#FBBF24', hat: '#D97706', badge: '✓' },
  browser: { accent: '#F472B6', hat: '#DB2777', badge: '◎' },
  artist: { accent: '#C084FC', hat: '#9333EA', badge: '✦' },
  allround: { accent: '#FB923C', hat: '#EA580C', badge: '●' },
};

export function renderTradeFigure(role: string, mood: string): string {
  const pal = ROLE_PALETTE[role] || ROLE_PALETTE.allround;
  const animClass =
    mood === 'working'
      ? 'anim-type'
      : mood === 'thinking'
        ? 'anim-ponder'
        : mood === 'asking'
          ? 'anim-wave'
          : mood === 'done'
            ? 'anim-celebrate'
            : 'anim-breathe';

  const statusDot =
    mood === 'working'
      ? '#F59E0B'
      : mood === 'thinking'
        ? '#818CF8'
        : mood === 'asking'
          ? '#FBBF24'
          : mood === 'done'
            ? '#34D399'
            : mood === 'error'
              ? '#F87171'
              : '#64748B';

  const prop = (() => {
    if (role === 'research') {
      return `<circle cx="13" cy="14" r="3" fill="none" stroke="#E0F2FE" stroke-width="1.3"/><circle cx="21" cy="14" r="3" fill="none" stroke="#E0F2FE" stroke-width="1.3"/><line x1="16" y1="14" x2="18" y2="14" stroke="#E0F2FE" stroke-width="1.2"/>`;
    }
    if (role === 'coder') {
      return `<path d="M9 14 C9 8 25 8 25 14" fill="none" stroke="#E2E8F0" stroke-width="2"/><rect x="7" y="12" width="3" height="5" rx="1.2" fill="#E2E8F0"/><rect x="24" y="12" width="3" height="5" rx="1.2" fill="#E2E8F0"/>`;
    }
    if (role === 'planner') {
      return `<polygon points="10,9 17,4 24,9" fill="${pal.hat}"/>`;
    }
    if (role === 'browser') {
      return `<rect x="10" y="11" width="14" height="5" rx="2.5" fill="#0F172A" stroke="#F9A8D4" stroke-width="1.2"/>`;
    }
    if (role === 'artist') {
      return `<ellipse cx="17" cy="8" rx="8" ry="3" fill="${pal.hat}"/>`;
    }
    if (role === 'tester') {
      return `<rect x="11" y="6" width="12" height="3.5" rx="1.5" fill="${pal.hat}"/>`;
    }
    return '';
  })();

  return `
    <svg class="trade-fig" viewBox="0 0 34 34" width="34" height="34" aria-hidden="true">
      <rect x="1" y="1" width="32" height="32" rx="9" fill="currentColor" fill-opacity="0.06"/>
      <g class="${animClass}">
        <!-- Head -->
        <rect x="10" y="9" width="14" height="11" rx="4" fill="${pal.accent}"/>
        <!-- Eyes -->
        <rect x="13" y="13" width="2.2" height="2.4" rx="0.8" fill="#0F172A"/>
        <rect x="18.8" y="13" width="2.2" height="2.4" rx="0.8" fill="#0F172A"/>
        <!-- Body -->
        <rect x="11" y="21" width="12" height="7" rx="3" fill="${pal.hat}"/>
        ${prop}
      </g>
      <circle cx="28" cy="6" r="4" fill="${statusDot}" stroke="var(--color-background-secondary, #161b22)" stroke-width="1.8"/>
    </svg>
  `;
}
