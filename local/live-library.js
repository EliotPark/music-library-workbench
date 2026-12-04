import { createHash } from 'node:crypto';
import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { parseLibrary } from '../src/library.js';
import { scanLibrary } from './scan.js';

export function liveLibrary(root) {
  let previous;
  let snapshot;
  let pending;
  let watcher;
  let changedAt = 0;
  let checkedAt = 0;

  function startWatching() {
    if (watcher) return;
    try {
      watcher = watch(root, { recursive: true, persistent: false }, (_event, filename) => {
        if (!filename || filename.split(sep).every(part => !part.startsWith('.') && part !== 'music-library-workbench')) {
          changedAt = Date.now();
        }
      });
      watcher.on('error', () => {
        watcher.close();
        watcher = null;
      });
    } catch {
      // Periodic scans also cover systems without recursive file watching.
    }
  }

  async function scan() {
    startWatching();
    if (!previous) {
      const cachePath = join(root, '.music-library-data', 'finder-library-current.json');
      previous = await readFile(cachePath, 'utf8').then(parseLibrary).catch(() => null);
      if (previous?.playlists.length || previous?.tracks.some(track => track.rekordboxId)) previous = null;
    }
    const fresh = await scanLibrary(root, { previous });
    previous = fresh;
    const hash = createHash('sha256').update(JSON.stringify({ ...fresh, scannedAt: undefined })).digest('hex');
    const tag = `"${hash}"`;
    if (tag !== snapshot?.tag) snapshot = { tag, body: JSON.stringify(fresh) };
    checkedAt = Date.now();
    return snapshot;
  }

  return function readSnapshot() {
    if (pending) return pending;
    const now = Date.now();
    const checkInterval = watcher ? 45_000 : 10_000;
    if (snapshot && now - checkedAt < checkInterval && (!changedAt || now - changedAt < 750)) return snapshot;

    changedAt = 0;
    pending = scan().catch(error => {
      changedAt = Date.now();
      throw error;
    }).finally(() => { pending = null; });
    return pending;
  };
}
