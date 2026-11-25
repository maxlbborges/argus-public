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
    <path d="M3 9 12 4l9 5z" />
    <path d="M5 11v7M9.7 11v7M14.3 11v7M19 11v7" />
    <path d="M3 20h18M4 9.5h16" />
  </svg>
);
export const IconOps = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="6.5" />
    <path d="M8.5 15.5 12 8l3.5 7.5" />
  </svg>
);
export const IconAgent = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M5 13c0-5 3-9 8-9 4 0 6 3 6 7v4l-3 1v4H9v-3l-4-1z" />
    <path d="M13 9v5h6M13 4c2-2 6-2 8 0" />
  </svg>
);
export const IconSkill = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M9 3h6M10 3v3c-3 1-4 4-4 7 0 4 3 7 6 8 3-1 6-4 6-8 0-3-1-6-4-7V3" />
    <path d="M10 7C7 7 6 9 6.5 11M14 7c3 0 4 2 3.5 4M8 13h8" />
  </svg>
);
export const IconLog = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M6 4h11a2 2 0 0 1 0 4H6a2 2 0 0 1 0-4z" />
    <path d="M6 8v10a2 2 0 0 0 2 2h11a2 2 0 0 1-2-2V8" />
    <path d="M9 11h6M9 14h6M9 17h4" />
  </svg>
);
export const IconSystem = ({ size, ...p }: P) => (
  <svg {...base(size)} {...p}>
    <path d="M3 9h13l5-2v3c-2 1-4 1.5-6 1.5L13 15H9l-1-3.5C6 11 4 10.5 3 9z" />
    <path d="M9 15l-2 5h10l-2-5M5 4l2 2M9 2v3M13 4l-2 2" />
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
