const records = [
  ['Glass Transit', 'Mira Venn', 'House', 124, '8A', 362, 'AIFF'],
  ['Southbound', 'Late Platform', 'UK Garage', 132, '4A', 298, 'FLAC'],
  ['Weightless Pattern', 'Soft Relay', 'House', 126, '9A', 405, 'WAV'],
  ['Blue Current', 'Luma Trace', 'Dub Techno', 118, '2A', 446, 'FLAC'],
  ['Signal Below', 'Orin Vale', 'Breaks', 135, '7A', 317, 'AIFF'],
  ['Back Room Light', 'Parcel Tone', 'House', 127, '8B', 378, 'FLAC'],
  ['Double Take', 'Isla Phase', 'UK Garage', 134, '5A', 311, 'WAV'],
  ['Edge of Morning', 'Mira Venn', 'House', 124, '9B', 356, 'AIFF'],
  ['Arcline', 'Parallel Forms', 'Breaks', 136, '7B', 339, 'FLAC'],
  ['Aerial Map', 'Luma Trace', 'Dub Techno', 120, '3A', 452, 'WAV'],
  ['Unmarked Door', 'North Dial', 'House', 128, '10A', 390, 'AIFF'],
  ['Borrowed Time', 'Cinder Vale', 'UK Garage', 131, '4B', 283, 'MP3'],
  ['Slow Measure', 'Field Atlas', 'Downtempo', 102, '1A', 396, 'FLAC'],
  ['Folded Space', 'Parcel Tone', 'House', 126, '6A', 364, 'AIFF'],
  ['Held Over', 'Soft Relay', 'House', 125, '8A', 420, 'FLAC'],
  ['Static Arc', 'Orin Vale', 'Breaks', 138, '6A', 328, 'WAV'],
  ['Soft Focus', 'Field Atlas', 'Downtempo', 109, '12A', 384, 'FLAC'],
  ['Low Mist', 'Sera Flint', 'Dub Techno', 122, '3B', 431, 'AIFF'],
  ['Second Window', 'Cinder Vale', 'UK Garage', 133, '4A', 308, 'FLAC'],
  ['Floor Lamp', 'Vera Ridge', 'House', 123, '6B', 355, 'MP3'],
  ['After Marker', 'Parallel Forms', 'Breaks', 137, '11A', 327, 'WAV'],
  ['Passing Shapes', 'North Dial', 'House', 126, '9A', 404, 'AIFF'],
  ['Night Glass', 'Sera Flint', 'Dub Techno', 118, '2B', 467, 'FLAC'],
  ['Harbor Walk', 'Field Atlas', 'Downtempo', 104, '1B', 362, 'FLAC'],
  ['Little Hours', 'Isla Phase', 'UK Garage', 135, '5B', 313, 'AIFF'],
  ['Corner Study', 'Vera Ridge', 'House', 125, '7A', 377, 'WAV'],
  ['Relay Steps', 'Late Platform', 'UK Garage', 133, '8B', 314, 'FLAC'],
  ['Curve Study', 'Sera Flint', 'Dub Techno', 121, '2A', 404, 'AIFF'],
  ['Last Meter', 'Mira Venn', 'House', 124, '8A', 372, 'FLAC'],
  ['Wide Angle', 'Orin Vale', 'Breaks', 132, '11B', 347, 'FLAC'],
  ['Seasonal Light', 'Vera Ridge', 'House', 122, '6A', 327, 'WAV'],
  ['Current State', 'Soft Relay', 'House', 126, '9A', 396, 'AIFF'],
  ['Rising Platform', 'Isla Phase', 'UK Garage', 132, '5A', 296, 'WAV'],
  ['Old Signal', 'Parallel Forms', 'Breaks', 136, '10A', 349, 'FLAC'],
  ['Half a Day', 'Parcel Tone', 'House', 127, '6A', 378, 'MP3'],
  ['Pressure Map', 'Parcel Tone', 'House', 124, '7B', 398, 'FLAC'],
  ['Open Circuit', 'Soft Relay', 'House', 128, '5A', 391, 'AIFF'],
  ['Outer Steps', 'Mira Venn', 'House', 123, '8A', 359, 'FLAC'],
  ['Dim Outline', 'North Dial', 'House', 126, '10B', 375, 'AIFF'],
  ['Covered Walk', 'Vera Ridge', 'House', 125, '6A', 364, 'WAV'],
];

const folderIds = ['House', 'UK Garage', 'Breaks', 'Dub Techno', 'Downtempo'];
const labels = ['Longform Audio', 'Glass Index', 'Boundary Sound', 'Night Register'];

const tracks = records.map(([title, artist, genre, bpm, key, durationSeconds, format], index) => {
  const rate = format === 'MP3' ? 320 : format === 'FLAC' ? 930 : 1411;
  const date = new Date(Date.UTC(2026, 10, 28 - Math.floor(index * 0.55), 18));
  const fileName = `${artist} - ${title}.${format.toLowerCase()}`;
  return {
    id: `sample-${index + 1}`,
    absolutePath: `/Users/demo/Music/${genre}/${fileName}`,
    relativePath: `${genre}/${fileName}`,
    folderId: genre,
    fileName,
    sizeBytes: Math.round(durationSeconds * rate * 125),
    format,
    bitrateKbps: rate,
    sampleRateHz: 44100,
    createdAt: date.toISOString(),
    modifiedAt: date.toISOString(),
    title,
    artist,
    album: `${title} EP`,
    genre,
    bpm,
    key,
    comment: index % 5 === 0 ? 'Long intro' : '',
    durationSeconds,
    dateAdded: date.toISOString(),
    year: 2024 + (index % 3),
    rating: index % 7 === 0 ? 5 : index % 3 === 0 ? 4 : 0,
    label: labels[index % labels.length],
    remixer: '',
    composer: '',
    mixName: 'Original Mix',
    discNumber: 1,
    trackNumber: 1 + (index % 3),
  };
});

const playlist = (id, name, indexes) => ({
  id,
  name,
  folderPath: [],
  trackIds: indexes.map((index) => `sample-${index}`),
});

export const demoLibrary = {
  schemaVersion: 1,
  scannedAt: '2026-11-28T18:00:00.000Z',
  folders: [
    { id: '.', path: '.', parentId: null },
    ...folderIds.map((id) => ({ id, path: id, parentId: '.' })),
  ],
  tracks,
  playlists: [
    playlist('opening', 'Opening set', [13, 24, 4, 23, 10, 18, 20, 8, 1, 38, 33, 12, 2, 19, 25, 7, 27, 5, 9, 16]),
    playlist('club', 'Club set', [20, 1, 8, 3, 11, 15, 26, 14, 22, 29, 32, 6, 35, 39, 34, 21, 5, 30, 37]),
    playlist('late', 'Late set', [31, 38, 1, 15, 11, 6, 26, 2, 12, 7, 19, 25, 9, 5, 16, 21, 30, 34]),
    playlist('queue', 'To review', [27, 28, 29, 30, 32, 33, 36, 37, 40]),
  ],
  warnings: [],
};
