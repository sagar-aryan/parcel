/* Inline SVG icons — no external requests, so they work offline and inside
   the installed PWA. All use currentColor and inherit size from `s`. */
type P = { s?: number; className?: string }
const base = (s: number) => ({
  width: s, height: s, viewBox: '0 0 24 24', fill: 'none',
  stroke: 'currentColor', strokeWidth: 2,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
})

export const IconHome = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" />
    <rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" />
  </svg>
)
export const IconCamera = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M15 10.5V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-3.5" />
    <path d="m15 10.5 5.2-3.1a.8.8 0 0 1 1.2.7v7.8a.8.8 0 0 1-1.2.7L15 13.5z" />
  </svg>
)
export const IconKey = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
  </svg>
)
export const IconActivity = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
  </svg>
)
export const IconMore = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
)
export const IconBell = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </svg>
)
export const IconRefresh = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" />
  </svg>
)
export const IconChevron = ({ s = 18, className }: P) => (
  <svg {...base(s)} className={className}><path d="m9 18 6-6-6-6" /></svg>
)
export const IconLock = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </svg>
)
export const IconUnlock = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 7.5-2" />
  </svg>
)
export const IconShield = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </svg>
)
export const IconPin = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" /><circle cx="12" cy="10" r="3" />
  </svg>
)
export const IconImage = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" />
    <path d="m21 15-5-5L5 21" />
  </svg>
)
export const IconPulse = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}><path d="M3 12h4l3 8 4-16 3 8h4" /></svg>
)
export const IconSettings = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
  </svg>
)
export const IconLogout = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
  </svg>
)
export const IconPlus = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}><path d="M12 5v14M5 12h14" /></svg>
)
export const IconX = ({ s = 18, className }: P) => (
  <svg {...base(s)} className={className}><path d="M18 6 6 18M6 6l12 12" /></svg>
)
export const IconAlert = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M12 9v4M12 17h.01" />
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  </svg>
)
export const IconCheck = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}><path d="M20 6 9 17l-5-5" /></svg>
)
export const IconDoor = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M3 21h18M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17" /><circle cx="14.5" cy="12" r="1" />
  </svg>
)
export const IconBox = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="m21 8-9-5-9 5v8l9 5 9-5z" /><path d="m3 8 9 5 9-5M12 13v8" />
  </svg>
)
export const IconUser = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
  </svg>
)
export const IconDownload = ({ s = 20, className }: P) => (
  <svg {...base(s)} className={className}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
  </svg>
)
