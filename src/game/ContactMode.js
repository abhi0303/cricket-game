// Which batting contact runs (P2): legacy (the default: the sim decides contact and nothing else runs), shadow (BatContact
// predicts every shot's contact and records it next to the legacy result; nothing changes) or sync (shadow, and the
// guards are held off round a predicted contact that falls outside their window). See ContactShadow.js.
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
