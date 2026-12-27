const paths: Record<string, string> = {
  play: '<path fill="currentColor" stroke="none" d="M6 3v18l15-9z"/>',
  pause: '<path fill="currentColor" stroke="none" d="M5 4h5v16H5zm9 0h5v16h-5z"/>',
  restart: '<path d="M4 5v14M20 5 8 12l12 7z"/>',
  folder: '<path d="M3 18V5a1 1 0 0 1 1-1h5l3 3h8v3M3 19h16l3-8H6z"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  speaker: '<path d="M3 9h4l5-5v16l-5-5H3zm13-2q5 5 0 10m3-13q8 8 0 16"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  risk: '<path d="M5 4h14v16H5zM12 8v5m0 3h.1"/>',
  time: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  swap: '<path d="M3 6h4l10 12h4m-3-3 3 3-3 3M3 18h4l3-4m4-4 3-4h4m-3-3 3 3-3 3"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  mic: '<path d="M5 11a7 7 0 0 0 14 0M12 18v3"/><rect x="9" y="2" width="6" height="12" rx="3"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M7 12h10"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
};
export const icon = (name: string) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" width="18" height="18">' +
  (paths[name] ?? '') +
  '</svg>';
