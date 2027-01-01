// Which batting contact runs (P2, P3A, P3B): legacy (the default: the sim decides contact and nothing else runs),
// shadow (BatContact predicts every shot's contact and records it next to the legacy result; nothing changes), sync
// (shadow, with the swing drawn by the calibrated aim so the bat meets the ball as the sim says, and the guards held
// off round a predicted contact outside their window; the sim, its outcomes and the ball are still legacy's) or
// physical (experimental: sync, with the swing worked out by the sim itself, PhysicalLaunch.js, and drawn from there,
// and a clean hit that passes its gate leaving the bat as BatImpact has it; every outcome, and every other launch,
// is still legacy's). See ContactShadow.js, ContactAim.js and PhysicalLaunch.js.
export const CONTACT_MODES = ['legacy', 'shadow', 'sync', 'physical'];

/** The mode from a URL query string (location.search in the browser): ?batcontact=shadow|sync|physical; ?debug=batcontact is shadow. */
export function contactMode(search = typeof location !== 'undefined' ? location.search : '') {
  try {
    const q = new URLSearchParams(search), m = q.get('batcontact');
    if (m === 'shadow' || m === 'sync' || m === 'physical') return m;
    if (q.get('debug') === 'batcontact') return 'shadow';
  } catch { /* no query */ }
  return 'legacy';
}
