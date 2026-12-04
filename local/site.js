import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { copyFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { liveLibrary } from './live-library.js';

const project = fileURLToPath(new URL('..', import.meta.url));
const sitePath = '/music-library-workbench/';
const sourceTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
]);

async function publicFiles(directory) {
  const entries = await readdir(join(directory, 'src'), { withFileTypes: true, recursive: false });
  return [
    'index.html',
    ...entries.filter(entry => entry.isFile() && /^[a-z0-9_-]+\.(js|css|svg)$/i.test(entry.name))
      .map(entry => 'src/' + entry.name),
  ];
}

async function build() {
  const files = await publicFiles(project);
  if (!files.includes('src/main.js') || !files.includes('src/styles.css')) {
    throw new Error('Website files are missing.');
  }
  const output = resolve(project, 'dist');
  await rm(output, { force: true, recursive: true });
  await mkdir(join(output, 'src'), { recursive: true });
  await Promise.all(files.map(file => copyFile(join(project, file), join(output, file))));
  console.log(`Built ${files.length} public files in dist.`);
}

async function serve(directory, prefix) {
  const files = new Set(await publicFiles(directory));
  const desktopFolders = ['Music', 'Spotify'].map(name => join(homedir(), 'Desktop', name));
  const root = process.env.MLW_MUSIC_ROOT ?? desktopFolders.find(existsSync) ?? join(homedir(), 'Music');
  const readSnapshot = liveLibrary(resolve(root));
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url, 'http://127.0.0.1').pathname;
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(404).end('Page not found.');
        return;
      }
      if (path === '/' || path === sitePath.slice(0, -1)) {
        response.writeHead(302, { Location: sitePath, 'Cache-Control': 'no-store' }).end();
        return;
      }
      const base = path.startsWith(sitePath) ? sitePath : prefix;
      if (!path.startsWith(base)) {
        response.writeHead(404).end('Page not found.');
        return;
      }
      const file = path.slice(base.length) || 'index.html';
      if (file === 'local-library') {
        const { host, origin, 'sec-fetch-site': fetchSite, 'x-workbench-library': requestLibrary } = request.headers;
        const port = server.address().port;
        if ((host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) ||
            (origin && origin !== `http://${host}`) || (fetchSite && fetchSite !== 'same-origin') || requestLibrary !== '1') {
          response.writeHead(403).end();
          return;
        }
        let snapshot;
        try {
          snapshot = await readSnapshot();
        } catch {
          response.writeHead(503, { 'Cache-Control': 'no-store' }).end('Cannot read the music folder.');
          return;
        }
        const status = request.headers['if-none-match'] === snapshot.tag ? 304 : 200;
        response.writeHead(status, { ETag: snapshot.tag, 'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        response.end(status === 304 || request.method === 'HEAD' ? undefined : snapshot.body);
        return;
      }
      if (!files.has(file)) {
        response.writeHead(404).end('Page not found.');
        return;
      }
      let body = await readFile(join(directory, file));
      if (file === 'index.html') {
        body = body.toString().replace("connect-src 'none'", "connect-src 'self'")
          .replace('</head>', '  <meta name="workbench-live-library" content="./local-library">\n  </head>');
      }
      response.writeHead(200, {
        'Content-Type': sourceTypes.get(file.slice(file.lastIndexOf('.'))),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(500).end('Cannot read the page.');
    }
  });
  const port = Number(process.env.MLW_PORT ?? 4173);
  server.listen(port, '127.0.0.1', () => {
    console.log(`Open http://127.0.0.1:${server.address().port}${sitePath}`);
  });
}

const [command, option] = process.argv.slice(2);
if (command === 'build') await build();
else if (command === 'serve') await serve(option === '--dist' ? join(project, 'dist') : project,
  option === '--dist' ? sitePath : '/');
else throw new Error('Use build or serve.');
