import { lstat, link, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseLibrary } from '../src/library.js';
import { mergeRekordbox, readRekordbox, restoreEdits } from './rekordbox.js';
import { publishSheets } from './sheets.js';

const usage = [
  'npm run scan -- --root <folder> [--rekordbox <file.xml>] [--previous <backup.json>] --out <new-file.json>',
  'npm run sheets -- --input <file.json> --spreadsheet <id> --credentials <account.json>',
].join('\n');

async function loadSnapshot(path) {
  return parseLibrary(await readFile(path, 'utf8'));
}

async function writeSnapshot(destination, data) {
  const temporaryDirectory = await mkdtemp(join(dirname(destination), '.mlw-temp-'));
  try {
    const temporary = join(temporaryDirectory, 'snapshot.json');
    await writeFile(temporary, data, { mode: 0o600, flag: 'wx' });
    await link(temporary, destination);
  } finally {
    await rm(temporaryDirectory, { force: true, recursive: true });
  }
}

async function scan(args) {
  const { values: options } = parseArgs({ args, options: {
    root: { type: 'string' }, rekordbox: { type: 'string' },
    previous: { type: 'string' }, out: { type: 'string' },
  } });
  if (!options.root || !options.out || extname(options.out).toLowerCase() !== '.json') {
    throw new Error('Set --root and a new .json path in --out.\n' + usage);
  }
  const destination = resolve(options.out);
  if (await lstat(destination).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  })) throw new Error('The output file exists. Select a new path.');
  const selectedRoot = resolve(options.root);
  const root = await realpath(selectedRoot);
  const previous = options.previous ? await loadSnapshot(options.previous) : null;
  const exported = options.rekordbox ? await readRekordbox(options.rekordbox) : null;
  const { scanLibrary } = await import('./scan.js');
  console.log('Reading the music folder.');
  let library = await scanLibrary(root);
  if (exported) library = mergeRekordbox(library, exported, root, selectedRoot);
  if (previous) library = restoreEdits(library, previous, { keepRekordboxMetadata: !exported });
  const data = JSON.stringify(library);
  parseLibrary(data);
  await writeSnapshot(destination, data + '\n');
  console.log(`Saved ${library.tracks.length} tracks, ${library.folders.length} folders and ${library.playlists.length} playlists.`);
  for (const warning of library.warnings) console.warn(warning);
}

async function sheets(args) {
  const { values: options } = parseArgs({ args, options: {
    input: { type: 'string' }, spreadsheet: { type: 'string' }, credentials: { type: 'string' },
  } });
  if (!options.input || !options.spreadsheet || !options.credentials) {
    throw new Error('Set --input, --spreadsheet and --credentials.\n' + usage);
  }
  const library = await loadSnapshot(options.input);
  const credentials = JSON.parse(await readFile(options.credentials, 'utf8'));
  await publishSheets(library, options.spreadsheet, credentials);
  console.log('Updated the three Music Library Workbench tabs.');
}

const [command, ...args] = process.argv.slice(2);
try {
  if (args.includes('--help') || !command) console.log(usage);
  else if (command === 'scan') await scan(args);
  else if (command === 'sheets') await sheets(args);
  else throw new Error(usage);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
