import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { exportM3u8, exportRekordboxXml, parseLibrary } from '../src/library.js';
import { mergeRekordbox, readRekordbox, restoreEdits } from '../local/rekordbox.js';
import { sheetRequests, sheetTables } from '../local/sheets.js';

const scan = {
  schemaVersion: 1, scannedAt: '2026-12-02T12:00:00Z',
  folders: [{ id: '.', path: '.', parentId: null }, { id: 'House', path: 'House', parentId: '.' }],
  tracks: [
    { id: 'a', fileName: 'Café & Dust.aiff', absolutePath: '/Music/House/Cafe\u0301 & Dust.aiff',
      relativePath: 'House/Cafe\u0301 & Dust.aiff', folderId: 'House', sizeBytes: 8000,
      title: 'Finder title', format: 'AIFF', modifiedAt: '2025-01-22T13:25:00Z' },
    { id: 'b', fileName: 'Evening.mp3', absolutePath: '/Music/Evening.mp3',
      relativePath: 'Evening.mp3', folderId: '.', sizeBytes: 1000, title: 'Evening' },
  ],
  playlists: [],
  warnings: [],
};

const exported = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
    <COLLECTION Entries="3">
        <TRACK TrackID="12" Location="file://localhost/Music/House/Caf%C3%A9%20%26%20Dust.aiff"
            Name="Café &amp; Dust" Size="12" AverageBpm="127,5" Rating="204" Tonality="Am"
            DateAdded="2021-11-04" Kind="AIFF File" Comments="Two &lt; three">
            <TEMPO Inizio="0.074" Bpm="127.5" Metro="4/4" Battito="1"/>
            <POSITION_MARK Name="Cue" Type="0" Start="0.074" Num="0"/>
        </TRACK>
        <TRACK TrackID="7" Name="Evening" Location="file:///Music/Evening.mp3"/>
        <TRACK TrackID="3" Name="Elsewhere" Location="file:///Volumes/Archive/Elsewhere.mp3"/>
    </COLLECTION>
    <PLAYLISTS>
      <NODE Type="0" Name="ROOT">
        <NODE Type="0" Name="Sets">
          <NODE Type="1" Name="002 &amp; late" KeyType="0"><TRACK Key="7"/><TRACK Key="12"/><TRACK Key="3"/></NODE>
        </NODE>
        <NODE Type="1" Name="Location keys" KeyType="1"><TRACK Key="file:///Music/Evening.mp3"/></NODE>
      </NODE>
    </PLAYLISTS>
