const icons = {
  logo: '<path d="M3 7v10m5-13v16m5-11v6m5-12v18m4-14v10"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  playlist: '<path d="M4 6h16M4 11h16M4 16h10m5 0v5m-2.5-2.5h5"/>',
  library: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16m-11 0v11"/>',
  import: '<path d="M12 3v12m-4-4 4 4 4-4M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4"/>',
  export: '<path d="M12 16V4m-4 4 4-4 4 4M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  columns: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M9 5v14m6-14v14"/>',
  grip: '<path stroke-width="3" d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/>',
  more: '<path stroke-width="3" d="M5 12h.01M12 12h.01M19 12h.01"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
  drive: '<path d="M6 7h12l3 7v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4Zm-3 7h18m-14 2.5h.01"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const numberFormat = new Intl.NumberFormat('en-US');
export const count = (value) => numberFormat.format(value);
export const labelCount = (value, singular) => `${count(value)} ${singular}${value === 1 ? '' : 's'}`;

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
  return Number.isNaN(date.valueOf()) ? value : dateFormat.format(date);
}

function formatDuration(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const seconds = Math.floor(Number(value));
  const parts = [String(Math.floor(seconds / 60) % 60), String(seconds % 60).padStart(2, '0')];
  if (seconds >= 3600) parts.unshift(String(Math.floor(seconds / 3600)));
  return parts.join(':');
}

function formatSize(value) {
  if (value == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(Math.max(Math.floor(Math.log10(Math.max(value, 1)) / 3), 0), units.length - 1);
  return `${(value / 1000 ** unit).toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

const formatBpm = (value) => value == null ? '—' : Number(value).toFixed(2);
const formatRating = (value) => value == null || value === 0 ? '—' : `${value} / 5`;

export const columns = [
  { key: 'title', label: 'Title', width: 224, visible: true },
  { key: 'artist', label: 'Artist', width: 150, visible: true },
  { key: 'bpm', label: 'BPM', width: 74, num: true, format: formatBpm, visible: true },
  { key: 'key', label: 'Key', width: 57, num: true, visible: true },
  { key: 'genre', label: 'Genre', width: 111, visible: true },
  { key: 'durationSeconds', label: 'Time', width: 62, num: true, format: formatDuration, visible: true },
  { key: 'dateAdded', label: 'Date added', width: 116, format: formatDate, visible: true },
  { key: 'sizeBytes', label: 'File size', width: 83, num: true, format: formatSize, visible: true },
  { key: 'folderId', label: 'Finder folder', width: 127, format: (value) => value === '.' ? 'Music root' : value, visible: true },
  { key: 'fileName', label: 'File name', width: 230, visible: true },
  { key: 'playlists', label: 'Playlists', width: 176 },
  { key: 'album', label: 'Album', width: 169 },
  { key: 'label', label: 'Label', width: 151 },
  { key: 'rating', label: 'Rating', width: 81, num: true, format: formatRating },
  { key: 'year', label: 'Year', width: 68, num: true },
  { key: 'comment', label: 'Comment', width: 218 },
  { key: 'format', label: 'Format', width: 83 },
  { key: 'bitrateKbps', label: 'Bit rate', width: 108, num: true, format: (value) => value == null ? '—' : `${value} kbps` },
  { key: 'sampleRateHz', label: 'Sample rate', width: 110, num: true, format: (value) => value == null ? '—' : `${value / 1000} kHz` },
  { key: 'createdAt', label: 'File created', width: 118, format: formatDate },
  { key: 'modifiedAt', label: 'File modified', width: 118, format: formatDate },
  { key: 'relativePath', label: 'Relative path', width: 242 },
  { key: 'absolutePath', label: 'Mac file path', width: 264 },
  { key: 'remixer', label: 'Remixer', width: 149 },
  { key: 'composer', label: 'Composer', width: 149 },
  { key: 'mixName', label: 'Mix name', width: 140 },
  { key: 'discNumber', label: 'Disc', width: 53, num: true },
  { key: 'trackNumber', label: 'Album track', width: 98, num: true },
  { key: 'grouping', label: 'Grouping', width: 149 },
  { key: 'playCount', label: 'Play count', width: 83, num: true },
  { key: 'lastPlayed', label: 'Last played', width: 118, format: formatDate },
  { key: 'color', label: 'Rekordbox color', width: 130 },
  { key: 'rekordboxKind', label: 'Rekordbox format', width: 135 },
  { key: 'rekordboxId', label: 'Rekordbox ID', width: 107 },
  { key: 'rekordboxModifiedAt', label: 'Rekordbox date modified', width: 167, format: formatDate },
  { key: 'rekordboxSizeBytes', label: 'Rekordbox file size', width: 130, num: true, format: formatSize },
  { key: 'bitDepth', label: 'Bit depth', width: 86, num: true },
  { key: 'fileStatus', label: 'File status', width: 120, format: (value) => ({ scanned: 'Scanned', 'not-scanned': 'Scan required', 'outside-root': 'Outside music root' })[value] ?? value },
];

export function formatColumn(column, value) {
  return (column.format ? column.format(value) : value) || (value === 0 ? '0' : '—');
}
