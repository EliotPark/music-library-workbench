const DB_NAME = 'music-library-workbench';
const STORE_NAME = 'workspaces';
const fields = {
  Name: 'title', Artist: 'artist', Composer: 'composer', Album: 'album',
  Grouping: 'grouping', Genre: 'genre', Kind: 'format', Size: 'sizeBytes',
  TotalTime: 'durationSeconds', DiscNumber: 'discNumber', TrackNumber: 'trackNumber',
  Year: 'year', AverageBpm: 'bpm', DateModified: 'modifiedAt', DateAdded: 'dateAdded',
  BitRate: 'bitrateKbps', SampleRate: 'sampleRateHz', Comments: 'comment',
  PlayCount: 'playCount', LastPlayed: 'lastPlayed', Rating: 'rating',
  Remixer: 'remixer', Tonality: 'key', Label: 'label', Mix: 'mixName', Colour: 'color',
};
export const rekordboxFields = Object.freeze(fields);
export const numericFields = new Set([
  'sizeBytes', 'durationSeconds', 'discNumber', 'trackNumber', 'year', 'bpm',
  'bitrateKbps', 'sampleRateHz', 'playCount', 'rating',
]);
const dateFields = new Set(['modifiedAt', 'dateAdded', 'lastPlayed']);
const xmlChildren = {
  TEMPO: ['Inizio', 'Bpm', 'Metro', 'Battito'],
  POSITION_MARK: ['Name', 'Type', 'Start', 'End', 'Num', 'Red', 'Green', 'Blue'],
};
const finderFields = new Set(['sizeBytes', 'modifiedAt', 'format']);

export function applyMetadata(track, metadata) {
  for (const [field, value] of Object.entries(metadata)) {
    if (finderFields.has(field) && track[field] != null) continue;
    if (['bpm', 'durationSeconds', 'sampleRateHz', 'bitrateKbps'].includes(field) &&
        value === 0 && track[field] > 0) continue;
    track[field] = value;
  }
}

