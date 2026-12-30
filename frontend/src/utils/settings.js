const KEY_DWELL_MS = "voxen_dwell_ms";
const DEFAULT_DWELL_MS = 1500;

export function getDwellMs() {
  const v = parseInt(localStorage.getItem(KEY_DWELL_MS));
  return isNaN(v) ? DEFAULT_DWELL_MS : v;
}
