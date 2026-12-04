import * as libraryFile from './library.js';
import { demoLibrary } from './demo.js';
import { columns, count, escapeHtml as html, formatColumn, icon, labelCount } from './ui-tracks.js';

const workbench = document.querySelector('#workbench');
const dialog = document.querySelector('#workbench-dialog');
const liveRegion = document.querySelector('#announcement');
const pageSize = 100;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const liveLibraryUrl = document.querySelector('meta[name="workbench-live-library"]')?.content;

let sample = structuredClone(demoLibrary);
let personal = liveLibraryUrl ? {
  schemaVersion: 1, scannedAt: new Date().toISOString(), tracks: [], playlists: [], warnings: [],
  folders: [{ id: '.', path: '.', parentId: null }],
} : null;
let library = personal ?? sample;
let source = personal ? 'personal' : 'sample';
let mode = 'folders';
let folderId = '';
let playlistId = library.playlists[0]?.id;
let query = '';
let sort = null;
let page = 0;
let selected = new Set();
let trackById;
let membership;
let libraryRevision = 0;
let stateNotice = '';
let drag = null;
let menu = null;
let dialogOrigin = null;
let saveQueue = Promise.resolve();
let liveSnapshot;
let liveETag;
let localScanFailed = false;

const defaultColumns = columns.filter(({ visible }) => visible).map(({ key }) => key);
const visibleColumns = new Set(defaultColumns);
try {
  const preferences = JSON.parse(localStorage.getItem('music-workbench-columns'));
  if (Array.isArray(preferences)) {
    visibleColumns.clear();
    preferences.forEach((key) => visibleColumns.add(key));
    visibleColumns.add('title');
  }
} catch {
  // The default columns also work when storage is off.
}

function indexLibrary() {
  trackById = new Map(library.tracks.map((track) => [track.id, track]));
  membership = new Map();
  for (const playlist of library.playlists) {
    for (const id of new Set(playlist.trackIds)) {
      if (!membership.has(id)) membership.set(id, []);
      membership.get(id).push(playlistName(playlist));
    }
  }
}

function playlistName(playlist) {
  return [...(playlist.folderPath ?? []), playlist.name].join(' / ');
}

function folderName(id) {
  if (id === '') return 'All tracks';
  if (id === '.') return 'Music root';
  return library.folders.find((folder) => folder.id === id)?.path ?? id;
}

const currentPlaylist = () => library.playlists.find((playlist) => playlist.id === playlistId);
const trackName = (track) => track.title || track.fileName;
const canReorder = () => mode === 'playlists' && !sort && !query.trim();

function describe(message) {
  stateNotice = message;
  liveRegion.textContent = '';
  requestAnimationFrame(() => { liveRegion.textContent = message; });
  renderFooter();
}

function switchSource(nextSource) {
  source = nextSource;
  library = source === 'sample' ? sample : personal;
  folderId = '';
  playlistId = library.playlists[0]?.id;
  mode = 'folders';
  indexLibrary();
  resetView();
  render();
}

function save() {
  indexLibrary();
  if (source === 'sample') return;
  const snapshot = structuredClone(library);
  saveQueue = saveQueue.catch(() => {}).then(() => libraryFile.saveLibrary(snapshot));
  saveQueue.catch(() => { describe('The browser could not save this library. Export a backup to keep your changes.'); });
}

function resetView() {
  query = '';
  sort = null;
  page = 0;
  selected.clear();
  stateNotice = '';
}

function rowValue(track, key) {
  if (key === 'title') return trackName(track);
  if (key === 'playlists') return membership.get(track.id)?.join(', ');
  return track[key];
}

function sortRows(rows, { key, ascending }) {
  const direction = ascending ? 1 : -1;
  return rows.sort(({ track: left }, { track: right }) => {
    const a = rowValue(left, key);
    const b = rowValue(right, key);
    if (a == null || a === '') return b == null || b === '' ? 0 : 1;
    if (b == null || b === '') return -1;
    return direction * (typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(a, b));
  });
}