</DJ_PLAYLISTS>`;

async function readXml(source) {
  const directory = await mkdtemp(join(tmpdir(), 'mlw-xml-'));
  try {
    const file = join(directory, 'collection.xml');
    await writeFile(file, source);
    return await readRekordbox(file);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

test('merge Finder facts and Rekordbox tags by file path, and round trip ordered XML', async () => {
  const data = mergeRekordbox(scan, await readXml(exported), '/Music');
  assert.deepEqual(parseLibrary(JSON.stringify(data)), data);
  assert.deepEqual(data.playlists[0].folderPath, ['Sets']);
  const first = data.tracks[0];
  assert.equal(first.title, 'Café & Dust');
  assert.equal(first.bpm, 127.5);
  assert.equal(first.rating, 4);
  assert.equal(first.sizeBytes, 8000);
  assert.equal(first.format, 'AIFF');
  assert.equal(first.rekordboxKind, 'AIFF File');
  assert.equal(first.key, 'Am');
  assert.equal(first.positionMarks[0].Start, '0.074');
  assert.equal(data.tracks[2].fileStatus, 'outside-root');
  assert.deepEqual(data.playlists[0].trackIds, ['b', 'a', data.tracks[2].id]);
  assert.deepEqual(data.playlists[1].trackIds, ['b']);
  const ids = [data.tracks[2].id, 'a', 'b'];
  data.playlists[0].trackIds = ids;
  const m3u = exportM3u8(data, data.playlists[0].id);
  assert.equal(m3u, '#EXTM3U\n/Volumes/Archive/Elsewhere.mp3\n/Music/House/Cafe\u0301 & Dust.aiff\n/Music/Evening.mp3\n');
  const reimport = mergeRekordbox(scan, await readXml(exportRekordboxXml(data, data.playlists[0].id)), '/Music');
  assert.deepEqual(reimport.playlists[0].trackIds, ids);
  assert.equal(reimport.playlists[0].name, '002 & late');
  assert.equal(reimport.tracks[0].tempo[0].Inizio, '0.074');
  assert.equal(reimport.tracks[0].comment, 'Two < three');
});

test('reject a custom XML document type and an invalid backup', async () => {
  await assert.rejects(readXml('<!DOCTYPE DJ_PLAYLISTS [<!ENTITY custom "example">]>' +
    '<DJ_PLAYLISTS><COLLECTION/></DJ_PLAYLISTS>'), /UTF-8 Rekordbox/);
  const invalid = structuredClone(scan);
  invalid.folders[1].parentId = 'House';
  assert.throws(() => parseLibrary(JSON.stringify(invalid)), /folder points/);
  invalid.folders[1].parentId = '.';
  invalid.playlists = [{ id: 'p', name: 'A', folderPath: [], trackIds: ['missing'] }];
  assert.throws(() => parseLibrary(JSON.stringify(invalid)), /invalid track/);
});

test('refresh retains edited order and plans and marks missing tracks', () => {
  const previous = structuredClone(scan);
  previous.playlists = [{ id: 'saved', name: 'Edited', folderPath: [], trackIds: ['b', 'a'] }];
  previous.movePlans = [{ trackId: 'a', folderId: '.' }];
  const fresh = {
    ...scan, tracks: [{ ...scan.tracks[0], id: 'new-a', title: 'Fresh' }],
    playlists: [{ id: 'new', name: 'New', folderPath: [], trackIds: ['new-a'] }],
  };
  const restored = restoreEdits(fresh, previous);
  assert.deepEqual(restored.playlists.map(item => item.trackIds), [['b', 'new-a'], ['new-a']]);
  assert.deepEqual(restored.movePlans, [{ trackId: 'new-a', folderId: '.' }]);
  assert.equal(restored.tracks[1].fileStatus, 'not-scanned');
  assert.equal(restored.tracks[0].title, 'Fresh');
});

test('refresh without XML keeps Rekordbox data and refreshes Finder data', () => {
  const previous = structuredClone(scan);
  Object.assign(previous.tracks[0], { rekordboxId: '95', bpm: 133, key: 'Bm' });
  const fresh = structuredClone(scan);
  fresh.tracks[0].sizeBytes = 16384;
  const restored = restoreEdits(fresh, previous, { keepRekordboxMetadata: true });
  assert.equal(restored.tracks[0].sizeBytes, 16384);
  assert.equal(restored.tracks[0].bpm, 133);
  assert.equal(restored.tracks[0].key, 'Bm');
});

test('Sheets keeps order, avoids absolute-path columns, stores title text and protects existing tabs', () => {
  const library = structuredClone(scan);
  library.tracks[0].title = '=SUM(1,1)';
  library.playlists = [{ id: 'p', name: 'Mix', folderPath: [], trackIds: ['b', 'a'] }];
  const tables = sheetTables(library);
  const requests = sheetRequests(tables, [{ properties: { sheetId: 1, title: 'Sheet1' } }]);
  const write = requests.find(request => 'updateCells' in request).updateCells;
  assert.equal(write.range.sheetId, 2);
  assert.equal(write.rows[1].values[0].userEnteredValue.stringValue, '=SUM(1,1)');
  assert.equal(write.rows[1].values[10].userEnteredValue.numberValue, 8000);
  assert.equal(JSON.stringify(requests).includes('/Music/'), false);
  assert.deepEqual(tables[1].rows.slice(1).map(row => [row[2], row[5]]), [[1, 'b'], [2, 'a']]);
  assert.throws(() => sheetRequests(tables, [{ properties: { sheetId: 1, title: tables[0].name } }]),
    /already exists/);
});
