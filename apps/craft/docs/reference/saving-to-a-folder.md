# Saving to a folder (`src/core/recordingFolder.ts`, ESCSUITE-530)

A take otherwise lives only in the browser's storage for the site (IndexedDB) until someone
clicks Download, and the browser may delete that storage (Safari's seven-day rule, clearing site
data, eviction under storage pressure; see `/limitations`). Where the browser has the File System
Access API's directory picker (`window.showDirectoryPicker`, not Baseline: Chrome and Edge on a
computer and other Chromium-based browsers; per MDN's browser-compat-data also Chrome for Android
132+, Android WebView 132+ and Samsung Internet 29+, untested there; not Firefox, Safari or any
browser on iOS/iPadOS), the user can choose a folder once, and every take saved after that is
also written there as ordinary files. The library works exactly as before: the folder holds a copy.

## The setting (`components/RecordingFolderSetting/`, `hooks/useRecordingFolder.ts`)

- **Only where it can work.** `canSaveToFolder()` is the picker's presence and `!isEmbedded()`,
  the rule Float controls use (Chromium refuses the picker in a cross-origin frame, and CRAFT
  cannot tell a host's origin apart reliably, so any frame is left out). Where it is false, `RecordingFolderSetting` renders nothing at all, so
  Firefox, Safari, every iOS/iPadOS browser and an embedded CRAFT see no setting and no change.
  There is deliberately no desktop-only gate: Chromium on Android 132+ has the picker, so it sees
  the setting; that path is unverified (no automated test runs a phone build).
- **Opt-in.** A checkbox, "Save recordings to a folder", in its own sidebar section under the
  library. Off by default. Ticking it calls `chooseFolder()` straight from the click (the picker
  needs transient user activation, so nothing is awaited first); a cancelled picker (`AbortError`)
  leaves it off, and any other failure raises `folderNotChosen` ("No folder was chosen: …").
  Unticking forgets the folder; the files already in it stay. If the browser's storage refuses
  that write, the box stays ticked and `folderNotForgotten` says so ("Still saving recordings to
  the folder — it could not be turned off: …"). "Change folder…" picks again.
- **Remembered across reloads.** The handle is kept in the shared database's `settings` store
  under `craft:recordingFolder` (a `FileSystemDirectoryHandle` is structured-cloneable), so no
  `DB_VERSION` change. The picker is opened with `mode: 'readwrite'`, `id: 'escapecraft-recordings'`
  (Chromium reopens there next time) and `startIn: 'videos'`.
- **Permission can lapse.** After a reload Chromium may answer `queryPermission({ mode:
  'readwrite' })` with `prompt`, and `requestPermission` needs a click. The setting reads the
  permission on mount and whenever `recordingFolder` reports a change (`subscribeFolder`: a folder
  chosen or forgotten, permission asked for, a copy that found it gone). When it is not
  `granted` the line reads `Not saving to “<folder>” until you allow it again.` and an
  "Allow again" button calls `allowFolder` from its own click. A request refused outright (no
  activation) answers `denied`. Granted, the line reads `Saving each recording to “<folder>”.`

## The copy (`useRecordingSave`)

- **Partial saves and retries** (ESCSUITE-685). A partial save names the missing
  tracks and keeps the temporary copy. Recover adds the missing parts and reads
  the original library bytes and marks for any parts already saved. A retry that
  adds nothing makes no new folder copy. A failed primary save writes nothing.
- **After the library write.** When the save adds media to the library,
  `useRecordingSave` hands `copyTakeToFolder` the files that reached the library: the primary
  first, then each companion part that was stored (a part lost to `SEPARATE_TRACK_NOT_SAVED` is
  not written). The default name is `recordedFileName(name, createdAt, type)`, exactly what that
  row's own Download uses: `.webm`, or `.mp4` for a take recorded as MP4 (ESCSUITE-704). A separate-tracks take writes `recording_<stamp>.webm`,
  `…_webcam.webm`, `…_microphone.webm`, `…_system_audio.webm`. A recovered take (ESCSUITE-466)
  goes through the same save and is copied too. A save that fails writes nothing.
- **One available name for the whole take** (ESCSUITE-686). The local timestamp can repeat,
  even an hour apart when the clocks change. If the primary, any companion or the marks name
  already exists, even for a track this take lacks, CRAFT tries `recording_<stamp>-2`, then
  `-3` and so on, up to 1,000 choices. Every part uses the same number, for example
  `recording_<stamp>-2_webcam.webm`. Manual downloads keep their usual names.
  Tabs on the same origin hold an exclusive Web Lock for that timestamp from the first
  check through the last write and any cleanup. A lock refusal or an unreadable folder
  stops the copy. Web Locks cannot coordinate with other sites or native programs.
- **Repeated recovery.** The shared settings store keeps the journal ID and chosen stem of
  the last 64 successful recovery copies under `craft:recoveredFolderStems`. On a retry,
  CRAFT checks the entire set against that hint and compares the bytes in 1 MiB chunks.
  An exact match needs no writes. If a file changed, the set is incomplete, or the hint
  is missing, CRAFT keeps the old files and looks for a fresh name.
- **Marks beside the take** (ESCSUITE-577). A take with marks (ESCSUITE-567) also gets a text
  file after its media, named after the primary with `_marks.txt` (`recording_<stamp>_marks.txt`),
  one `m:ss Mark N` line per mark (`marksFileText`: seconds floored, minutes past 59 rather than
  hours, the form a chapter list takes), so the marks outlive the library as the take does and can
  be read beside the offline editor. `useRecordingSave` passes the same `marks` it stores on the
  primary. A take without marks gets no extra file. The marks file is one more file of the take:
  it is counted in `folderCopyFailed`'s "N of its M files" and fails on its own like any other.
- **Not awaited.** Writing a long take to disk can take a while and the library already has it,
  so the save returns (and the controller goes back to idle) without waiting for the copy.
- **Its progress is shown (ESCSUITE-579).** The copy goes through `trackFolderCopy`
  (`core/folderCopyStatus.ts`), which counts copies still running and keeps the folder the last
  finished one landed in. The setting (`hooks/useFolderCopyStatus.ts`) draws a status line under
  "Saving each recording to …", a polite live region (`role="status"`, `aria-live="polite"`)
  present, empty, whenever a folder is on: `Saving to folder…` while any copy runs, then
  `Saved to “<folder>”.` A failed copy leaves the line empty (its notice says why, as below), and
  choosing, forgetting or allowing the folder again clears "Saved to". While a copy runs and a
  folder is on, a `beforeunload` listener makes closing or reloading the tab ask first; it is a
  count, not a flag, so two takes copying at once keep the guard until the last ends, and it is
  removed when the setting unmounts. With no folder chosen the "copy" only reads that setting, so
  nothing is shown or guarded.
- **It never asks.** The copy only reads the permission: at save time there is no click to ask
  from. Not `granted`, it writes nothing and fails with "permission to write there has lapsed".
- **Whole files or none.** CRAFT rechecks each name before creating the file and writes
  through `createWritable()`. A successful `close()` commits the file. On failure it aborts
  the stream and tries to remove the empty file it created, checking again before each retry
  in case another program has written to it. Every file is tried independently.
- **One notice.** A failure raises one notice through the usual channel (`folderCopyFailed`):
  `Saved in your library, but not copied to the folder “<folder>”: <reason>.`, or `… but 1 of its
  4 files was not copied …` when only some failed. Reasons: permission lapsed (`prompt`/`denied`,
  `NotAllowedError`, `SecurityError`, with "Press “Allow again” under “Save recordings to a
  folder” to give it back"), `QuotaExceededError` "the disk is full", `NotFoundError` "the folder
  was moved or deleted", `NoModificationAllowedError`/`InvalidStateError` "another program is
  using the file", anything else in its own words. The console has each file's error. The copy
  finishes after the save, on the same single channel. A partial save keeps the warning
  that lists the missing tracks, with any folder failure logged separately. Otherwise the folder
  notice replaces one the save raised (`NOT_SEEKABLE`) in the rare take that has both.

## Testing

- Unit: `core/recordingFolder.test.ts` (against `test/doubles/pickedFolder.ts`, an in-memory
  directory whose writable commits on `close()`), the ESCSUITE-530 block in
  `hooks/useRecordingSave.test.ts` (names match Download, every part of a separate-tracks take, a
  lapsed permission and a failed write leave the take listed with one notice; a take that lost a
  part keeps the missing-track warning when its folder copy fails too. The copy is
  counted as running until it lands), and
  `components/RecordingFolderSetting/RecordingFolderSetting.test.tsx` (ESCSUITE-579: with the
  double's `writeGate` holding writes, the status line, the `beforeunload` guard across several
  copies and on unmount, a failed copy, and a folder change).
- E2E: every e2e config launches Chromium without its local file pickers
  (`apps/e2e/utils/filePickers.ts`), so `showDirectoryPicker` is missing and every other spec
  sees no setting. `apps/e2e/tests/regressions/ESCSUITE-530.spec.ts` puts a stand-in picker back
  over the origin-private file system (as ESCSUITE-470's spec does for the save picker), answers
  the permission calls from a localStorage flag so a case can reload into a lapsed permission,
  and checks the folder's files against each row's real download (names and sizes), for a plain
  take and a separate-tracks take; a lapsed permission and a full disk leave the take in the
  library with the notice and nothing in the folder; and without the stand-in there is no
  setting. `ESCSUITE-579.spec.ts` holds the take's writes on a gate and checks the status line
  ("Saving to folder…", then "Saved to “<folder>”.") and that a dispatched `beforeunload` is
  cancelled only while the copy runs. `ESCSUITE-686.spec.ts` saves two simultaneous takes
  in separate tabs during the repeated hour in Denver, then checks each file against the
  corresponding WebM download and checks which file owns the marks.
- Unverified: the offline single-file build (`file://`). Chromium offers the picker there (checked:
  `showDirectoryPicker` is a function on a `file://` page and IndexedDB opens), so the setting
  appears, but remembering a real picked folder and writing to it from a `file://` page have not
  been tested; `/limitations` says so. A real picker dialog and Chromium's real permission
  prompts are not exercised by any automated test.