function getRows() {
  const tracks = mode === 'playlists'
    ? (currentPlaylist()?.trackIds ?? []).map((id) => trackById.get(id))
    : library.tracks.filter((track) => folderId === '' || track.folderId === folderId);
  let rows = tracks.map((track, position) => ({ track, position })).filter(({ track }) => track);
  const total = rows.length;
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (terms.length > 0) {
    rows = rows.filter(({ track }) => {
      const values = [track.title, track.artist, track.fileName, track.album, track.genre, track.bpm, track.key,
        track.label, track.comment, track.folderId, ...(membership.get(track.id) ?? [])];
      const haystack = values.join(' ').toLocaleLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }
  if (sort) sortRows(rows, sort);
  page = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  return { total, matches: rows.length, rows, visible: rows.slice(page * pageSize, (page + 1) * pageSize) };
}

function orderedSelection() {
  const { rows } = getRows();
  return [...new Set(rows.map(({ track }) => track.id).filter((id) => selected.has(id)))];
}

function tab(id, name, selectedId, glyph, drop, index) {
  const active = id === selectedId;
  return `<button type="button" class="collection-tab${active ? ' current' : ''}" id="collection-tab-${index}" role="tab" aria-selected="${active}" aria-controls="track-view" tabindex="${active ? 0 : -1}" data-action="tab" data-id="${html(id)}" ${drop ? `data-drop="${drop}"` : ''} title="${html(name)}">
    ${icon(glyph)}<span>${html(name)}</span>
  </button>`;
}

function render() {
  hideMenu();
  const oldGrid = workbench.querySelector('.grid-scroll');
  const scroll = oldGrid ? [oldGrid.scrollLeft, oldGrid.scrollTop] : [0, 0];
  const oldTabs = workbench.querySelector('.collection-tabs')?.scrollLeft ?? 0;
  const isFolderMode = mode === 'folders';
  const playlist = currentPlaylist();
  const title = isFolderMode ? folderName(folderId) : (playlist?.name ?? 'Playlists');
  const folders = [{ id: '' }, ...library.folders];
  const collectionTabs = isFolderMode
    ? folders.map((folder, index) => tab(folder.id, folderName(folder.id), folderId,
      folder.id === '' ? 'library' : 'folder', folder.id !== '' ? 'folder' : '', index))
    : library.playlists.map((item, index) => tab(item.id, playlistName(item), playlistId, 'playlist', 'playlist', index));
  const activeTab = isFolderMode ? folders.findIndex(({ id }) => id === folderId)
    : library.playlists.findIndex(({ id }) => id === playlistId);
  workbench.innerHTML = `
    <header class="app-bar">
      <div class="app-identity"><div class="wordmark-icon">${icon('logo')}</div><span>Music Library<span class="wordmark-suffix"> Workbench</span></span></div>
      <div class="app-actions">
        <div class="source-status"><span class="source-dot"></span>${source === 'sample' ? 'Sample library' : 'Local library'}${library.warnings?.length ? `<button class="text-button" type="button" data-action="scan-messages">${labelCount(library.warnings.length, 'scan message')}</button>` : ''}</div>
        <button class="button" type="button" data-action="import">${icon('import')}<span>Import</span></button>
        <button class="button export-button" type="button" data-action="export" aria-expanded="false">${icon('export')}<span>Export</span>${icon('down')}</button>
      </div>
    </header>
    <div class="navigation">
      <div class="mode-switch" role="group" aria-label="Library view">
        <button class="mode-button${isFolderMode ? ' active' : ''}" type="button" data-action="mode" data-id="folders" aria-pressed="${isFolderMode}">${icon('folder')}<span>Finder</span></button>
        <button class="mode-button${isFolderMode ? '' : ' active'}" type="button" data-action="mode" data-id="playlists" aria-pressed="${!isFolderMode}">${icon('playlist')}<span>Playlists</span></button>
      </div>
      <div class="collection-tabs" role="tablist" aria-label="${isFolderMode ? 'Finder folders' : 'Rekordbox playlists'}">${collectionTabs.join('')}</div>
      <div class="navigation-actions">${isFolderMode
        ? `<button class="button button-small quiet" type="button" data-action="moves">${icon('drive')}<span>Folder moves</span>${library.movePlans?.length ? `<span class="plan-count">${count(library.movePlans.length)}</span>` : ''}</button>`
        : `<button class="button button-small quiet" type="button" data-action="new-playlist">${icon('plus')}<span>New playlist</span></button>`}</div>
      ${isFolderMode && library.playlists.length ? `<div class="drop-tray" hidden><span>Add to playlist</span><div class="drop-tray-targets">${library.playlists.map((item) => `<div class="drop-tab" data-drop="playlist" data-id="${html(item.id)}" title="${html(playlistName(item))}">${icon('playlist')}<span>${html(playlistName(item))}</span></div>`).join('')}</div></div>` : ''}
    </div>
    <main id="track-view" class="track-view" ${activeTab >= 0 ? `role="tabpanel" aria-labelledby="collection-tab-${activeTab}"` : 'aria-label="Playlists"'}>
      <div class="workspace-toolbar">
        <div class="view-heading"><h1 id="view-title">${html(title)}</h1><p id="view-subtitle"></p></div>
        <div class="view-actions">
          <label class="search-box">${icon('search')}<input value="${html(query)}" id="track-search" type="search" placeholder="Search tracks" aria-label="Search tracks" autocomplete="off"><kbd>/</kbd></label>
          <button class="button" type="button" data-action="columns" aria-expanded="false">${icon('columns')}<span>Columns</span></button>
        </div>
      </div>
      <div class="table-shell"><div class="grid-scroll"></div><div class="grid-footer"></div></div>
    </main>`;
  renderTracks();
  workbench.querySelector('.grid-scroll').scrollTo(...scroll);
  workbench.querySelector('.collection-tabs').scrollLeft = oldTabs;
  revealTab();
}

function revealTab() {
  const rail = workbench.querySelector('.collection-tabs');
  const active = rail.querySelector('.current');
  if (!active) return;
  const selectedRect = active.getBoundingClientRect();
  const railRect = rail.getBoundingClientRect();
  if (selectedRect.right > railRect.right) rail.scrollLeft += selectedRect.right - railRect.right + 10;
  if (selectedRect.left < railRect.left) rail.scrollLeft -= railRect.left - selectedRect.left + 10;
}

function renderTracks({ scrollTop = false } = {}) {
  const grid = workbench.querySelector('.grid-scroll');
  const subtitle = workbench.querySelector('#view-subtitle');
  const shown = columns.filter(({ key }) => visibleColumns.has(key));
  const { total, matches, visible } = getRows();
  const extantPlaylist = currentPlaylist();
  const description = mode === 'folders' ? 'Finder library'
    : (extantPlaylist && playlistName(extantPlaylist) !== extantPlaylist.name
      ? extantPlaylist.folderPath.join(' / ') : 'Rekordbox playlist');
  subtitle.innerHTML = `${labelCount(total, 'track')}<span></span>${html(description)}`;
  const allSelected = visible.length > 0 && visible.every(({ track }) => selected.has(track.id));
  const columnGroup = shown.map(({ width }) => `<col style="width:${width}px">`).join('');
  const tableWidth = shown.reduce((totalWidth, { width }) => totalWidth + width, 137);
  const selectionHeader = `<th class="pick-column" scope="col"><input type="checkbox" data-select-all aria-label="Select all tracks on this page" ${allSelected ? 'checked' : ''} ${visible.length ? '' : 'disabled'}></th>`;
  const cells = shown.map((column) => {
    const activeSort = sort?.key === column.key;
    const sortArrow = activeSort ? icon(sort.ascending ? 'up' : 'down') : '';
    return `<th scope="col" class="${column.num ? 'numeric' : ''}" ${activeSort ? `aria-sort="${sort.ascending ? 'ascending' : 'descending'}"` : ''}><button type="button" data-action="sort" data-id="${column.key}">${column.label}${sortArrow}</button></th>`;
  }).join('');
  const numberHead = mode === 'playlists' ? '<button type="button" data-action="sort-order" title="Show playlist order" aria-label="Show playlist order">#</button>' : '<span class="number-label">#</span>';
  const tableRows = visible.map(({ track, position }, rowIndex) => {
    const isSelected = selected.has(track.id);
    const name = trackName(track);
    const gripLabel = canReorder() ? `Change the position of ${name}` : `Drag ${name}`;
    const values = shown.map((column) => {
      const value = formatColumn(column, rowValue(track, column.key));
      const cell = column.key === 'title'
        ? `<button type="button" class="track-title" data-action="details" data-id="${html(track.id)}" title="${html(value)}">${html(value)}</button>`
        : `<span title="${html(value)}">${html(value)}</span>`;
      return `<td class="${column.num ? 'numeric' : ''} ${column.key === 'fileName' ? 'file-name' : ''}">${cell}</td>`;
    }).join('');
    return `<tr class="track-row${isSelected ? ' selected' : ''}" data-track-id="${html(track.id)}" data-position="${position}" data-row-index="${rowIndex}" draggable="true">
      <td class="grip-column"><button class="grip-button" type="button" draggable="true" data-action="grip" data-id="${html(track.id)}" data-position="${position}" title="${html(canReorder() ? 'Drag to change order. Press Enter to set the position.' : 'Drag the track to a tab.')}" aria-label="${html(gripLabel)}">${icon('grip')}</button></td>
      <td class="pick-column"><input type="checkbox" data-select="${html(track.id)}" aria-label="Select ${html(name)}" ${isSelected ? 'checked' : ''}></td>
      <td class="order-cell">${count(position + 1)}</td>${values}
      <td class="more-column"><button class="row-more" type="button" data-action="track-menu" data-id="${html(track.id)}" data-position="${position}" aria-expanded="false" aria-label="Actions for ${html(name)}">${icon('more')}</button></td>
    </tr>`;
  }).join('');
  let empty = '';
  if (!tableRows) {
    let heading = query.trim() ? 'No tracks match your search' : 'No tracks';
    let detail = query.trim() ? 'Enter a different search term.' : mode === 'playlists'
      ? 'Use Finder to add tracks to a playlist.' : 'This folder has no tracks.';
    if (!query.trim() && mode === 'folders' && source === 'personal' && liveLibraryUrl && !liveSnapshot) {
      heading = localScanFailed ? 'Cannot read the music folder' : 'Reading your music folder';
      detail = localScanFailed ? 'Check that the local Workbench server and music folder are available.'
        : 'Your tracks will appear here when the scan finishes.';
    }
    empty = `<div class="empty-state">${icon(query.trim() ? 'search' : 'library')}<h2>${heading}</h2><p>${detail}</p>${mode === 'playlists' && !query.trim() ? '<button class="button" type="button" data-action="mode" data-id="folders">Open Finder</button>' : ''}</div>`;
  }
  grid.innerHTML = `<table class="track-table" style="min-width:${tableWidth}px" aria-label="Tracks"><colgroup><col style="width:28px"><col style="width:34px"><col style="width:39px">${columnGroup}<col style="width:36px"></colgroup><thead><tr><th class="grip-column"><span class="visually-hidden">Drag</span></th>${selectionHeader}<th class="order-header" scope="col">${numberHead}</th>${cells}<th class="more-column"><span class="visually-hidden">Track actions</span></th></tr></thead><tbody>${tableRows}</tbody></table>${empty}`;
  const selectAll = grid.querySelector('[data-select-all]');
  selectAll.indeterminate = !allSelected && visible.some(({ track }) => selected.has(track.id));
  if (scrollTop) grid.scrollTop = 0;
  renderFooter({ total, matches, visible });
}

function renderFooter(rows = getRows()) {
  const footer = workbench.querySelector('.grid-footer');
  if (!footer) return;
  const { total, matches, visible } = rows;
  const range = matches ? `${count(page * pageSize + 1)}–${count(page * pageSize + visible.length)} of ${count(matches)} tracks` : '0 tracks';
  const folderHint = library.playlists.length ? 'Drag tracks to a folder tab to plan a move or to a playlist tab to add tracks.' : 'Drag tracks to a folder tab to plan a move.';
  const hint = mode === 'folders' ? folderHint : canReorder()
    ? 'Drag rows to set the order. Drag to a playlist tab to add tracks.' : 'Clear the search and sort to drag rows in order.';
  const navigation = matches > pageSize
    ? `<button class="page-button" type="button" data-action="page" data-id="prev" aria-label="Previous page" ${page === 0 ? 'disabled' : ''}>${icon('left')}</button><button class="page-button" type="button" data-action="page" data-id="next" aria-label="Next page" ${(page + 1) * pageSize >= matches ? 'disabled' : ''}>${icon('right')}</button>` : '';
  footer.innerHTML = `<div class="footer-main">${selected.size
    ? `<strong>${labelCount(selected.size, 'track')} selected</strong><button class="text-button" type="button" data-action="add-selected">Add to playlist</button>${mode === 'playlists' ? '<button class="text-button" type="button" data-action="move-selected">Move to playlist</button>' : '<button class="text-button" type="button" data-action="plan-selected">Plan folder move</button>'}`
    : `<span class="footer-message${stateNotice ? ' notice' : ''}">${html(stateNotice || (total ? hint : ''))}</span>`}</div><div class="footer-count"><span>${range}</span>${navigation}</div>`;
}

function renderViewChange() {
  render();
  workbench.querySelector('.grid-scroll').scrollTo(0, 0);
}

function changeCollection(id) {
  if (mode === 'folders') folderId = id;
  else playlistId = id;
  resetView();
  renderViewChange();
  workbench.querySelector('.collection-tab.current')?.focus();
}

function selectTrack(input) {
  if (input.checked) selected.add(input.dataset.select);
  else selected.delete(input.dataset.select);
  workbench.querySelectorAll('[data-select]').forEach((check) => {
    check.checked = selected.has(check.dataset.select);
    check.closest('tr').classList.toggle('selected', check.checked);
  });
  const checks = [...workbench.querySelectorAll('[data-select]')];
  const all = workbench.querySelector('[data-select-all]');
  all.checked = checks.length > 0 && checks.every((check) => check.checked);
  all.indeterminate = !all.checked && checks.some((check) => check.checked);
  renderFooter();
}

function showMenu(anchor, content, label) {
  if (menu?.anchor === anchor) {
    hideMenu(true);
    return;
  }
  hideMenu();
  const panel = document.createElement('div');
  panel.className = 'menu-panel';
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', label);
  panel.innerHTML = content;
  document.body.append(panel);
  anchor.setAttribute('aria-expanded', 'true');
  const rect = anchor.getBoundingClientRect();
  const bounds = panel.getBoundingClientRect();
  panel.style.left = `${Math.max(8, Math.min(rect.right - bounds.width, innerWidth - bounds.width - 8))}px`;
  panel.style.top = `${rect.bottom + bounds.height + 8 < innerHeight ? rect.bottom + 5 : Math.max(8, rect.top - bounds.height - 5)}px`;
  menu = { anchor, panel };
  panel.querySelector('button, input')?.focus();
}

function hideMenu(restoreFocus = false) {
  if (!menu) return;
  const { anchor, panel } = menu;
  panel.remove();
  anchor.setAttribute('aria-expanded', 'false');
  if (restoreFocus) anchor.focus();
  menu = null;
}

const menuButton = (action, label, id = '', position = '') => `<button type="button" data-action="${action}" data-id="${html(id)}" data-position="${html(position)}">${html(label)}</button>`;

function openDialog(title, content) {
  if (!dialog.open) dialogOrigin = menu?.anchor ?? document.activeElement;
  hideMenu();
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${html(title)}</h2><button class="icon-button" type="button" data-action="close-dialog" aria-label="Close">${icon('close')}</button></div>${content}<p id="dialog-error" class="dialog-error" role="alert" hidden></p>`;
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('[autofocus]')?.focus();
}

function errorMessage(error) {
  const message = dialog.querySelector('#dialog-error');
  if (!message) return;
  message.textContent = error instanceof Error ? error.message : String(error);
  message.hidden = false;
}

function showImport() {
  openDialog('Import library', `<p>Use a library JSON file from the Mac scanner or a backup. This browser stores your library.</p>
    ${library.warnings?.length ? `<p><button class="text-button" type="button" data-action="scan-messages">View ${labelCount(library.warnings.length, 'scan message')}</button></p>` : ''}
    <input type="file" id="library-file" accept=".json,application/json" hidden>
    <div class="dialog-actions double">${source === 'personal' || personal ? `<button type="button" class="button" data-action="switch-source" data-id="${source === 'personal' ? 'sample' : 'personal'}">${source === 'personal' ? 'Open sample library' : 'Open local library'}</button>` : ''}
      <button type="button" class="button primary" data-action="choose-file" autofocus>Choose file</button></div>`);
}

function showScanMessages() {
  const warnings = library.warnings ?? [];
  openDialog('Scan messages', `<ul class="scan-messages">${warnings.map((warning) => `<li>${html(warning)}</li>`).join('')}</ul>`);
}

async function importLibrary(file) {
  if (!file) return;
  const chooseFile = dialog.querySelector('[data-action="choose-file"]');
  chooseFile.disabled = true;
  chooseFile.textContent = 'Importing';
  try {
    const snapshot = libraryFile.parseLibrary(await file.text());
    const imported = liveSnapshot ? libraryFile.restoreEdits(liveSnapshot, snapshot, { keepRekordboxMetadata: true }) : snapshot;
    await saveQueue.catch(() => {});
    await libraryFile.saveLibrary(imported);
    libraryRevision += 1;
    personal = imported;
    dialog.close();
    switchSource('personal');
    describe('Library imported.');
  } catch (error) {
    errorMessage(error);
  } finally {
    chooseFile.disabled = false;
    chooseFile.textContent = 'Choose file';
    const input = dialog.querySelector('#library-file');
    if (input) input.value = '';
  }
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportFile(kind) {
  hideMenu(true);
  try {
    if (kind === 'backup') {
      download('music-library.json', `${JSON.stringify(library, null, 2)}\n`, 'application/json');
      describe('Library backup exported.');
      return;
    }
    const playlist = currentPlaylist();
    if (!playlist) return;
    const name = playlist.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'playlist';
    if (kind === 'xml') download(`${name}.xml`, libraryFile.exportRekordboxXml(library, playlist.id), 'application/xml');
    else download(`${name}.m3u8`, libraryFile.exportM3u8(library, playlist.id), 'application/vnd.apple.mpegurl');
    describe('Playlist exported.');
  } catch (error) {
    describe(error.message);
  }
}

function showTrackDetails(id) {
  const track = trackById.get(id);
  if (!track) return;
  const fields = columns.filter(({ key }) => !['title', 'absolutePath', 'relativePath'].includes(key));
  const items = fields.map((column) => {
    const value = rowValue(track, column.key);
    const formatted = column.key === 'sizeBytes' && value != null ? `${formatColumn(column, value)} (${count(value)} bytes)` : formatColumn(column, value);
    return `<div><dt>${column.label}</dt><dd>${html(formatted)}</dd></div>`;
  });
  const paths = columns.filter(({ key }) => ['absolutePath', 'relativePath'].includes(key));
  const pathItems = paths.map((column) => `<div><dt>${column.label}</dt><dd class="file-path">${html(formatColumn(column, track[column.key]))}</dd></div>`);
  const planned = library.movePlans?.find(({ trackId }) => trackId === id);
  const planItem = planned ? `<div><dt>Planned folder</dt><dd>${html(folderName(planned.folderId))}</dd></div>` : '';
  const rekordboxDetails = [
    ['Tempo points', track.tempo, { Inizio: 'Time', Bpm: 'BPM', Metro: 'Meter', Battito: 'Beat' }],
    ['Cue positions', track.positionMarks, { Name: 'Name', Type: 'Type', Start: 'Start', End: 'End', Num: 'Number', Red: 'Red', Green: 'Green', Blue: 'Blue' }],
  ].filter(([, marks]) => marks?.length).map(([label, marks, labels]) =>
    `<details class="track-marks"><summary>${count(marks.length)} ${label.toLowerCase()}</summary><ol>${marks.map((mark) => `<li>${Object.entries(labels).filter(([key]) => typeof mark[key] === 'string' || typeof mark[key] === 'number').map(([key, name]) => `${name} ${html(mark[key])}`).join(' · ')}</li>`).join('')}</ol></details>`);
  openDialog(trackName(track), `<dl class="details-grid">${items.join('')}${planItem}</dl><dl class="details-grid wide">${pathItems.join('')}</dl>${rekordboxDetails.join('')}`);
}

function showNewPlaylist(ids = [], operation = 'add') {
  openDialog('New playlist', `<form data-form="new" data-ids="${html(JSON.stringify(ids))}" data-operation="${operation}"><label class="field">Playlist name<input name="name" required maxlength="120" autofocus></label><div class="dialog-actions"><button class="button" type="button" data-action="close-dialog">Cancel</button><button class="button primary" type="submit">Create playlist</button></div></form>`);
}

function handleNewPlaylist(name, ids, operation) {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Enter a playlist name.');
  if (library.playlists.some((playlist) => !playlist.folderPath?.length && playlist.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase())) {
    throw new Error('A playlist with this name already exists.');
  }
  const id = crypto.randomUUID();
  const trackIds = ids.filter((trackId) => trackById.has(trackId));
  if (operation === 'move' && currentPlaylist()) {
    const moving = new Set(trackIds);
    const origin = currentPlaylist();
    origin.trackIds = origin.trackIds.filter((trackId) => !moving.has(trackId));
  }
  library.playlists.push({ id, name: trimmed, folderPath: [], trackIds });
  save();
  dialog.close();
  mode = 'playlists';
  changeCollection(id);
  describe('Playlist created.');
}

function formOptions(items) {
  return items.map(({ id, name }) => `<option value="${html(id)}">${html(name)}</option>`).join('');
}

function showAddTracks(ids, operation) {
  const candidates = library.playlists.filter(({ id }) => mode !== 'playlists' || id !== playlistId);
  const verb = operation === 'move' ? 'Move' : 'Add';
  const title = `${verb} to playlist`;
  if (candidates.length === 0) {
    showNewPlaylist(ids, operation);
    return;
  }
  const options = formOptions(candidates.map((playlist) => ({ id: playlist.id, name: playlistName(playlist) })));
  openDialog(title, `<form data-form="playlist" data-operation="${operation}" data-ids="${html(JSON.stringify(ids))}"><label class="field">Destination playlist<select name="destination" autofocus>${options}</select></label><div class="dialog-actions"><button class="button" type="button" data-action="close-dialog">Cancel</button><button class="button primary" type="submit">${verb} ${labelCount(ids.length, 'track')}</button></div></form>`);
}

function addTracks(ids, destination, operation = 'add') {
  const target = library.playlists.find(({ id }) => id === destination);
  if (!target || (mode === 'playlists' && destination === playlistId)) return;
  const existing = new Set(target.trackIds);
  const added = ids.filter((id) => trackById.has(id) && !existing.has(id));
  target.trackIds.push(...added);
  if (operation === 'move') {
    const moving = new Set(ids);
    const origin = currentPlaylist();
    if (origin) origin.trackIds = origin.trackIds.filter((id) => !moving.has(id));
  }
  save();
  selected.clear();
  renderTracks();
  if (operation === 'move') describe(`${labelCount(ids.length, 'track')} moved to ${target.name}.`);
  else if (added.length) describe(`${labelCount(added.length, 'track')} added to ${target.name}.`);
  else describe(`These tracks are already in ${target.name}.`);
}

function removeFromPlaylist(id, position) {
  const playlist = currentPlaylist();
  if (playlist?.trackIds[position] !== id) return;
  playlist.trackIds.splice(position, 1);
  selected.clear();
  save();
  renderTracks();
  describe(`Track removed from ${playlist.name}.`);
}

function showPosition(id, position) {
  const track = trackById.get(id);
  const playlist = currentPlaylist();
  if (!track || !playlist || playlist.trackIds[position] !== id) return;
  openDialog('Set playlist position', `<p>${html(trackName(track))}</p><form data-form="position" data-position="${position}"><label class="field">Position in ${html(playlist.name)}<input name="position" type="number" min="1" max="${playlist.trackIds.length}" required value="${position + 1}" autofocus></label><div class="dialog-actions"><button class="button" type="button" data-action="close-dialog">Cancel</button><button class="button primary" type="submit">Set position</button></div></form>`);
  dialog.querySelector('[name="position"]').select();
}

function setPosition(from, to) {
  const playlist = currentPlaylist();
  if (!playlist || from === to || from < 0 || to < 0 || from >= playlist.trackIds.length || to >= playlist.trackIds.length) return;
  const [trackId] = playlist.trackIds.splice(from, 1);
  playlist.trackIds.splice(to, 0, trackId);
  sort = null;
  query = '';
  workbench.querySelector('#track-search').value = '';
  const nextPage = Math.floor(to / pageSize);
  const pageChanged = nextPage !== page;
  page = nextPage;
  save();
  renderTracks({ scrollTop: pageChanged });
  const grip = workbench.querySelector(`[data-action="grip"][data-position="${to}"]`);
  grip?.focus();
  describe(`Track moved to position ${count(to + 1)}.`);
}

function showPlan(ids) {
  const options = formOptions(library.folders.map((folder) => ({ id: folder.id, name: folderName(folder.id) })));
  openDialog('Plan folder move', `<p>The plan lists a new location. Your Mac files stay in their current folders.</p><form data-form="plan" data-ids="${html(JSON.stringify(ids))}"><label class="field">Destination folder<select name="destination" autofocus>${options}</select></label><div class="dialog-actions"><button class="button" type="button" data-action="close-dialog">Cancel</button><button class="button primary" type="submit">Save plan</button></div></form>`);
}

function planMoves(ids, destination) {
  const plans = new Map((library.movePlans ?? []).map(({ trackId, folderId: target }) => [trackId, target]));
  let changed = 0;
  for (const id of ids) {
    const track = trackById.get(id);
    if (!track) continue;
    if (track.folderId === destination) changed += Number(plans.delete(id));
    else if (plans.get(id) !== destination) {
      plans.set(id, destination);
      changed += 1;
    }
  }
  library.movePlans = [...plans].map(([trackId, folderId]) => ({ trackId, folderId }));
  save();
  selected.clear();
  render();
  describe(changed ? 'Folder move plan saved.' : 'These tracks are already in this folder or have this plan.');
}

function showMovePlans() {
  const plans = library.movePlans ?? [];
  const planRows = plans.map(({ trackId, folderId }) => {
    const track = trackById.get(trackId);
    if (!track) return '';
    return `<li><div><strong>${html(trackName(track))}</strong><span>${html(folderName(track.folderId) || 'Unknown folder')}${icon('arrow')}${html(folderName(folderId))}</span></div><button class="icon-button" type="button" data-action="discard-plan" data-id="${html(trackId)}" aria-label="Remove plan for ${html(trackName(track))}">${icon('close')}</button></li>`;
  }).join('');
  openDialog('Folder moves', `<p>${plans.length ? 'Your Mac files stay in their current folders.' : 'Drag tracks to a Finder tab to plan a folder move.'}</p>${plans.length ? `<ul class="plan-list">${planRows}</ul>` : ''}`);
}

function showTrackMenu(button, id, position) {
  const playlist = mode === 'playlists';
  const menuButtons = [menuButton('details', 'View track details', id), menuButton('add-track', 'Add to playlist', id)];
  if (playlist) {
    menuButtons.push(menuButton('move-track', 'Move to playlist', id), menuButton('position', 'Set playlist position', id, position), menuButton('remove-track', 'Remove from playlist', id, position));
  } else menuButtons.push(menuButton('plan-track', 'Plan folder move', id));
  showMenu(button, menuButtons.join(''), 'Track actions');
}

function onAction(button) {
  const { action, id, position } = button.dataset;
  switch (action) {
    case 'import': showImport(); break;
    case 'scan-messages': showScanMessages(); break;
    case 'choose-file': dialog.querySelector('#library-file').click(); break;
    case 'switch-source':
      libraryRevision += 1;
      dialog.close();
      switchSource(id);
      break;
    case 'export': {
      const formats = mode === 'playlists' && currentPlaylist()
        ? menuButton('download', 'Rekordbox XML', 'xml') + menuButton('download', 'M3U8 playlist', 'm3u8') : '';
      showMenu(button, formats + menuButton('download', 'Library backup (JSON)', 'backup'), 'Export');
      break;
    }
    case 'download': exportFile(id); break;
    case 'columns':
      showMenu(button, `<div class="column-options">${columns.map(({ key, label }) => `<label><input type="checkbox" data-column="${key}" ${visibleColumns.has(key) ? 'checked' : ''} ${key === 'title' ? 'disabled' : ''}>${label}</label>`).join('')}</div>`, 'Visible columns');
      break;
    case 'mode':
      if (mode !== id) {
        mode = id;
        resetView();
        renderViewChange();
        workbench.querySelector('.mode-button.active').focus();
      }
      break;
    case 'tab': changeCollection(id); break;
    case 'new-playlist': showNewPlaylist(); break;
    case 'close-dialog': dialog.close(); break;
    case 'details': showTrackDetails(id); break;
    case 'track-menu': showTrackMenu(button, id, Number(position)); break;
    case 'add-track': showAddTracks([id], 'add'); break;
    case 'add-selected': showAddTracks(orderedSelection(), 'add'); break;
    case 'move-track': showAddTracks([id], 'move'); break;
    case 'move-selected': showAddTracks(orderedSelection(), 'move'); break;
    case 'remove-track': hideMenu(); removeFromPlaylist(id, Number(position)); break;
    case 'grip':
      if (mode === 'playlists') showPosition(id, Number(position));
      else showPlan([id]);
      break;
    case 'position': showPosition(id, Number(position)); break;
    case 'plan-track': showPlan([id]); break;
    case 'plan-selected': showPlan(orderedSelection()); break;
    case 'moves': showMovePlans(); break;
    case 'discard-plan':
      library.movePlans = (library.movePlans ?? []).filter(({ trackId }) => trackId !== id);
      save();
      render();
      showMovePlans();
      break;
    case 'sort':
      sort = { key: id, ascending: sort?.key !== id || !sort.ascending };
      page = 0;
      renderTracks({ scrollTop: true });
      workbench.querySelector(`[data-action="sort"][data-id="${id}"]`)?.focus();
      break;
    case 'sort-order':
      sort = null;
      page = 0;
      renderTracks({ scrollTop: true });
      workbench.querySelector('[data-action="sort-order"]')?.focus();
      break;
    case 'page':
      page += id === 'next' ? 1 : -1;
      renderTracks({ scrollTop: true });
      workbench.querySelector(`[data-action="page"][data-id="${id}"]:not(:disabled)`)?.focus();
      break;
  }
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (menu && !menu.panel.contains(event.target) && menu.anchor !== button) hideMenu();
  if (button) {
    onAction(button);
    return;
  }
  if (event.target.closest('input, label')) return;
  const row = event.target.closest('[data-track-id]');
  const check = row?.querySelector('[data-select]');
  if (check) {
    check.checked = !check.checked;
    selectTrack(check);
  }
});

document.addEventListener('change', (event) => {
  const input = event.target;
  if (input.id === 'library-file') importLibrary(input.files[0]);
  if (input.hasAttribute('data-select')) selectTrack(input);
  if (input.hasAttribute('data-select-all')) {
    workbench.querySelectorAll('[data-select]').forEach((check) => {
      if (input.checked) selected.add(check.dataset.select);
      else selected.delete(check.dataset.select);
    });
    renderTracks();
    workbench.querySelector('[data-select-all]').focus();
  }
  if (input.dataset.column) {
    if (input.checked) visibleColumns.add(input.dataset.column);
    else visibleColumns.delete(input.dataset.column);
    try { localStorage.setItem('music-workbench-columns', JSON.stringify([...visibleColumns])); } catch { /* Optional setting. */ }
    renderTracks();
  }
});

workbench.addEventListener('input', (event) => {
  if (event.target.id !== 'track-search') return;
  query = event.target.value;
  page = 0;
  selected.clear();
  stateNotice = '';
  renderTracks({ scrollTop: true });
});

dialog.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const fields = new FormData(form);
  const kind = form.dataset.form;
  try {
    const ids = JSON.parse(form.dataset.ids || '[]');
    if (kind === 'new') {
      handleNewPlaylist(fields.get('name'), ids, form.dataset.operation);
      return;
    }
    dialog.close();
    if (kind === 'playlist') addTracks(ids, fields.get('destination'), form.dataset.operation);
    if (kind === 'plan') planMoves(ids, fields.get('destination'));
    if (kind === 'position') setPosition(Number(form.dataset.position), Number(fields.get('position')) - 1);
  } catch (error) {
    errorMessage(error);
  }
});

dialog.addEventListener('close', () => {
  if (dialogOrigin?.isConnected) dialogOrigin.focus();
  dialogOrigin = null;
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menu) hideMenu(true);
  if (dialog.open || !(event.target instanceof Element) || event.target.matches('input, select, textarea') || event.ctrlKey || event.metaKey) return;
  if (event.key === '/') {
    event.preventDefault();
    workbench.querySelector('#track-search')?.focus();
  }
  const tab = event.target.closest('[role="tab"]');
  if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(tab);
    const choices = { Home: 0, End: tabs.length - 1, ArrowLeft: (index - 1 + tabs.length) % tabs.length, ArrowRight: (index + 1) % tabs.length };
    event.preventDefault();
    changeCollection(tabs[choices[event.key]].dataset.id);
  }
  const grip = event.target.closest('[data-action="grip"]');
  if (grip && mode === 'playlists' && event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    const position = Number(grip.dataset.position);
    setPosition(position, position + (event.key === 'ArrowUp' ? -1 : 1));
  }
});

function clearDropMarkers() {
  workbench.querySelectorAll('.drop-target, .drop-before, .drop-after').forEach((element) => element.classList.remove('drop-target', 'drop-before', 'drop-after'));
}

function showDropTray(visible) {
  const tray = workbench.querySelector('.drop-tray');
  if (tray) tray.hidden = !visible;
}

function dropTarget(element) {
  const tab = element.closest('[data-drop]');
  if (tab && (mode === 'folders' || tab.dataset.id !== playlistId)) return tab;
  const row = element.closest('[data-track-id]');
  if (canReorder() && drag.ids.length === 1 && row && Number(row.dataset.position) !== drag.position) return row;
  return null;
}

function dropsAfterRow(row, clientY) {
  const { top, height } = row.getBoundingClientRect();
  return clientY >= top + height / 2;
}

workbench.addEventListener('wheel', (event) => {
  const rail = event.target.closest('.collection-tabs, .drop-tray-targets');
  if (!rail || !event.deltaY || event.deltaX || rail.scrollWidth <= rail.clientWidth) return;
  rail.scrollLeft += event.deltaY;
  event.preventDefault();
}, { passive: false });

workbench.addEventListener('dragstart', (event) => {
  const row = event.target.closest('[data-track-id]');
  if (!row) return;
  const { trackId, position } = row.dataset;
  const ids = selected.has(trackId) ? orderedSelection() : [trackId];
  drag = { ids, position: Number(position), target: null };
  event.dataTransfer.effectAllowed = 'copyMove';
  event.dataTransfer.setData('text/plain', labelCount(ids.length, 'track'));
  row.classList.add('drag-source');
  showDropTray(true);
});

function markDropTarget(event) {
  if (!drag) return;
  const target = dropTarget(event.target);
  const destination = target?.dataset.drop;
  if (!target) {
    if (drag.target) clearDropMarkers();
    drag.target = null;
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = destination === 'playlist' ? 'copy' : 'move';
  if (drag.target !== target) clearDropMarkers();
  drag.target = target;
  if (destination) {
    target.classList.add('drop-target');
    return;
  }
  const after = dropsAfterRow(target, event.clientY);
  target.classList.toggle('drop-after', after);
  target.classList.toggle('drop-before', !after);
}

// The pointer can be released on entry before the first dragover.
workbench.addEventListener('dragenter', markDropTarget);
workbench.addEventListener('dragover', (event) => {
  if (!drag) return;
  const rail = event.target.closest('.collection-tabs, .drop-tray-targets');
  if (rail && rail.scrollWidth > rail.clientWidth) {
    const railBounds = rail.getBoundingClientRect();
    if (event.clientX > railBounds.right - 32) rail.scrollLeft += 20;
    if (event.clientX < railBounds.left + 32) rail.scrollLeft -= 20;
  }
  markDropTarget(event);
});

workbench.addEventListener('dragleave', (event) => {
  if (!drag?.target || (event.relatedTarget instanceof Node && drag.target.contains(event.relatedTarget))) return;
  if (drag.target.contains(event.target)) {
    clearDropMarkers();
    drag.target = null;
  }
});

workbench.addEventListener('drop', (event) => {
  if (!drag) return;
  const target = dropTarget(event.target);
  if (!target) return;
  event.preventDefault();
  const { ids, position } = drag;
  clearDropMarkers();
  drag = null;
  showDropTray(false);
  if (target.dataset.drop === 'playlist') addTracks(ids, target.dataset.id);
  else if (target.dataset.drop === 'folder') planMoves(ids, target.dataset.id);
  else {
    const targetPosition = Number(target.dataset.position);
    setPosition(position, targetPosition + Number(dropsAfterRow(target, event.clientY)) - Number(position < targetPosition));
  }
});

workbench.addEventListener('dragend', () => {
  drag = null;
  clearDropMarkers();
  showDropTray(false);
  workbench.querySelector('.drag-source')?.classList.remove('drag-source');
});

indexLibrary();
render();

async function pollLocalLibrary() {
  try {
    if (source !== 'personal' || drag || dialog.open || menu) return;
    const headers = { 'X-Workbench-Library': '1' };
    if (liveETag) headers['If-None-Match'] = liveETag;
    const response = await fetch(liveLibraryUrl, { headers, cache: 'no-store' });
    if (response.status === 304) {
      if (localScanFailed) {
        localScanFailed = false;
        describe('Music folder connected.');
      }
      return;
    }
    if (!response.ok) throw new Error('Cannot read the music folder.');
    const fresh = libraryFile.parseLibrary(await response.text());
    if (source !== 'personal' || drag || dialog.open || menu) return;

    const search = workbench.querySelector('#track-search');
    const searchRange = search === document.activeElement ? [search.selectionStart, search.selectionEnd, search.selectionDirection] : null;
    const merged = libraryFile.restoreEdits(fresh, personal, { keepRekordboxMetadata: true });
    const added = liveSnapshot ? fresh.tracks.filter(track => !trackById.has(track.id)).length : 0;
    liveSnapshot = fresh;
    liveETag = response.headers.get('ETag');
    localScanFailed = false;
    personal = library = merged;
    if (folderId && !library.folders.some(folder => folder.id === folderId)) folderId = '';
    indexLibrary();
    selected = new Set([...selected].filter(id => trackById.has(id)));
    stateNotice = '';
    render();
    if (searchRange) {
      const input = workbench.querySelector('#track-search');
      input.focus();
      input.setSelectionRange(...searchRange);
    }
    if (added > 0) describe(`${labelCount(added, 'track')} added from your music folder.`);
  } catch {
    if (!localScanFailed && source === 'personal' && !drag && !dialog.open && !menu) {
      localScanFailed = true;
      if (!library.tracks.length) renderTracks();
      describe('Could not refresh the music folder. Workbench will try again.');
    }
  } finally {
    setTimeout(pollLocalLibrary, 4000);
  }
}

const initialRevision = libraryRevision;
libraryFile.loadLibrary().then((saved) => {
  if (saved && libraryRevision === initialRevision) {
    personal = saved;
    switchSource('personal');
  }
}).catch(() => { describe('This browser could not open the saved library.'); }).finally(() => {
  if (liveLibraryUrl) void pollLocalLibrary();
});
