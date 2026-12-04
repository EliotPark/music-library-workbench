import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, extname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { applyMetadata, numericFields, rekordboxFields, restoreEdits as mergeEdits } from '../src/library.js';

const read = promisify(execFile);
const script = fileURLToPath(new URL('./read-rekordbox.py', import.meta.url));

export async function readRekordbox(filename) {
  const { stdout } = await read('python3', [script, filename], { maxBuffer: 256 * 1024 * 1024 })
    .catch(error => {
      if (error.code === 'ENOENT') throw new Error('Install Python 3 to read a Rekordbox XML file.');
      throw new Error(error.stderr?.trim() || 'Cannot read Rekordbox XML.');
    });
  return JSON.parse(stdout);
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function macPath(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('file:')) return null;
  try {
    const path = normalize(fileURLToPath(uri));
    return isAbsolute(path) ? path : null;
  } catch {
    return null;
  }
}

function systemPath(path) {
  if (process.platform !== 'darwin') return path;
  const volumePath = path.replace(/^\/System\/Volumes\/Data(?=\/|$)/, '') || '/';
  return volumePath.replace(/^\/(var|tmp|etc)(?=\/|$)/, '/private/$1');
}

function insideRoot(path) {
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

function lookupPaths(tracks) {
  const paths = new Map();
  const normalized = new Map();
  for (const track of tracks) {
    if (!track.absolutePath) continue;
    const path = normalize(track.absolutePath);
    paths.set(path, track);
    const canonical = systemPath(path).normalize('NFC');
    normalized.set(canonical, normalized.has(canonical) ? null : track);
  }
  return path => {
    const normalizedPath = normalize(path);
    return paths.get(normalizedPath) ?? normalized.get(systemPath(normalizedPath).normalize('NFC')) ?? null;
  };
}

function importFields({ attributes, tempo, positionMarks }) {
  const result = {};
  for (const [name, key] of Object.entries(rekordboxFields)) {
    const raw = attributes[name];
    if (raw == null || raw === '') continue;
    if (numericFields.has(key)) {
      const value = Number(raw.replace(',', '.'));
      if (!Number.isFinite(value) || value < 0) continue;
      result[key] = key === 'rating' ? Math.min(5, Math.round(value / 51)) : value;
    } else {
      result[key] = raw;
    }
  }
  if (attributes.TrackID) result.rekordboxId = attributes.TrackID;
  if (attributes.Kind) result.rekordboxKind = attributes.Kind;
  if (result.modifiedAt) result.rekordboxModifiedAt = result.modifiedAt;
  if (result.sizeBytes != null) result.rekordboxSizeBytes = result.sizeBytes;
  if (tempo.length) result.tempo = tempo;
  if (positionMarks.length) result.positionMarks = positionMarks;
  return result;
}

export function mergeRekordbox(scanned, exported, rootPath, selectedPath = rootPath) {
  const tracks = scanned.tracks.map(track => ({ ...track }));
  const warnings = [...scanned.warnings];
  const lookupPath = lookupPaths(tracks);
  const rootAlias = systemPath(selectedPath);
  const scannedPath = (path) => {
    const direct = lookupPath(path);
    if (direct || rootAlias === rootPath) return direct;
    const fromAlias = relative(rootAlias, systemPath(path));
    return insideRoot(fromAlias) ? lookupPath(join(rootPath, fromAlias)) : null;
  };
  const seenPaths = new Map();
  const byId = new Map();
  let unavailable = 0;
  let invalidLocations = 0;
  for (const row of exported.tracks) {
    const { Location, TrackID } = row.attributes;
    const path = macPath(Location);
    if (!path) {
      invalidLocations++;
      continue;
    }
    const metadata = importFields(row);
    let track = scannedPath(path) ?? seenPaths.get(path);
    if (!track) {
      const fromAlias = relative(rootAlias, systemPath(path));
      const relativePath = insideRoot(fromAlias) ? fromAlias : relative(systemPath(rootPath), systemPath(path));
      const inside = insideRoot(relativePath);
      track = {
        id: 'rb-track:' + hash(path),
        absolutePath: path,
        relativePath: inside ? relativePath : null,
        folderId: null,
        fileName: basename(path),
        fileStatus: inside ? 'not-scanned' : 'outside-root',
      };
      applyMetadata(track, metadata);
      track.format ??= extname(path).slice(1).toUpperCase() || null;
      track.title ||= basename(path, extname(path));
      tracks.push(track);
      unavailable++;
    } else if (!seenPaths.has(path)) {
      applyMetadata(track, metadata);
    }
    seenPaths.set(path, track);
    if (TrackID) byId.set(TrackID, track);
  }

  const names = new Map();
  let invalidReferences = 0;
  const playlists = exported.playlists.map(item => {
    const key = JSON.stringify([...item.folderPath, item.name]);
    const count = names.get(key) ?? 0;
    names.set(key, count + 1);
    const trackIds = [];
    for (const ref of item.keys) {
      const path = item.keyType === '1' ? macPath(ref) : null;
      const track = path ? seenPaths.get(path) ?? scannedPath(path) : (item.keyType === '0' ? byId.get(ref) : null);
      if (track) trackIds.push(track.id);
      else invalidReferences++;
    }
    return {
      id: 'rb-playlist:' + hash(JSON.stringify([key, count])),
      name: item.name, folderPath: item.folderPath, trackIds,
    };
  });
  if (unavailable) warnings.push(`${unavailable} Rekordbox tracks have no match in the Finder scan.`);
  if (invalidLocations) warnings.push(`${invalidLocations} Rekordbox entries have no supported Mac file location.`);
  if (invalidReferences) warnings.push(`${invalidReferences} playlist entries have no matching track.`);
  return { ...scanned, tracks, playlists, warnings };
}

export function restoreEdits(fresh, previous, options) {
  return mergeEdits(fresh, previous, { ...options, matchPaths: lookupPaths });
}
