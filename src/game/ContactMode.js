// Which batting contact runs (P2, P3A): legacy (the default: the sim decides contact and nothing else runs), shadow
// (BatContact predicts every shot's contact and records it next to the legacy result; nothing changes) or sync
// (shadow, with the swing drawn by the calibrated aim so the bat meets the ball as the sim says, and the guards held
// off round a predicted contact outside their window; the sim, its outcomes and the ball are still legacy's). See
// ContactShadow.js and ContactAim.js.
export const CONTACT_MODES = ['legacy', 'shadow', 'sync'];

/** The mode from a URL query string (location.search in the browser): ?batcontact=shadow|sync; ?debug=batcontact is shadow. */
export function contactMode(search = typeof location !== 'undefined' ? location.search : '') {
  try {
    const q = new URLSearchParams(search), m = q.get('batcontact');
    if (m === 'shadow' || m === 'sync') return m;
    if (q.get('debug') === 'batcontact') return 'shadow';
  } catch { /* no query */ }
  return 'legacy';
}
