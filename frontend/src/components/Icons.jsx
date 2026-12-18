/* Small inline SVG icons (decorative: always aria-hidden). */
const base = {
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  'aria-hidden': true,
  focusable: false,
};
const stroke = { stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' };

export const CodeIcon = () => (
  <svg {...base}><path d="M5 3L2 8L5 13" {...stroke} strokeWidth="2" /><path d="M11 3L14 8L11 13" {...stroke} strokeWidth="2" /></svg>
);
export const ReviewIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="6" {...stroke} strokeWidth="2" /><path d="M8 5V9" {...stroke} strokeWidth="2" /><circle cx="8" cy="11" r="0.5" fill="currentColor" /></svg>
);
export const SparkleIcon = () => (
  <svg {...base}><path d="M8 2L10 6L14 7L11 10L12 14L8 12L4 14L5 10L2 7L6 6L8 2Z" fill="currentColor" /></svg>
);
export const CopyIcon = () => (
  <svg {...base}><rect x="5" y="5" width="9" height="9" rx="1.5" {...stroke} /><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" {...stroke} /></svg>
);
export const CheckIcon = () => (
  <svg {...base}><path d="M3 8.5L6.5 12L13 4.5" {...stroke} strokeWidth="2" /></svg>
);
export const TrashIcon = () => (
  <svg {...base}><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L12 4" {...stroke} /></svg>
);
export const ExpandIcon = () => (
  <svg {...base}><path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" {...stroke} /></svg>
);
export const CollapseIcon = () => (
  <svg {...base}><path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" {...stroke} /></svg>
);
export const DownloadIcon = () => (
  <svg {...base}><path d="M8 2v8M4.5 7L8 10.5 11.5 7M2.5 13.5h11" {...stroke} /></svg>
);
export const StopIcon = () => (
  <svg {...base}><rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" /></svg>
);
export const AlertIcon = () => (
  <svg {...base}><path d="M8 2L14.5 13.5h-13L8 2Z" {...stroke} /><path d="M8 6.5v3" {...stroke} /><circle cx="8" cy="11.5" r="0.6" fill="currentColor" /></svg>
);
export const ShieldIcon = () => (
  <svg {...base}><path d="M8 1.8L13 3.6v4.1c0 3-2.1 5.4-5 6.5-2.9-1.1-5-3.5-5-6.5V3.6L8 1.8Z" {...stroke} /></svg>
);
export const EmptyStateIcon = () => (
  <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
    <circle cx="32" cy="32" r="24" stroke="currentColor" strokeWidth="2" opacity="0.3" />
    <path d="M20 32L28 40L44 24" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" opacity="0.3" />
  </svg>
);
export const ChevronIcon = () => (
  <svg {...base} className="chevron"><path d="M6 4l4 4-4 4" {...stroke} /></svg>
);
export const TargetIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="5.5" {...stroke} /><circle cx="8" cy="8" r="1.5" fill="currentColor" /></svg>
);
export const InfoIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="6" {...stroke} /><path d="M8 7.2v3.6" {...stroke} /><circle cx="8" cy="5" r="0.6" fill="currentColor" /></svg>
);
export const ListIcon = () => (
  <svg {...base}><path d="M5.5 4h8M5.5 8h8M5.5 12h8" {...stroke} /><circle cx="2.5" cy="4" r="0.8" fill="currentColor" /><circle cx="2.5" cy="8" r="0.8" fill="currentColor" /><circle cx="2.5" cy="12" r="0.8" fill="currentColor" /></svg>
);
export const DocIcon = () => (
  <svg {...base}><path d="M4 1.8h5.5L12.5 5v9.2H4V1.8Z" {...stroke} /><path d="M6 8h4.5M6 10.5h4.5" {...stroke} /></svg>
);
