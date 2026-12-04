# Music Library Workbench

Music Library Workbench shows your Mac music folders and Rekordbox playlists in one track table. It can also send your track list to Google Sheets.

## Start the website

Install Node.js 18 or later. Use a current LTS version for a new installation. Install Python 3 to read an XML export from Rekordbox.

Open Terminal in the project folder. Run this command.

```sh
npm run dev
```

Open [the local Workbench](http://127.0.0.1:4173/music-library-workbench/). The server uses the first available folder in this order: `~/Desktop/Music`, `~/Desktop/Spotify`, then `~/Music`. It picks up track changes while it runs. Add files to that folder or any of its subfolders and they appear in **Finder** after the next refresh. Use **Import > Open sample library** to try the demo.

Set `MLW_MUSIC_ROOT` before starting the server to use a different folder. The published GitHub Pages site supports manual imports.

## Import a library or Rekordbox playlists

1. On your Mac, make a private folder for the library data.
2. In Rekordbox, select **File > Export Collection in xml format**. Save the XML file in the private folder. [Rekordbox 7 FAQ](https://rekordbox.com/en/support/faq/rekordbox7/#faq-84655)
3. In Terminal, run the scan. Set `--root` to the folder that contains your music.
4. In Music Library Workbench, select **Import > Choose file**.
5. Open the JSON file that the scan made.

This example scans the Music folder. Change the paths if your files are in a different location.

```sh
mkdir -p "$HOME/Documents/Music Library Data"
npm run scan -- --root "$HOME/Desktop/Music" \
  --rekordbox "$HOME/Documents/Music Library Data/rekordbox.xml" \
  --out "$HOME/Documents/Music Library Data/library.json"
```

You can omit `--rekordbox` for a scan of your music files and folders. Use a new JSON file name for every scan. The website opens the JSON file in your browser.

### Data in the table

- **Mac folders.** The scan reads the file name, size, and folder. The folder can show how you group the track by genre.
- **Rekordbox.** XML can supply the track title, artist, album, BPM, key, genre, rating, and other values. The XML also lists the playlists and the tracks in them. [Rekordbox XML format](https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf)
- **Music file tags.** Tags can supply values such as title, artist, and genre. The available tags depend on the file format. Rekordbox can also calculate BPM and key. [Rekordbox manual, pages 13–14](https://cdn.rekordbox.com/files/20260807093645/rekordbox7.2.18_manual_EN.pdf#page=13)

The folder and the track genre are separate values. The scan uses the file path to match Rekordbox entries with local files. Entries outside the scanned folder can still appear in playlists.

The XML export can contain cue points and beat grids. Workbench keeps this data in the library JSON and Rekordbox XML exports. The XML format has no fields for waveforms or My Tag. [Rekordbox XML format](https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf)

Rekordbox can show My Tag values in **Comments**. Workbench shows those values if the XML export contains them in **Comments**. [Rekordbox manual, page 31](https://cdn.rekordbox.com/files/20260807093645/rekordbox7.2.18_manual_EN.pdf#page=31)

## Edit a playlist

1. Select **Playlists**.
2. Select a playlist tab.
3. Drag a track to a different playlist tab to add it to that playlist.
4. To change the order in the open playlist, clear the search.
5. Select the **#** column.
6. Drag a track up or down.

In **Finder**, select a folder tab to see its tracks. Playlist tabs appear when you start a drag. You can also select **Add to playlist** in the track actions menu.

The playlist track actions menu has **Move to playlist**, **Remove from playlist**, and **Set playlist position**. Use **Columns** to show more track data. Use **View track details** to see data for one track.

The website saves edits in this browser. Select **Export > Library backup (JSON)** to make a backup. Keep the JSON outside the GitHub repository. It can contain local file paths and other private data.

In **Finder**, drag a track to a folder tab to save a plan. Select **Folder moves** to review the plans. See the [file move plan](docs/file-moves.md) for the future local service.

### Refresh your library

1. Select **Export > Library backup (JSON)**.
2. If the Rekordbox library changed, export a new collection XML file.
3. Run the scan with the browser export as `--previous`.
4. Open the new JSON file in the website.

```sh
npm run scan -- --root "$HOME/Desktop/Music" \
  --rekordbox "$HOME/Documents/Music Library Data/rekordbox.xml" \
  --previous "$HOME/Documents/Music Library Data/browser-backup.json" \
  --out "$HOME/Documents/Music Library Data/library-refresh.json"
```

The backup supplies track lists and track order for existing playlists. The new XML can supply new playlists. The scan also keeps folder plans when it can still find the track and the destination folder. If you omit `--rekordbox`, the backup supplies the last Rekordbox data for tracks that it can match.

The local website and GitHub Pages have separate browser storage. Use a JSON export to transfer the library between them.

### Send a playlist to Rekordbox

1. Select the playlist in Music Library Workbench.
2. Select **Export > M3U8 playlist**.
3. In Rekordbox, select **File > Import > Import Playlist**.
4. Open the M3U8 file. Rekordbox adds a playlist.
5. Select the track order column (**#**). Compare the order with the website.

The export writes the paths in the saved playlist order. The file dates are independent of the playlist positions. [Rekordbox manual, page 40](https://cdn.rekordbox.com/files/20260807093645/rekordbox7.2.18_manual_EN.pdf#page=40)

To use XML instead, select **Export > Rekordbox XML**. In Rekordbox, enable **rekordbox xml** under **Preferences > View > Layout**. Set **Imported Library** under **Preferences > Advanced > Database** to the exported XML. Open the XML tree. Drag the playlist into **Playlists**. Check the track order. [Rekordbox manual, pages 19 and 46](https://cdn.rekordbox.com/files/20260807093645/rekordbox7.2.18_manual_EN.pdf#page=19), [XML playlist import](https://cdn.rekordbox.com/files/20260807093645/rekordbox7.2.18_manual_EN.pdf#page=46)

## Send the library to Google Sheets

1. In Google Cloud, enable the Google Sheets API. [Google API setup](https://developers.google.com/workspace/guides/enable-apis)
2. Create a service account. Save its JSON key outside the project folder. [Google credentials guide](https://developers.google.com/workspace/guides/create-credentials)
3. Create a Google spreadsheet for the library.
4. Share that spreadsheet with the service account email address. Give the account **Editor** access.
5. Copy the spreadsheet ID from the address. The ID is the part between `/d/` and `/edit`.
6. Run this command. Replace `SHEET_ID` with your spreadsheet ID.

```sh
npm run sheets -- --input "$HOME/Documents/Music Library Data/library.json" \
  --spreadsheet SHEET_ID \
  --credentials "$HOME/Documents/Music Library Data/service-account.json"
```

The command creates three tabs named **MLW Tracks**, **MLW Playlist Order**, and **MLW Folder Plans**. On later runs, it replaces the values in those tabs. It writes names, track data, and folder paths relative to the music folder. Keep any manual edits on another tab. [Google Sheets API](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/batchUpdate)

To send updated playlist data, use the JSON file from the website as the input. Run the command again when you want to update the spreadsheet.

## Publish through GitHub Pages

1. Create an empty GitHub repository for this project.
2. Push the project to `main`. Use only the contents of this project folder.
3. In the repository, open **Settings > Pages**.
4. Under **Build and deployment**, set **Source** to **GitHub Actions**.
5. Open **Actions > Publish GitHub Pages**.
6. Select **Run workflow**.
7. After the workflow completes, open the website address in **Settings > Pages**.

The Pages build includes the demo library. Your browser can open a library file when you select it. Keep audio files, library exports, and service account keys out of Git. [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

For a new repository, run these commands from this project folder. Replace the example GitHub address with your repository address. Check the file list before you commit.

```sh
git init -b main
git add .
git diff --cached --name-only
git commit -m "Add Music Library Workbench"
git remote add origin https://github.com/OWNER/REPOSITORY.git
git push -u origin main
```

Run these checks from the project folder before you push a change.

```sh
npm test
npm run build
```

The track table uses the Rekordbox Collection as a design reference. [Rekordbox manual, pages 7–9](https://cdn.rekordbox.com/files/20260807093645/rekordbox7.2.18_manual_EN.pdf#page=7)

## Change the code

- The `src` folder has the browser code and styles.
- The `local` folder has the scan, upload, and site commands.
- The `test` folder has the automated tests.
- The `.github/workflows` folder has the GitHub Pages workflow.

## Transfer work from Claude

If code is in a local Claude Code project, open that folder and copy the source files or Git commits that you want to transfer. If the work is in Claude Code on the web, review the branch or download the files. For a Claude chat, download the files from that chat and save the decisions that apply to this project. [Claude Code sessions](https://code.claude.com/docs/en/how-claude-code-works), [Claude web branches](https://code.claude.com/docs/en/claude-code-on-the-web), [Claude account exports](https://support.claude.com/en/articles/9450526-export-your-claude-data)

Import transferred code on a separate Git branch. Review the changed files. Run the tests and build. For library data, use the original Rekordbox XML or a Workbench JSON export. If Claude holds the only copy of a track list, first save it as CSV or JSON with one row per track. Keep the full folder path and playlist order so a conversion can match tracks correctly.

## File moves

The browser saves playlist edits. Finder folders show where files are on the Mac. The [file move plan](docs/file-moves.md) describes the local service that could apply folder changes after you approve development.
