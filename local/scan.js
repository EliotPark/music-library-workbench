import { createHash } from 'node:crypto';
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { readAudioMetadata } from './audio-metadata.js';

const formats = new Map([
  ['.aac', 'AAC'], ['.aif', 'AIFF'], ['.aifc', 'AIFF'], ['.aiff', 'AIFF'],
  ['.alac', 'ALAC'], ['.caf', 'CAF'], ['.flac', 'FLAC'], ['.m4a', 'M4A'],
  ['.mp3', 'MP3'], ['.ogg', 'OGG'], ['.opus', 'Opus'], ['.wav', 'WAV'],
  ['.wave', 'WAV'], ['.wma', 'WMA'],
]);
const packageExtensions = new Set(['.app', '.bundle', '.framework', '.plugin']);
const nameOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compareNames(left, right) {
  return nameOrder.compare(left, right) || (left < right ? -1 : Number(left > right));
}

function getFileId(absolutePath) {
  const hash = createHash('sha256').update(absolutePath).digest('hex');
  return `file:${hash.slice(0, 32)}`;
}

function stringValue(value) {
  return typeof value === 'string' ? value.replaceAll('\0', '').trim() || null : null;
}

function numberValue(value, minimum = 0) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum ? number : null;
}

function numberFirst(value) {
  if (typeof value === 'string') return numberValue(value.match(/^\d+/)?.[0], 1);
  return numberValue(value, 1);
}

function makeTrack({ absolutePath, relativePath, fileName, folderId, stats, format }, tags) {
  return {
    id: getFileId(absolutePath),
    absolutePath,
    relativePath,
    folderId,
    fileName,
    sizeBytes: stats.size,
    format,
    bitrateKbps: numberValue(tags.bitrateKbps, 1),
    sampleRateHz: numberValue(tags.sampleRateHz, 1),
    bitDepth: numberValue(tags.bitDepth, 1),
    createdAt: stats.birthtimeMs > 0 ? stats.birthtime.toISOString() : null,
    modifiedAt: stats.mtime.toISOString(),
    title: stringValue(tags.title) ?? path.parse(fileName).name,
    artist: stringValue(tags.artist),
    album: stringValue(tags.album),
    genre: stringValue(tags.genre),
    bpm: numberValue(tags.bpm, 1),
    key: stringValue(tags.key),
    comment: stringValue(tags.comment),
    durationSeconds: numberValue(tags.durationSeconds),
    dateAdded: null,
    year: numberFirst(tags.year),
    rating: numberValue(tags.rating),
    label: stringValue(tags.label),
    remixer: stringValue(tags.remixer),
    composer: stringValue(tags.composer),
    mixName: stringValue(tags.mixName),
    discNumber: numberFirst(tags.discNumber),
    trackNumber: numberFirst(tags.trackNumber),
  };
}

export async function scanLibrary(rootPath, { readMetadata = readAudioMetadata, previous } = {}) {
  if (typeof rootPath !== 'string' || !rootPath.trim()) throw new TypeError('Enter a folder path.');
  const requestedPath = path.resolve(rootPath);
  const root = await realpath(requestedPath).catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      throw new Error(`Folder does not exist: ${requestedPath}`);
    }
    throw error;
  });
  if (!(await lstat(root)).isDirectory()) throw new Error(`Select a folder: ${requestedPath}`);

  const folders = [{ id: '.', path: '.', parentId: null }];
  const files = [];
  const warnings = [];
  const cachedTracks = new Map(previous?.tracks.map(track => [track.absolutePath, track]));
  const previousWarnings = new Set(previous?.warnings);

  async function readFolder(folderId) {
    const absoluteFolder = path.join(root, folderId);
    let entries;
    try {
      if (await realpath(absoluteFolder) !== absoluteFolder) return;
      entries = await readdir(absoluteFolder, { withFileTypes: true });
    } catch (error) {
      if (folderId === '.') throw error;
      warnings.push(`Cannot read folder: ${folderId} (${error.code ?? 'read error'}).`);
      return;
    }

    entries.sort((left, right) => compareNames(left.name, right.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'music-library-workbench') continue;
      const relativePath = path.join(folderId, entry.name);
      if (entry.isDirectory()) {
        if (packageExtensions.has(path.extname(entry.name).toLowerCase())) continue;
        folders.push({ id: relativePath, path: relativePath, parentId: folderId });
        await readFolder(relativePath);
      } else if (entry.isFile()) {
        const format = formats.get(path.extname(entry.name).toLowerCase());
        if (!format) continue;
        files.push({ absolutePath: path.join(root, relativePath), relativePath, folderId, fileName: entry.name, format });
      }
    }
  }

  await readFolder('.');
  files.sort((left, right) => compareNames(left.relativePath, right.relativePath));
  const tracks = new Array(files.length);
  let nextIndex = 0;

  async function readFiles() {
    while (nextIndex < files.length) {
      const index = nextIndex++;
      const file = files[index];
      let stats;
      try {
        stats = await lstat(file.absolutePath);
        if (!stats.isFile() || await realpath(file.absolutePath) !== file.absolutePath) continue;
      } catch (error) {
        warnings.push(`Cannot read file: ${file.relativePath} (${error.code ?? 'read error'}).`);
        continue;
      }

      const cached = cachedTracks.get(file.absolutePath);
      const tagWarning = `Cannot read audio tags: ${file.relativePath}.`;
      const createdAt = stats.birthtimeMs > 0 ? stats.birthtime.toISOString() : null;
      if (cached && cached.sizeBytes === stats.size && cached.modifiedAt === stats.mtime.toISOString() &&
          cached.createdAt === createdAt && !previousWarnings.has(tagWarning)) {
        tracks[index] = cached;
        continue;
      }
      let tags = {};
      try {
        tags = await readMetadata(file.absolutePath) ?? {};
      } catch {
        warnings.push(tagWarning);
      }
      tracks[index] = makeTrack({ ...file, stats }, tags);
    }
  }

  await Promise.all(Array.from({ length: Math.min(6, files.length) }, readFiles));
  return {
    schemaVersion: 1,
    scannedAt: new Date().toISOString(),
    folders,
    tracks: tracks.filter(Boolean),
    playlists: [],
    warnings: warnings.sort(compareNames),
  };
}
