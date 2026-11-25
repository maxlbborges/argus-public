import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

const base = (size = 18): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'square',
  strokeLinejoin: 'miter',
});

export const IconCommand = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 2 21 7v10l-9 5-9-5V7z" />
    <path d="M12 8 16 10.5v4L12 17l-4-2.5v-4z" />
  </svg>
);
export const IconOps = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 4h7v7H3zM14 4h7v4h-7zM14 11h7v9h-7zM3 14h7v6H3z" />
  </svg>
);
export const IconAgent = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 3 19 6v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" />
    <path d="M9 11h6M12 8v6" />
  </svg>
);
export const IconSkill = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M7 3h10l4 4v10l-4 4H7l-4-4V7z" />
    <path d="M9 9h6v6H9zM12 3v6M12 15v6M3 12h6M15 12h6" />
  </svg>
);
export const IconLog = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 5h16M4 10h10M4 15h16M4 20h8" />
  </svg>
);
export const IconSystem = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
  </svg>
);
export const IconPlus = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IconSearch = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8" />
  </svg>
);
export const IconRefresh = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4" />
  </svg>
);
export const IconClose = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const IconGit = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="6" cy="6" r="2" />
    <circle cx="6" cy="18" r="2" />
    <circle cx="18" cy="9" r="2" />
    <path d="M6 8v8M18 11c0 4-6 3-11 6" />
  </svg>
);
export const IconFolder = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 6h6l2 2h10v11H3z" />
  </svg>
);
export const IconCheck = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="m5 12 4.5 4.5L19 7" />
  </svg>
);
export const IconTrash = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </svg>
);
export const IconArrow = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);
export const IconEye = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
export const IconLink = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M10 14 21 3M14 3h7v7M19 14v7H3V5h7" />
  </svg>
);
