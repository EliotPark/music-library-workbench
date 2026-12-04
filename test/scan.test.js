import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { mergeRekordbox } from '../local/rekordbox.js';
import { scanLibrary } from '../local/scan.js';

async function fixtureRoot(context) {
  const directory = await mkdtemp(path.join(tmpdir(), 'music-workbench-scan-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return realpath(directory);
}

function integer32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function syncSafe(value) {
  return Buffer.from([value >> 21, value >> 14, value >> 7, value].map((part) => part & 127));
}

function id3Frame(name, body) {
  return Buffer.concat([Buffer.from(name), syncSafe(body.length), Buffer.alloc(2), body]);
}

function riffChunk(id, content) {
  const padding = Buffer.alloc(content.length % 2);
  return Buffer.concat([Buffer.from(id), integer32(content.length), content, padding]);
}

function mp4Box(name, ...contents) {
  const body = Buffer.concat(contents);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8);
  header.write(name, 4, 'latin1');
  return Buffer.concat([header, body]);
}

function taggedWave() {
  const pcm = Buffer.alloc(16);
  pcm.writeUInt16LE(1, 0);
  pcm.writeUInt16LE(1, 2);
  pcm.writeUInt32LE(8000, 4);
  pcm.writeUInt32LE(16000, 8);
  pcm.writeUInt16LE(2, 12);
  pcm.writeUInt16LE(16, 14);
  const textFrame = (name, text) => id3Frame(name, Buffer.concat([Buffer.from([3]), Buffer.from(text)]));
  const artist = Buffer.from('Aki 東京', 'utf16le').swap16();
  const frames = Buffer.concat([
    textFrame('TIT2', 'Track & Title'),
    id3Frame('TPE1', Buffer.concat([Buffer.from([1, 0xFE, 0xFF]), artist])),
    textFrame('TCON', 'House'),
    textFrame('TBPM', '127.5'),
    textFrame('TKEY', '8A'),
    textFrame('TXXX', 'LABEL\0Small Label'),
    textFrame('COMM', 'eng\0Test comment'),
    textFrame('TRCK', '3/11'),
  ]);
  const tags = Buffer.concat([Buffer.from('ID3\x04\x00\x00'), syncSafe(frames.length), frames]);
  const content = Buffer.concat([
    Buffer.from('WAVE'),
    riffChunk('fmt ', pcm),
    riffChunk('data', Buffer.alloc(16000)),
    riffChunk('ID3 ', tags),
  ]);
  return Buffer.concat([Buffer.from('RIFF'), integer32(content.length), content]);
}

test('reuses unchanged tags and reads new or modified files on refresh', async (context) => {
  const root = await fixtureRoot(context);
  const original = path.join(root, 'Original.mp3');
  const edited = path.join(root, 'Edited.mp3');
  const added = path.join(root, 'Added.mp3');
  await writeFile(original, 'original');
  await writeFile(edited, 'before');
  const metadataReads = [];
  const readMetadata = async (file) => {
    metadataReads.push(file);
    return { title: await readFile(file, 'utf8') };
  };
  const previous = await scanLibrary(root, { readMetadata });
  metadataReads.length = 0;

  await writeFile(edited, 'after editing');
  await writeFile(added, 'new track');
  const refreshed = await scanLibrary(root, { previous, readMetadata });
  assert.deepEqual(metadataReads.sort(), [added, edited]);
  assert.deepEqual(refreshed.tracks.map(track => track.title), ['new track', 'after editing', 'original']);
  assert.equal(refreshed.tracks[2].id, previous.tracks[1].id);
});

test('scans nested folders and skips hidden entries, aliases, and app packages', async (context) => {
  const temporary = await fixtureRoot(context);
  const root = path.join(temporary, 'Music');
  for (const name of ['house/Sub', 'baile:jersey', '.hidden', 'music-library-workbench', 'Player.app']) {
    await mkdir(path.join(root, name), { recursive: true });
  }
  for (const name of ['Root song.mp3', 'house/Sub/01 Áudio.WAV', 'baile:jersey/City.flac',
    '.hidden/Secret.mp3', 'music-library-workbench/demo.mp3', 'Player.app/Contents.mp3',
    'house/notes.txt']) {
    await writeFile(path.join(root, name), 'fixture');
  }
  const outside = path.join(temporary, 'Other');
  await mkdir(outside);
  await writeFile(path.join(outside, 'External.mp3'), 'fixture');
  await symlink(outside, path.join(root, 'Link'));
  await symlink(path.join(outside, 'External.mp3'), path.join(root, 'Alias.mp3'));

  const options = { readMetadata: async (filePath) => {
    if (filePath.endsWith('City.flac')) throw new Error('Damaged sample');
    return { artist: 'Test Artist' };
  } };
  const snapshot = await scanLibrary(root, options);
  const repeat = await scanLibrary(root, options);
  assert.equal(snapshot.schemaVersion, 1);
  assert.deepEqual(snapshot.folders, [
    { id: '.', path: '.', parentId: null },
    { id: 'baile:jersey', path: 'baile:jersey', parentId: '.' },
    { id: 'house', path: 'house', parentId: '.' },
    { id: 'house/Sub', path: 'house/Sub', parentId: 'house' },
  ]);
  assert.deepEqual(snapshot.tracks.map((track) => track.id), repeat.tracks.map((track) => track.id));
  const track = snapshot.tracks.find((item) => item.folderId === 'house/Sub');
  assert.equal(track.fileName.normalize('NFC'), '01 Áudio.WAV');
  assert.equal(track.relativePath.normalize('NFC'), 'house/Sub/01 Áudio.WAV');
  assert.equal(track.absolutePath, path.join(root, track.relativePath));
  assert.equal(track.format, 'WAV');
  assert.equal(track.sizeBytes, 7);
  assert.equal(track.artist, 'Test Artist');
  assert.equal(track.title.normalize('NFC'), '01 Áudio');
  assert.equal(track.dateAdded, null);
  assert.equal(snapshot.tracks.length, 3);
  assert.deepEqual(snapshot.warnings, ['Cannot read audio tags: baile:jersey/City.flac.']);
});

test('reads embedded ID3 tags and native WAV properties without writing to the file', async (context) => {
  const root = await fixtureRoot(context);
  const audio = taggedWave();
  const filePath = path.join(root, 'Track.wav');
  await writeFile(filePath, audio);
  const before = await stat(filePath);
  const snapshot = await scanLibrary(root);
  const [track] = snapshot.tracks;
  assert.equal(track.title, 'Track & Title');
  assert.equal(track.artist, 'Aki 東京');
  assert.equal(track.bpm, 127.5);
  assert.equal(track.key, '8A');
  assert.equal(track.genre, 'House');
  assert.equal(track.label, 'Small Label');
  assert.equal(track.comment, 'Test comment');
  assert.equal(track.trackNumber, 3);
  assert.equal(track.sizeBytes, audio.length);
  assert.deepEqual(await readFile(filePath), audio);
  assert.equal((await stat(filePath)).mtimeMs, before.mtimeMs);
  if (process.platform === 'darwin') {
    assert.equal(track.durationSeconds, 1);
    assert.equal(track.sampleRateHz, 8000);
    assert.equal(track.bitrateKbps, 128);
    assert.equal(track.bitDepth, 16);
  }
});

test('reads FLAC comments and stream information', async (context) => {
  const root = await fixtureRoot(context);
  const vendor = Buffer.from('test fixture');
  const fields = ['TITLE=Night', 'GENRE=Drum & Bass', 'BPM=174', 'INITIALKEY=9A', 'REMIXER=Example', 'DATE=2019-01-20'];
  const comments = Buffer.concat([
    integer32(vendor.length), vendor, integer32(fields.length),
    ...fields.flatMap((entry) => [integer32(Buffer.byteLength(entry)), Buffer.from(entry)]),
  ]);
  const info = Buffer.alloc(34);
  info.writeUIntBE(44100 << 4, 10, 3);
  info[13] = 0xF0;
  info.writeUInt32BE(44100 * 120, 14);
  const file = Buffer.concat([
    Buffer.from('fLaC'), Buffer.from([0, 0, 0, 34]), info,
    Buffer.from([132, comments.length >> 16, comments.length >> 8, comments.length]), comments,
  ]);
  await writeFile(path.join(root, 'Night.flac'), file);
  const { tracks, warnings } = await scanLibrary(root);
  assert.deepEqual(warnings, []);
  assert.equal(tracks[0].title, 'Night');
  assert.equal(tracks[0].genre, 'Drum & Bass');
  assert.equal(tracks[0].bpm, 174);
  assert.equal(tracks[0].key, '9A');
  assert.equal(tracks[0].remixer, 'Example');
  assert.equal(tracks[0].year, 2019);
  assert.equal(tracks[0].sampleRateHz, 44100);
  assert.equal(tracks[0].bitDepth, 16);
  assert.equal(tracks[0].durationSeconds, 120);
});

test('reads M4A tempo, free-form key, and album-track tags without the audio stream', async (context) => {
  const root = await fixtureRoot(context);
  const data = (type, value) => mp4Box('data', Buffer.from([0, 0, 0, type, 0, 0, 0, 0]), value);
  const flags = Buffer.alloc(4);
  const file = Buffer.concat([
    mp4Box('ftyp', Buffer.from('M4A '), flags),
    mp4Box('mdat', Buffer.alloc(128)),
    mp4Box('moov', mp4Box('udta', mp4Box('meta', flags, mp4Box('ilst',
      mp4Box('©nam', data(1, Buffer.from('Late edit'))),
      mp4Box('tmpo', data(21, Buffer.from([0, 123]))),
      mp4Box('trkn', data(0, Buffer.from([0, 0, 0, 4, 0, 8, 0, 0]))),
      mp4Box('----',
        mp4Box('mean', flags, Buffer.from('com.apple.iTunes')),
        mp4Box('name', flags, Buffer.from('INITIALKEY')),
        data(1, Buffer.from('5A')),
      ),
    )))),
  ]);
  await writeFile(path.join(root, 'Track.m4a'), file);
  const { tracks, warnings } = await scanLibrary(root);
  assert.deepEqual(warnings, []);
  assert.equal(tracks[0].title, 'Late edit');
  assert.equal(tracks[0].bpm, 123);
  assert.equal(tracks[0].key, '5A');
  assert.equal(tracks[0].trackNumber, 4);
});

test('reports invalid roots', async (context) => {
  const root = await fixtureRoot(context);
  const filePath = path.join(root, 'Track.wav');
  await writeFile(filePath, 'fixture');
  await assert.rejects(scanLibrary(''), /Enter a folder path/);
  await assert.rejects(scanLibrary(path.join(root, 'Missing')), /Folder does not exist/);
  await assert.rejects(scanLibrary(filePath), /Select a folder/);
});

test('matches Rekordbox paths under the selected root alias', async (context) => {
  const container = await fixtureRoot(context);
  const root = path.join(container, 'Actual');
  const alias = path.join(container, 'Link');
  const fileName = '夜 #1 & 2.mp3';
  await mkdir(root);
  await symlink(root, alias);
  await writeFile(path.join(root, fileName), 'audio fixture');
  const scanned = await scanLibrary(alias, { readMetadata: async () => ({}) });
  const location = pathToFileURL(path.join(alias, fileName)).href;
  const exported = {
    tracks: [{ attributes: { Location: location, TrackID: '1', AverageBpm: '120' }, tempo: [], positionMarks: [] }],
    playlists: [{ folderPath: [], name: 'Order', keyType: '1', keys: [location] }],
  };
  const merged = mergeRekordbox(scanned, exported, root, alias);
  assert.equal(merged.tracks.length, 1);
  assert.equal(merged.tracks[0].bpm, 120);
  assert.equal(merged.tracks[0].folderId, '.');
  assert.deepEqual(merged.playlists[0].trackIds, [scanned.tracks[0].id]);
});

test('matches Rekordbox system volume paths on Mac', { skip: process.platform !== 'darwin' }, () => {
  const root = '/private/tmp/test-fixture';
  const scanned = {
    tracks: [{ id: 'test-track', absolutePath: root + '/Track.mp3', folderId: '.' }],
    warnings: [],
  };
  const exported = {
    tracks: [{ attributes: { Location: 'file://localhost/tmp/test-fixture/Track.mp3', TrackID: '1' }, tempo: [], positionMarks: [] }],
    playlists: [{ folderPath: [], name: 'Order', keyType: '1', keys: [
      'file://localhost/System/Volumes/Data/private/tmp/test-fixture/Track.mp3',
    ] }],
  };
  const merged = mergeRekordbox(scanned, exported, root);
  assert.equal(merged.tracks.length, 1);
  assert.equal(merged.tracks[0].rekordboxId, '1');
  assert.deepEqual(merged.playlists[0].trackIds, ['test-track']);
});
