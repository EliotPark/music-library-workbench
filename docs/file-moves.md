# Plan for file moves

File moves require a separate implementation after approval. The scan and the browser already use JSON to pass file information between the Mac and the website. The browser can save folder plans in this JSON.

## Local service

Run the service on the Mac that contains the music files. Serve the website from the same loopback address during a move. GitHub Pages can still publish the website. A local copy gives the service a fixed origin for file operations. [GitHub Pages overview](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), [Chrome loopback access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)

Bind the service to loopback. Validate the host and origin. Use a session token for write requests. Keep the list of allowed music roots in local settings.

## File record

Give each track a library ID. Store the current path and the Rekordbox track ID as different values. Record the file identity, size, and modification time when the service makes a move plan. Keep path aliases in the journal so a later scan can find the moved track.

## Preview and apply

1. In the folder view, select the folder plans to preview.
2. The browser sends each track ID and destination folder ID to the local service.
3. The service resolves each ID to a path in the scanned library.
4. The service shows the old path, new path, and any conflicts.
5. Select **Apply** for the changes you approve.
6. The service checks the plan again. It reports each completed move and each error.

Require a preview ID for each apply request. Recheck the file identity and the destination. Reject a path that leaves an allowed root or passes through a symbolic link. Treat existing files and equivalent names on case-insensitive volumes as conflicts.

## Write files and recover from errors

Write a local journal entry before each move. Use an atomic move on the same volume. Use a method that fails when the destination exists. For a move between volumes, copy to a temporary file in the destination folder. Verify the copy before you set its final name and remove the source.

Lock each file while a move runs. Record the result under the preview ID. If a request repeats, return the recorded result. If the service stops during a move, inspect the source and destination before any retry.

To undo a move, check that the file at the new path still has the recorded identity. Check that the old path is free. Preview the reverse move. Apply it only after confirmation.

## Update Rekordbox

Rekordbox stores a path for each track. After a move, use Rekordbox **Auto Relocate** or **Relocate** to update that path. Export a fresh XML file after Rekordbox finds the tracks. Scan again to verify the new paths.

If Rekordbox cannot find a track, use the journal to find the old path and the new path. If necessary, preview a reverse move. [Rekordbox manual, pages 23–24](https://cdn.rekordbox.com/files/20260807093645/rekordbox7.2.18_manual_EN.pdf#page=23)

## Tests before use

Use a separate test folder. Test name conflicts, case changes, Unicode names, symbolic links, file changes after preview, volume changes, repeated requests, and interrupted moves. Test Rekordbox relocation with a copy of a small playlist. Compare its cue points, beat grid, playlist order, and path with the original.