export function restoreEdits(fresh, previous, { keepRekordboxMetadata = false, matchPaths } = {}) {
  const tracks = fresh.tracks.map(track => ({ ...track }));
  const tracksById = new Map(tracks.map(track => [track.id, track]));
  const tracksByPath = new Map(tracks.filter(track => track.absolutePath).map(track => [track.absolutePath, track]));
  const lookupPath = matchPaths ? matchPaths(tracks) : path => tracksByPath.get(path);
  const oldTracks = new Map(previous.tracks.map(track => [track.id, track]));
  const folders = new Set(fresh.folders.map(folder => folder.id));
  const carried = new Map();
  const warnings = [...fresh.warnings];
  const findMatch = old => tracksById.get(old.id) ??
    (old.absolutePath ? lookupPath(old.absolutePath) : null);
  if (keepRekordboxMetadata) {
    const keys = [...Object.values(rekordboxFields), 'tempo', 'positionMarks',
      'rekordboxId', 'rekordboxKind', 'rekordboxModifiedAt', 'rekordboxSizeBytes'];
    for (const old of previous.tracks) {
      if (!old.rekordboxId) continue;
      const match = findMatch(old);
      if (!match) continue;
      applyMetadata(match, Object.fromEntries(keys.filter(key => old[key] != null).map(key => [key, old[key]])));
    }
  }
  function resolveOld(id, keepMissing) {
    const old = oldTracks.get(id);
    const match = old ? findMatch(old) : null;
    if (match) return match;
    if (!old || !keepMissing) return null;
    if (!carried.has(id)) {
      carried.set(id, { ...old, folderId: null, fileStatus: 'not-scanned' });
    }
    return carried.get(id);
  }

  const playlists = previous.playlists.map(item => ({
    ...item, trackIds: item.trackIds.map(id => resolveOld(id, true).id),
  }));
  const savedIds = new Set(playlists.map(item => item.id));
  playlists.push(...fresh.playlists.filter(item => !savedIds.has(item.id)));
  const movePlans = (previous.movePlans ?? []).flatMap(plan => {
    const track = resolveOld(plan.trackId, false);
    return track?.folderId != null && track.folderId !== plan.folderId && folders.has(plan.folderId)
      ? [{ trackId: track.id, folderId: plan.folderId }] : [];
  });
  if (carried.size) warnings.push(`${carried.size} saved playlist tracks have no match in the new scan.`);
  return { ...fresh, tracks: [...tracks, ...carried.values()], playlists, movePlans, warnings };
}

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storage(mode, operation) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = operation(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () => reject(transaction.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

export function loadLibrary() {
  return storage('readonly', store => store.get('library')).then(value => value ?? null);
}

export function saveLibrary(library) {
  return storage('readwrite', store => store.put(library, 'library'));
}

function invalid(reason) {
  throw new Error(`Invalid library file. ${reason}`);
}

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  return typeof value === 'string' && value.length > 0;
}

function strings(values) {
  return Array.isArray(values) && values.every(value => typeof value === 'string');
}

function ids(items, reason) {
  const result = new Set();
  for (const item of items) {
    if (!record(item) || !text(item.id) || result.has(item.id)) invalid(reason);
    result.add(item.id);
  }
  return result;
}

export function parseLibrary(input) {
  let library;
  try {
    library = JSON.parse(input);
  } catch {
    invalid('Use a library JSON file.');
  }
  if (!record(library) || library.schemaVersion !== 1 || !text(library.scannedAt) ||
      !Array.isArray(library.folders) || !Array.isArray(library.tracks) ||
      !Array.isArray(library.playlists)) invalid('Use a version 1 library.');
  const folderIds = ids(library.folders, 'Folder IDs must be unique.');
  const trackIds = ids(library.tracks, 'Track IDs must be unique.');
  ids(library.playlists, 'Playlist IDs must be unique.');
  const folderParents = new Map();
  for (const folder of library.folders) {
    if (!text(folder.path) || (folder.id === '.' ? folder.parentId !== null : !folderIds.has(folder.parentId))) {
      invalid('A folder or its parent is invalid.');
    }
    folderParents.set(folder.id, folder.parentId);
  }
  if (!folderIds.has('.')) invalid('The root folder is missing.');
  const visitedFolders = new Set(['.']);
  for (const { id } of library.folders) {
    let parent = id;
    const chain = new Set();
    while (!visitedFolders.has(parent)) {
      if (chain.has(parent)) invalid('A folder points to itself.');
      chain.add(parent);
      parent = folderParents.get(parent);
    }
    for (const item of chain) visitedFolders.add(item);
  }
  const stringFields = [...Object.values(fields).filter(key => !numericFields.has(key)),
    'fileName', 'absolutePath', 'relativePath', 'createdAt', 'fileStatus', 'rekordboxId',
    'rekordboxKind', 'rekordboxModifiedAt'];
  for (const track of library.tracks) {
    if (!text(track.fileName) || (track.folderId !== null && !folderIds.has(track.folderId))) {
      invalid('A track filename or folder is invalid.');
    }
    for (const key of [...numericFields, 'bitDepth', 'rekordboxSizeBytes']) {
      if (track[key] != null && (!Number.isFinite(track[key]) || track[key] < 0)) {
        invalid('A track contains an invalid number.');
      }
    }
    for (const key of stringFields) {
      if (track[key] != null && typeof track[key] !== 'string') {
        invalid('A track contains invalid text.');
      }
    }
    for (const key of ['tempo', 'positionMarks']) {
      if (track[key] != null && (!Array.isArray(track[key]) || !track[key].every(record))) {
        invalid('A track contains invalid cue or beat-grid data.');
      }
    }
  }
  for (const playlist of library.playlists) {
    if (!text(playlist.name) || !strings(playlist.folderPath) || !strings(playlist.trackIds) ||
        playlist.trackIds.some(id => !trackIds.has(id))) invalid('A playlist refers to an invalid track.');
  }
  if (library.movePlans != null && (!Array.isArray(library.movePlans) ||
      library.movePlans.some(plan => !record(plan) || !trackIds.has(plan.trackId) ||
        !folderIds.has(plan.folderId)))) invalid('A folder plan is invalid.');
  if (library.warnings != null && !strings(library.warnings)) invalid('A scan message is invalid.');
  library.warnings ??= [];
  return library;
}

function xmlAttribute(value) {
  const replacements = {
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
    '\t': '&#9;', '\r': '&#13;', '\n': '&#10;',
  };
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[&<>"'\t\r\n]/g, character => replacements[character]);
}

function attributes(values) {
  return Object.entries(values).filter(([, value]) => value != null && value !== '')
    .map(([key, value]) => ` ${key}="${xmlAttribute(value)}"`).join('');
}

function findPlaylist(library, playlistId) {
  const playlist = library.playlists.find(item => item.id === playlistId);
  if (!playlist) throw new Error('Select a playlist to export.');
  const lookup = new Map(library.tracks.map(track => [track.id, track]));
  const tracks = playlist.trackIds.map(id => lookup.get(id));
  if (tracks.some(track => !track?.absolutePath?.startsWith('/'))) {
    throw new Error('A track has no Mac file path. Scan the folder before you export.');
  }
  return { playlist, tracks };
}

function fileUri(filePath) {
  return 'file://localhost' + filePath.split('/').map(encodeURIComponent).join('/');
}

function rekordboxValue(field, value) {
  if (value == null) return null;
  if (field === 'rating') return Math.max(0, Math.min(5, Math.round(value))) * 51;
  if (field === 'durationSeconds') return Math.round(value);
  if (dateFields.has(field)) return value.slice(0, 10);
  return value;
}

function trackXml(track, id) {
  const trackAttrs = { TrackID: id };
  for (const [attribute, field] of Object.entries(fields)) {
    const value = field === 'format' ? track.rekordboxKind ?? track.format
      : field === 'modifiedAt' ? track.rekordboxModifiedAt ?? track.modifiedAt : track[field];
    trackAttrs[attribute] = rekordboxValue(field, value);
  }
  trackAttrs.Location = fileUri(track.absolutePath);
  const children = [['TEMPO', track.tempo], ['POSITION_MARK', track.positionMarks]]
    .flatMap(([tag, rows]) => (rows ?? []).map(row => {
      const values = Object.fromEntries(xmlChildren[tag].map(key => [key, row[key]]));
      return `      <${tag}${attributes(values)}/>`;
    }));
  const start = `    <TRACK${attributes(trackAttrs)}`;
  return children.length ? [start + '>', ...children, '    </TRACK>'].join('\n') : start + '/>';
}

export function exportRekordboxXml(library, playlistId) {
  const { playlist, tracks } = findPlaylist(library, playlistId);
  const entries = new Map();
  for (const track of tracks) {
    if (!entries.has(track.id)) entries.set(track.id, { track, key: entries.size + 1 });
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<DJ_PLAYLISTS Version="1.0.0">',
    '  <PRODUCT Name="Music Library Workbench" Version="1.0.0" Company="Music Library Workbench"/>',
    `  <COLLECTION Entries="${entries.size}">`,
    ...Array.from(entries.values(), ({ track, key }) => trackXml(track, key)),
    '  </COLLECTION>',
    '  <PLAYLISTS>',
    '    <NODE Type="0" Name="ROOT" Count="1">',
    `      <NODE Type="1" Name="${xmlAttribute(playlist.name)}" KeyType="0" Entries="${tracks.length}">`,
    ...tracks.map(track => `        <TRACK Key="${entries.get(track.id).key}"/>`),
    '      </NODE>',
    '    </NODE>',
    '  </PLAYLISTS>',
    '</DJ_PLAYLISTS>',
    '',
  ].join('\n');
}

export function exportM3u8(library, playlistId) {
  const { tracks } = findPlaylist(library, playlistId);
  if (tracks.some(track => /[\r\n]/.test(track.absolutePath))) {
    throw new Error('A filename has a line break. Export a Rekordbox XML file.');
  }
  return ['#EXTM3U', ...tracks.map(track => track.absolutePath), ''].join('\n');
}
