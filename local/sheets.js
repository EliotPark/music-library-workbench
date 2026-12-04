import { createSign } from 'node:crypto';

const endpoint = 'https://sheets.googleapis.com/v4/spreadsheets/';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const ownerKey = 'music_library_workbench';
const ownerValue = 'schema_1';

const columns = [
  ['Title', 'title'], ['Artist', 'artist'], ['Album', 'album'], ['Genre', 'genre'],
  ['BPM', 'bpm'], ['Key', 'key'], ['Duration (seconds)', 'durationSeconds'],
  ['File name', 'fileName'], ['Folder', 'folder'], ['Relative path', 'relativePath'],
  ['Size (bytes)', 'sizeBytes'], ['Format', 'format'], ['Bit rate (kbps)', 'bitrateKbps'],
  ['Sample rate (Hz)', 'sampleRateHz'], ['Bit depth', 'bitDepth'],
  ['File created', 'createdAt'], ['File modified', 'modifiedAt'], ['Date added', 'dateAdded'],
  ['Year', 'year'], ['Rating', 'rating'], ['Label', 'label'], ['Remixer', 'remixer'],
  ['Composer', 'composer'], ['Mix name', 'mixName'], ['Disc number', 'discNumber'],
  ['Track number', 'trackNumber'], ['Grouping', 'grouping'], ['Play count', 'playCount'],
  ['Last played', 'lastPlayed'], ['Color', 'color'], ['Comment', 'comment'],
  ['Rekordbox ID', 'rekordboxId'], ['Rekordbox kind', 'rekordboxKind'],
  ['Beat-grid entries', 'tempoCount'], ['Cue entries', 'cueCount'],
  ['File status', 'fileStatus'], ['Track ID', 'id'],
  ['Rekordbox date modified', 'rekordboxModifiedAt'], ['Rekordbox size (bytes)', 'rekordboxSizeBytes'],
];

export function sheetTables(library) {
  const folders = new Map(library.folders.map(folder => [folder.id, folder.path]));
  const tracks = new Map(library.tracks.map(track => [track.id, track]));
  return [
    {
      name: 'MLW Tracks',
      rows: [columns.map(([label]) => label), ...library.tracks.map(track => {
        const item = {
          ...track,
          folder: folders.get(track.folderId),
          tempoCount: track.tempo?.length,
          cueCount: track.positionMarks?.length,
        };
        return columns.map(([, key]) => item[key]);
      })],
    },
    {
      name: 'MLW Playlist Order',
      rows: [['Playlist folder', 'Playlist', 'Order', 'Title', 'Artist', 'Track ID', 'Playlist ID'],
        ...library.playlists.flatMap(({ id, name, folderPath, trackIds }) => {
          const prefix = [folderPath.join(' / '), name];
          return trackIds.length === 0 ? [[...prefix, null, null, null, null, id]]
            : trackIds.map((trackId, i) => [
              ...prefix, i + 1, tracks.get(trackId)?.title, tracks.get(trackId)?.artist, trackId, id,
            ]);
        })],
    },
    {
      name: 'MLW Folder Plans',
      rows: [['File name', 'Current folder', 'Planned folder', 'Track ID'],
        ...(library.movePlans ?? []).map(({ trackId, folderId }) => {
          const track = tracks.get(trackId);
          return [track?.fileName, folders.get(track?.folderId), folders.get(folderId), trackId];
        })],
    },
  ];
}

function rowData(row) {
  return {
    values: row.map(value => {
      if (value == null) return {};
      const userEnteredValue = typeof value === 'number'
        ? { numberValue: value } : { stringValue: String(value) };
      return { userEnteredValue };
    }),
  };
}

export function sheetRequests(tables, existing) {
  const names = new Map(existing.map(sheet => [sheet.properties.title, sheet]));
  const usedIds = new Set(existing.map(sheet => sheet.properties.sheetId));
  let candidateId = 1;
  const requests = [];
  for (const { name, rows } of tables) {
    const sheet = names.get(name);
    const requiredRows = rows.length;
    const requiredColumns = rows[0].length;
    let sheetId;
    if (!sheet) {
      while (usedIds.has(candidateId)) candidateId++;
      sheetId = candidateId++;
      requests.push({
        addSheet: {
          properties: {
            sheetId, title: name,
            gridProperties: {
              rowCount: Math.max(100, requiredRows), columnCount: requiredColumns, frozenRowCount: 1,
            },
          },
        },
      }, {
        createDeveloperMetadata: {
          developerMetadata: {
            metadataKey: ownerKey, metadataValue: ownerValue, visibility: 'DOCUMENT',
            location: { sheetId },
          },
        },
      });
    } else {
      const marker = sheet.developerMetadata?.some(item =>
        item.metadataKey === ownerKey && item.metadataValue === ownerValue);
      const grid = sheet.properties.gridProperties;
      if (!marker || !grid || sheet.properties.sheetType !== 'GRID') {
        throw new Error(`The tab "${name}" already exists. Use a separate spreadsheet or rename that tab.`);
      }
      sheetId = sheet.properties.sheetId;
      if (requiredRows > grid.rowCount) {
        requests.push({
          appendDimension: { sheetId, dimension: 'ROWS', length: requiredRows - grid.rowCount },
        });
      }
      if (requiredColumns > grid.columnCount) {
        requests.push({
          appendDimension: { sheetId, dimension: 'COLUMNS', length: requiredColumns - grid.columnCount },
        });
      }
    }
    requests.push({
      updateCells: {
        range: { sheetId, startRowIndex: 0, startColumnIndex: 0 },
        rows: rows.map(rowData),
        fields: 'userEnteredValue',
      },
    });
  }
  return requests;
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(190_000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = data.error?.message ?? data.error_description ?? response.statusText;
    throw new Error(`Google returned ${response.status}. ${reason}`);
  }
  return data;
}

async function accessToken(credentials) {
  if (credentials?.type !== 'service_account' || typeof credentials.client_email !== 'string' ||
      typeof credentials.private_key !== 'string') {
    throw new Error('Use a Google service account JSON key.');
  }
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims = {
    iss: credentials.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: tokenUrl,
    iat: issuedAt,
    exp: issuedAt + 3600,
  };
  const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode(claims);
  const signer = createSign('RSA-SHA256').update(unsigned).end();
  const assertion = unsigned + '.' + signer.sign(credentials.private_key, 'base64url');
  const result = await requestJson(tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (typeof result.access_token !== 'string') throw new Error('Google did not return an access token.');
  return result.access_token;
}

export async function publishSheets(library, spreadsheetId, credentials) {
  if (!/^[a-zA-Z0-9_-]+$/.test(spreadsheetId)) throw new Error('Enter the Google spreadsheet ID.');
  const token = await accessToken(credentials);
  const sheetUrl = endpoint + spreadsheetId;
  const params = new URLSearchParams({
    fields: 'sheets(properties(sheetId,title,sheetType,gridProperties),developerMetadata(metadataKey,metadataValue))',
  });
  const headers = { Authorization: 'Bearer ' + token };
  const { sheets = [] } = await requestJson(sheetUrl + '?' + params, { headers });
  const requests = sheetRequests(sheetTables(library), sheets);
  await requestJson(sheetUrl + ':batchUpdate', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
}
