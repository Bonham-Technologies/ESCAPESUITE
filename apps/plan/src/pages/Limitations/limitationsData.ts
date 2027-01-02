import { GITHUB_URL } from '../../lib/launch'

/**
 * The hub's "Known limitations" list (ESCSUITE-402). Each entry names where
 * the claim comes from: a document or source file in the repository, a ticket,
 * or an owner ruling. Change an entry only when its source changes, and keep
 * the source beside it.
 */

/** A file in the repository on `main`, as a GitHub URL. Append a repo-relative path. */
export const REPO_FILE_URL = `${GITHUB_URL}/blob/main/`

/** The e2e spec that fails if the hosted build's record, edit and export path leaves the origin. */
export const NETWORK_SILENCE_SPEC_URL = `${REPO_FILE_URL}apps/e2e/tests/production/network-silence.spec.ts`

/**
 * The threat model (ESCSUITE-513): each privacy claim, the control that
 * enforces it, the test that holds it, and the risks it does not cover.
 */
export const THREAT_MODEL_URL = `${REPO_FILE_URL}docs/THREAT-MODEL.md`

/** MDN's documentation, the one outside source: for a browser's own behaviour (ESCSUITE-468). */
export const MDN_URL = 'https://developer.mozilla.org/en-US/docs/'

export interface LimitationSource {
  /** What the reader sees: a file path, a ticket key or a ruling. */
  label: string
  /**
   * A GitHub URL for a repository file, a site path starting with `/` for a
   * page on this site, or an MDN page (`MDN_URL`) for a browser's own
   * behaviour. Omitted for a ticket or ruling that has no public page.
   */
  href?: string
}

export interface Limitation {
  /** Stable anchor id for the section. */
  id: string
  title: string
  /** Plain-language paragraphs. */
  body: string[]
  sources: LimitationSource[]
}

const repoFile = (path: string): LimitationSource => ({ label: path, href: REPO_FILE_URL + path })
const ticket = (key: string): LimitationSource => ({ label: key })

export const LIMITATIONS: Limitation[] = [
  {
    id: 'blur-is-not-redaction',
    title: 'Blur is not redaction',
    body: [
      'ESCAPEARTIST’s Blur softens a region of the video. It hides things at a glance, but it is not safe for secrets: blurred or pixelated text can often be read back, by eye or with software made to do it. Use Redact for passwords, keys, account numbers and personal details.',
      'Redact draws a solid box in one colour over the region. Nothing under it reaches the preview or an exported WebM, MP4 or GIF: the box is painted at full opacity before the frame is encoded, and ESCAPEARTIST will not let a redaction be faded, blurred or made see-through. The blur region’s settings say this and can turn a blur into a redaction. Make sure the box covers what it must for the whole time it is on screen, and keep it on a track above the video it covers: a new redaction is placed there, but a clip on a higher track is drawn over it.',
      'Redaction applies to what you export. A saved ESCAPEARTIST project (.veditor) still holds the original, unredacted video, with the box as a layer on top that anyone with the project can move or delete. Share the export, not the project.',
    ],
    sources: [
      repoFile('apps/artist/docs/reference/overlay-system.md'),
      repoFile('apps/artist/src/store/redaction.ts'),
      ticket('ESCSUITE-565'),
    ],
  },
  {
    id: 'firefox-mp4-sound',
    title: 'Firefox: MP4 files have no sound',
    body: [
      'Firefox has no AAC audio encoder, so an MP4 made in Firefox is silent. That covers both an ESCAPEARTIST MP4 export and an ESCAPECRAFT MP4 download. Both apps say so before you start.',
      'WebM keeps the sound in Firefox, so choose WebM there, or make the MP4 in Chrome, Edge or Safari.',
      'On Linux, Firefox uses the computer’s own H.264 encoder. Without one, ESCAPEARTIST says that this browser cannot make an MP4 and offers WebM and GIF. We measured both in Firefox 153.9 ESR on 2026-12-30: an MP4 with Ubuntu’s ffmpeg installed, and none with the system’s codecs switched off.',
    ],
    sources: [
      repoFile('apps/artist/docs/reference/export-dialog-browser-support.md'),
      repoFile('apps/craft/docs/reference/download-formats.md'),
      repoFile('docs/reference/key-constraints.md'),
      repoFile('apps/e2e/scripts/firefox-esr.mjs'),
      ticket('ESCSUITE-295'),
    ],
  },
  {
    id: 'system-audio',
    title: 'System audio: Chrome and Edge only',
    body: [
      'ESCAPECRAFT can record the sound your computer is playing (system audio) only in Chrome and Edge. In Firefox and Safari you can still record your screen, camera and microphone; the System Audio toggle is turned off there and says why.',
    ],
    sources: [repoFile('docs/reference/key-constraints.md'), repoFile('apps/craft/src/core/permissions.ts')],
  },
  {
    id: 'safari-export-decoding',
    title: 'Safari: exports decode in the page',
    body: [
      'In Chrome, Edge and Firefox, an MP4 export of MP4 sources decodes video in a background worker, so it keeps going at full speed when you switch to another tab.',
      'Safari decodes in the page instead. So does every browser for WebM sources (every ESCAPECRAFT recording is one, except in a browser that records only MP4) and for WebM exports. A browser slows a page down while its tab is hidden, so keep the ESCAPEARTIST tab in front until the export finishes. When an export decodes in the page, its progress line says so.',
    ],
    sources: [repoFile('apps/artist/docs/reference/video-decode-worker.md'), ticket('ESCSUITE-285')],
  },
  {
    id: 'three-hour-exports',
    title: 'Exports over 3 hours are refused',
    body: [
      'One MP4 or WebM export can be at most 3 hours long. The export mixes all of its audio in one block of memory, and the browser refuses a larger block. For a longer timeline, set in and out points and export it in sections; ESCAPEARTIST tells you this instead of starting.',
    ],
    sources: [repoFile('apps/artist/src/core/exportTypes.ts'), ticket('ESCSUITE-367')],
  },
  {
    id: 'storage-quota',
    title: 'Storage space is set by your browser',
    body: [
      'Recordings and projects are kept on your device, in your browser’s own storage (IndexedDB). The browser decides how much space the site gets. When it runs short, ESCAPECRAFT will not start a new recording and ESCAPEARTIST stops importing or saving, and each tells you to delete something first.',
      'Clearing your browser’s data for the site deletes your recordings and projects too, so download or export anything you want to keep.',
    ],
    sources: [
      repoFile('docs/reference/shared-infrastructure.md'),
      repoFile('apps/craft/src/core/storage.ts'),
      repoFile('apps/artist/src/core/storageErrors.ts'),
    ],
  },
  {
    id: 'unfinished-recordings',
    title: 'Recovering an unfinished recording: what it needs and what it can lose',
    body: [
      'ESCAPECRAFT keeps each recording on your device while it records, in the browser’s private storage for the site. If the tab closes or crashes, or the recording ends in an error before it is saved, ESCAPECRAFT offers it back the next time you open it. You can then recover what was recorded into your library, or discard it.',
      'A recovered recording can be missing its last few seconds. The recording is written to the device about once a second and made safe on disk every 2 seconds, so a tab that closes or crashes can lose the last second or so, and a power cut or computer crash a little more.',
      'It needs a browser that lets the page write to the site’s private storage from the background. Where it cannot, for example in some private windows or when ESCAPECRAFT is opened as a file on your computer, ESCAPECRAFT records in memory as before and says the recording is not protected if the tab closes. The same applies in a browser whose built-in recorder writes MP4 rather than WebM, such as older versions of Safari, to a recording of the screen with the webcam overlaid on it and to a sound-only recording: only WebM can be recovered.',
      'While a recording is being saved it briefly takes about twice its size in storage: the copy kept while recording is deleted once the recording is in your library. If storage runs out during a recording, ESCAPECRAFT says so. Depending on the kind of recording, it either stops and keeps what was recorded, or keeps recording in memory without this protection. Recovering a recording needs about its size free in storage again, so free up some space first.',
      'Clearing your browser’s data for the site deletes an unfinished recording too. Nothing is uploaded: the copy stays on your device.',
    ],
    sources: [
      repoFile('apps/craft/docs/reference/crash-safe-takes.md'),
      repoFile('apps/craft/src/core/takeStore.ts'),
      ticket('ESCSUITE-466'),
    ],
  },
  {
    id: 'safari-seven-day-eviction',
    title: 'Safari can delete stored recordings and projects after seven days away',
    body: [
      'Safari, with its cross-site tracking prevention on (the default), deletes the data a site has stored from script, which is where ESCAPECRAFT and ESCAPEARTIST keep your recordings and projects, once you have used Safari for seven days without clicking or tapping on that site. Other browsers delete stored data only when your device runs low on space, or when you clear it.',
      'After your first saved recording, import or project save in a visit, both apps ask the browser to keep their storage, and show its answer (in ESCAPECRAFT under your recordings, in ESCAPEARTIST beside the storage figure in the media library): “Protected from automatic clean-up”, or “Your browser may delete these if it runs low on space; download what you want to keep.” Safari, Chrome and Edge answer by themselves without asking you, and may say no; Firefox asks you. A “protected” answer stops the clean-up when space runs low, but MDN does not document it as stopping the seven-day rule, so download or export anything you want to keep.',
    ],
    sources: [
      {
        label: 'MDN: Storage quotas and eviction criteria',
        href: `${MDN_URL}Web/API/Storage_API/Storage_quotas_and_eviction_criteria`,
      },
      repoFile('packages/shared/src/storage/persistence.ts'),
      ticket('ESCSUITE-468'),
    ],
  },
  {
    id: 'save-recordings-to-a-folder',
    title: 'Saving recordings to a folder: Chrome, Edge and other Chromium browsers only',
    body: [
      'Where the browser lets a site write to a folder you choose, ESCAPECRAFT offers “Save recordings to a folder” under your recordings. Turn it on and pick a folder, and every recording saved after that is also written there as ordinary files, with the same names Download gives them, so it no longer depends on the browser keeping its storage. A recording with marks also gets a text file there listing each mark’s time. Your recordings stay in the library as before. Today that means Chrome and Edge on a computer, and other browsers built on the same engine (Chromium) that have the folder picker. Chrome for Android (version 132 and later) and Samsung Internet (version 29 and later) also have it, but it has not been tested there. Firefox and Safari do not have it, nor does any browser on an iPhone or iPad, so ESCAPECRAFT shows no such setting there and works exactly as before. It is also not offered when ESCAPECRAFT is embedded in another page.',
      'ESCAPECRAFT remembers the folder, but after you reload or reopen it the browser may want your permission again before ESCAPECRAFT can write there. The setting then says so and offers “Allow again”. Until you allow it, recordings are still saved in your library, and each one tells you it was not copied to the folder and why. The same happens if a copy fails, for example because the disk is full or the folder was moved.',
      'Whether it works when ESCAPECRAFT is opened as a file on your computer (the offline download) has not been verified. Chrome offers the folder picker to a page opened from a file, so the setting appears there, but remembering the folder and writing into it from such a page have not been tested.',
    ],
    sources: [
      {
        label: 'MDN: Window.showDirectoryPicker()',
        href: `${MDN_URL}Web/API/Window/showDirectoryPicker`,
      },
      repoFile('apps/craft/docs/reference/saving-to-a-folder.md'),
      repoFile('apps/craft/src/core/recordingFolder.ts'),
      ticket('ESCSUITE-530'),
      ticket('ESCSUITE-577'),
    ],
  },
  {
    id: 'safari-private-browsing',
    title: 'Safari Private Browsing keeps nothing',
    body: [
      'Recording, importing and saving work in a Safari private window. But a private window’s storage is temporary: when you close the window, Safari deletes the recordings and projects in it. Download or export what you want to keep before you close it.',
    ],
    sources: [repoFile('docs/reference/shared-infrastructure.md'), ticket('ESCSUITE-397')],
  },
  {
    id: 'transcribe-captions',
    title: 'Transcribe to captions: with your browser’s on-device recognition, or with a speech model folder you bring',
    body: [
      'ESCAPEARTIST’s Transcribe to captions uses your browser’s own on-device speech recognition, or a speech model you bring as a folder of files (below). Without a folder, the button appears only where the browser has on-device recognition. Today that means Chrome on a computer, and Edge, Opera and Brave, which are built on the same engine, where they have it too. Safari and phones do not have it. Firefox is adding it; the button appears there once your version has it. Other Chromium-based apps that do not identify as Chrome, Edge, Opera or Brave never show it, because asking them can crash the page.',
      'With your browser’s recognition, it listens in real time: a 10-minute timeline takes about 10 minutes, and you can stop it at any point. You pick the language beside the button, starting with your browser’s own; it must be one your browser can recognise on this device. If it cannot, ESCAPEARTIST tells you and does not transcribe.',
      'The first time, your browser may download a speech language pack, which is its on-device recognition model for one language. ESCAPEARTIST asks first, with a notice that names the language, such as “Your browser will download a speech language pack for English (United States) once. Your audio never leaves this device.” The browser downloads the pack itself, from wherever its maker provides it (Chrome gets it from Google). ESCAPEARTIST does not choose, see or pass on that download. Transcribing makes no network request of its own: ESCAPEARTIST downloads nothing for it and sends no audio or captions anywhere. Without a network, transcription works only if the pack is already installed.',
      'With a speech model folder, Transcribe to captions works in any browser on a computer, Firefox and Safari included, with no network and no download: press Speech model… beside the button and choose a folder holding six files that you fetch once and check yourself. ESCAPEARTIST does not include the model and never downloads it. It checks each file’s size and SHA-256 before using it, and names any file that is missing or different: config.json (SHA-256 f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b), generation_config.json (SHA-256 61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0), vocab.json (SHA-256 50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a), encoder_model_quantized.onnx (SHA-256 5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46), decoder_model_merged_quantized.onnx (SHA-256 fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b) and ort-wasm-simd-threaded.wasm (SHA-256 4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d). The first five are the Whisper base model (quantized) from onnx-community/whisper-base on Hugging Face; the last is the WebAssembly runtime from the onnxruntime-web 1.31.1 package. Each is under the licence stated on its model card or package page. The Air-gapped deployment guide gives the address of each file and how to carry them across.',
      'The model runs on your device, in the background, faster than real time on a recent computer; Whisper base is a small model, so names and noisy audio come out less accurately than with a larger one. Nothing is sent anywhere. ESCAPEARTIST does not keep the folder: choose it again each time you open the editor.',
    ],
    sources: [
      repoFile('apps/artist/docs/reference/on-device-transcription.md'),
      repoFile('apps/artist/src/core/speechRecognitionLocal.ts'),
      repoFile('docs/user/offline.md'),
      repoFile('apps/artist/src/core/speechModel/manifest.json'),
      ticket('ESCSUITE-404'),
      ticket('ESCSUITE-607'),
    ],
  },
  {
    id: 'translate-captions',
    title: 'Translate captions: only where the browser has on-device translation',
    body: [
      'ESCAPEARTIST’s Translate captions uses your browser’s own on-device translation, so the button appears only where the browser has it. Today that means Chrome on a computer, from version 138; another browser shows it once it has the same feature. Phones do not have it, and Chromium-based apps that do not identify as Chrome, Edge, Opera or Brave never show it. It translates the captions into a second caption track in the language you pick, with the same timing; you can show, hide and export each language on its own.',
      'The first time you translate between two languages, your browser may download a translation model for that pair. ESCAPEARTIST asks first, with a notice that names both languages, such as “Your browser will download a translation model for English to Spanish once. Your captions never leave this device.” Nothing is downloaded until you confirm, and Cancel downloads nothing. The browser downloads the model itself, from wherever its maker provides it (Chrome gets it from Google). ESCAPEARTIST does not choose, see or pass on that download. Translating makes no network request of its own: ESCAPEARTIST downloads nothing for it and sends no captions anywhere.',
      'Without a network, translation works only if the model for that pair of languages is already installed in that browser profile.',
    ],
    sources: [
      repoFile('apps/artist/docs/reference/on-device-translation.md'),
      repoFile('apps/artist/src/core/translatorLocal.ts'),
      ticket('ESCSUITE-473'),
    ],
  },
  {
    id: 'player-page',
    title: 'Player page: what differs between browsers',
    body: [
      'ESCAPEARTIST’s Player page option writes an HTML page beside the exported video. Opened from the same folder, with no server and no network, it plays the video with switchable captions, the timeline’s markers as chapters and a clickable transcript. The page loads nothing but that video.',
      'In Chrome, Edge and other browsers built on the same engine (Chromium), on a computer, you pick a folder and both files are written into it. The files are named after the project (Talk.webm and Talk.html for a project called Talk), with any character a file name cannot hold, such as / or :, written as _. If the folder already holds files with those names, the new ones get a number (Talk-2.webm and Talk-2.html, and so on), so nothing there is replaced. Firefox and Safari have no folder picker, so the video and the page are two downloads. The browser may ask whether the site may download several files, and if your downloads folder already has a file with the same name, the browser renames the new one (for example Talk (1).webm). The page still looks for the name it was given, so it plays the older file of that name, or says it cannot find its video when that one is not beside it: move the new video and page into a folder of their own, rename the video to the name the page shows, and keep the two files together.',
      'The page plays the video with the browser’s own player, so whoever opens it needs a browser that plays the format you exported; if you are not sure, MP4 plays in more browsers. The captions are drawn by the browser too, so how they look and where they sit differ between browsers. Opening the page from disk is tested in Chromium; Firefox and Safari are not tested.',
      'A caption track that is visible on the timeline is also drawn into the video itself, as in any export. Hide the caption tracks before you export if you want only the page’s captions, which can be switched off.',
    ],
    sources: [
      repoFile('apps/artist/docs/reference/player-page.md'),
      repoFile('apps/e2e/tests/export/player-page.spec.ts'),
      {
        label: 'MDN: Window.showDirectoryPicker()',
        href: `${MDN_URL}Web/API/Window/showDirectoryPicker`,
      },
      ticket('ESCSUITE-564'),
    ],
  },
  {
    id: 'float-controls',
    title: 'Float controls: not in every browser, and not when embedded',
    body: [
      'ESCAPECRAFT’s Float controls keep the timer, level meters and record buttons in a small window on top of whatever you are recording. They need the browser’s Document Picture-in-Picture window. Chrome and Edge have it; Safari does not. In any other browser the Float controls button appears only if that browser has it.',
      'It is also not shown when ESCAPECRAFT is embedded in another page (in an iframe). Open ESCAPECRAFT on its own page to use it.',
    ],
    sources: [repoFile('apps/craft/src/hooks/useFloatingControlsWindow.ts'), ticket('ESCSUITE-400')],
  },
  {
    id: 'speaker-notes',
    title: 'Speaker notes: kept out of a window or tab recording, not out of a whole-screen one',
    body: [
      'ESCAPECRAFT’s speaker notes stay on this device and are never saved into a recording. With Float controls open they show in that small window on top of what you record, and leave the ESCAPECRAFT page; notes typed after the window opened stay on the page until you close and reopen it. When you record a single window or a browser tab, the floating window is not part of it, so your notes stay out of the video.',
      'When you record your whole screen, the recording shows every window on that screen, the floating window and your notes included. Record a window or a tab instead, record a region of the screen that leaves the floating window out (see “Recording a region of the screen” below), or close Float controls first. Where Float controls are not available (see above), the notes stay on the ESCAPECRAFT page, so a recording that shows that page shows them too.',
    ],
    sources: [
      repoFile('apps/craft/docs/reference/speaker-notes.md'),
      repoFile('apps/craft/src/components/SpeakerNotes/SpeakerNotes.tsx'),
      ticket('ESCSUITE-533'),
    ],
  },
  {
    id: 'record-a-region',
    title: 'Recording a region of the screen: what it keeps out, and what it does not',
    body: [
      'With “Record only a region of the screen” turned on, ESCAPECRAFT asks you to draw a region on the preview after you choose what to share, before the countdown. Only that region is recorded: the rest of what you shared never reaches the file, its thumbnail or the copy kept in case the tab closes. It works for a screen-only recording and for one with the webcam overlaid, which is then placed inside the region. With the webcam recorded as a separate file, the screen file is cropped and the webcam file is the whole camera picture, as before. It needs a screen to crop, so it is turned off when Screen is.',
      'The region is a fixed rectangle in what you shared, not a window that follows anything: whatever moves into it while you record is recorded. Your browser still shares the whole screen, window or tab with ESCAPECRAFT, and shows its usual sharing indicator; the region is cropped on your device before anything is saved. For a region recording, ESCAPECRAFT asks your browser not to offer switching what you share while you record. If you resize the shared window or move it to another display while you record, the rest of the recording may be black from that moment: when the size of the shared picture changes, ESCAPECRAFT can no longer be sure which part of the window the region shows, so it records nothing rather than risk recording something outside it. Stop and start a new recording to carry on. Nothing outside the region is recorded.',
      'A region wider than 1280 pixels, recorded with the webcam overlaid, is scaled down to 1280 pixels wide, as a whole-screen recording with the overlay is. The region is remembered until you close or reload the page, and is not stored.',
      'With the webcam overlaid, or in a browser without WebCodecs (such as older versions of Safari and Firefox), where ESCAPECRAFT records with the browser’s built-in recorder, the region is drawn onto a canvas that is recorded. ESCAPECRAFT keeps drawing it while its tab is hidden, but a browser slows a hidden page down, so the recording can be less smooth, or in some browsers only about one frame a second, while the ESCAPECRAFT tab is hidden. Keep the ESCAPECRAFT tab visible, for example in a window of its own, for the smoothest recording.',
    ],
    sources: [
      repoFile('apps/craft/docs/reference/recording-modes.md'),
      repoFile('apps/craft/src/core/captureRegion.ts'),
      repoFile('apps/craft/src/core/hiddenTabTicker.ts'),
      repoFile('apps/e2e/tests/escapecraft/record-region.spec.ts'),
      ticket('ESCSUITE-566'),
    ],
  },
  {
    id: 'offline-lockdown',
    title: 'Offline file: what its lockdown does not cover',
    body: [
      'Each offline file carries a Content-Security-Policy: a rule, written into the top of the file, that the browser enforces. It lets the page load only what is inside the file, and refuses anything the page tries to fetch from or send to a server, with the exceptions below. Verify your download shows how to read it.',
      'It governs the page, not the browser. It does not stop the tab from going to another address, such as a link you click. It does not cover the browser’s own traffic, such as updates, safe-browsing checks, or the speech language pack the browser downloads the first time you transcribe in ESCAPEARTIST. It has no rule for WebRTC peer-to-peer connections, though neither offline app contains WebRTC code. And it does not cover browser extensions, which can read the page and make requests of their own. For a computer that must not reach a network, disconnect the computer.',
      'Because the file contacts no server, ESCAPEARTIST’s ?video= address works there only when it carries the video itself (a data: address). A video address on a server is refused, and the editor says so.',
    ],
    sources: [repoFile('docs/VERIFY.md'), repoFile('scripts/offline-csp.mjs'), ticket('ESCSUITE-467')],
  },
  {
    id: 'air-gapped',
    title: 'On a computer with no network: what works, and what needs a download first',
    body: [
      'Opened from disk, the offline files record, hand a recording to ESCAPEARTIST, edit and export with the network switched off. From disk, ESCAPECRAFT cannot open the editor for you: download the recording and import it into the offline ESCAPEARTIST file. This is tested in Chromium on every change. Every night, recording, the hand-over and exporting are also tested in Firefox’s Extended Support Release (ESR) on Linux. Safari is not tested offline.',
      'Transcribe to captions works with no network, in any browser, once you bring a speech model folder (see Transcribe to captions above). Without one, Transcribe to captions and Translate captions use models your browser downloads: a speech language pack for each language, and a translation model for each pair of languages. With no network they work only if that model was already installed in the same browser profile, so use each one once, for each language you need, before the computer is disconnected. Otherwise ESCAPEARTIST asks first, then says the download failed and adds nothing. We found no documented way to install these browser models without a network.',
      'Opened from disk in Chrome, Edge or another Chromium-based browser, every local HTML file in a browser profile has the same origin, so another HTML file you open from disk can read the recordings and projects the offline files keep. We test this in Chromium. Firefox and Safari are not tested and may keep each local file’s storage separate, so unless you have checked your browser, assume this applies: open only files you trust in that profile, or give the offline tools a profile of their own.',
      'The Air-gapped deployment guide covers checking the files before you carry them across, serving the suite from an internal web server instead, and each browser in turn.',
    ],
    sources: [
      repoFile('docs/user/offline.md'),
      repoFile('apps/e2e/tests/standalone/air-gapped.spec.ts'),
      repoFile('apps/e2e/scripts/firefox-esr.mjs'),
      {
        label: 'MDN: Same-origin policy, file origins',
        href: `${MDN_URL}Web/Security/Same-origin_policy#file_origins`,
      },
      {
        label: 'MDN: Firefox 68 release notes, security',
        href: `${MDN_URL}Mozilla/Firefox/Releases/68#security`,
      },
      ticket('ESCSUITE-531'),
    ],
  },
  {
    id: 'stig-browser',
    title: 'On a browser set up to the DISA Chrome STIG: closing it deletes your recordings and projects',
    body: [
      'Many US government computers have Chrome set up to the DISA Chrome STIG, a published list of browser settings. Recording, editing and exporting work there. But one of its settings (V-245539) keeps what a site stores only while the browser is open, so closing the browser deletes the recordings and projects in it, and your settings. Reloading the page, or closing a tab while another stays open, does not; closing the last tab or window closes the browser.',
      'Before you close the browser, download each recording, and in ESCAPEARTIST use Save Project to keep the project as a file. Both open again next time.',
      'We test this in Chromium on Linux with 38 of the STIG’s 46 settings turned on (Version 2, Release 11) and a test picture and sound, not in Chrome on a managed Windows computer with a real screen or camera. The Air-gapped deployment guide lists what each setting that matters does to the apps, and what we could not test.',
    ],
    sources: [
      repoFile('docs/user/offline.md'),
      repoFile('apps/e2e/tests/stig/journey.spec.ts'),
      repoFile('apps/e2e/tests/stig/persistence.spec.ts'),
      repoFile('apps/e2e/fixtures/stig/chrome-stig-policy.json'),
      ticket('ESCSUITE-654'),
    ],
  },
  {
    id: 'capture-turned-off',
    title: 'Where your organisation turns off screen, camera or microphone capture: ESCAPECRAFT can’t record it',
    body: [
      'Some organisations set Chrome or Edge so that no website can record the screen, the camera or the microphone. The stricter level of the CIS Google Chrome benchmark, a published list of browser settings, turns off all three. With all three off, ESCAPECRAFT can’t record. It says that the browser is blocking the source and points to the guide. Importing, editing and exporting in ESCAPEARTIST still work.',
      'An administrator can leave these settings off and allow recording at the suite’s address alone. The Air-gapped deployment guide gives the exact settings for Chrome and Edge, both for a copy on your own network and for the offline files.',
      'The same message can follow a choice you made in the browser: if you once blocked the camera or the microphone for the site, allow it again in the browser’s settings for this site. We test this in Chromium on Linux, with test devices, not in Chrome or Edge on a managed computer.',
    ],
    sources: [
      repoFile('docs/user/offline.md'),
      repoFile('apps/e2e/tests/cis/recording.spec.ts'),
      repoFile('apps/e2e/tests/cis/editing.spec.ts'),
      ticket('ESCSUITE-737'),
    ],
  },
  {
    id: 'screen-stays-on',
    title: 'Screen-on lock: only while the ESCAPECRAFT tab is visible',
    body: [
      'While ESCAPECRAFT records, and while ESCAPEARTIST exports or transcribes, the app asks your browser to keep the screen on. Browsers give that lock up whenever the tab is hidden, and the app asks for it again when the tab is shown.',
      'So if you record another window and leave ESCAPECRAFT hidden behind it, the screen can still go to sleep, following your system’s power settings. The lock also does not stop your computer sleeping when you close its lid. For a long take with ESCAPECRAFT hidden, lengthen your screen timeout.',
    ],
    sources: [repoFile('packages/shared/src/utils/screenWakeLock.ts'), ticket('ESCSUITE-474')],
  },
  {
    id: 'no-mobile',
    title: 'Phones and tablets are not supported',
    body: [
      'ESCAPE Suite is made for desktop browsers. Its pages may open on a phone or tablet, but recording, editing and exporting there are not supported.',
    ],
    sources: [{ label: 'Owner ruling, 2026-10-01' }],
  },
  {
    id: 'hosted-offline',
    title: 'The hosted site works offline after the first visit, app by app',
    body: [
      'On escapesuite.tech, each app works offline after the first visit. Open the hub, ESCAPECRAFT or ESCAPEARTIST once while you are online and let it finish loading; after that, it opens and works with no connection, recording, editing and exporting included. Each app is saved on its own, so open each one you want while you are online.',
      'It needs a browser with service workers, which current versions of Chrome, Edge, Firefox and Safari have. A private window may not keep the saved copy, or may not allow it at all. The browser may also discard the saved copy, for example when the device runs low on space, or in Safari after about seven days without a visit; open the app online again to save it again.',
      'The saved copy is the app itself. Your recordings, imported files and projects are stored in the browser as before, not by this feature. When a new version is published, the app saves it the next time you open it online, and shows a short “Updated” note.',
      'An app shown inside another page (in an iframe) does not save itself for offline use. The offline build from the Releases page needs no first visit at all.',
    ],
    sources: [repoFile('docs/reference/vercel-deployment.md'), repoFile('scripts/offline.mjs'), ticket('ESCSUITE-469')],
  },
  {
    id: 'hosted-analytics',
    title: 'What the hosted site sends',
    body: [
      'The hosted site (escapesuite.tech) uses Vercel Web Analytics. Our code sends two kinds of record: a page view when a page opens, and a named event when you do certain things, such as “Recording Started”, “Export Completed” or “Tool Launched”.',
      'Every record includes the path of the page you are on, such as /artist/, and never the part of the address after a ? or #. If you came from another site, or another site shows the app inside its own page, the record also includes that site’s address. Browsers normally shorten it to just the site’s name, such as https://example.com/, unless that site asks for more. Vercel also works out your browser, operating system, device type and approximate location (down to the city) from the request itself.',
      'An event adds at most a few short labels and numbers: which tool, which export format, a length in whole seconds, a media type (video, image or audio), and for a failed export its error type and how far it got. Nothing you record, import, type or export is sent, and neither are file names.',
      'A website that embeds ESCAPECRAFT or ESCAPEARTIST in its own page can put its own address, a video’s address, a title, a whole project or a window name into the app’s address after a ?. None of that is sent, and neither is the random ID ESCAPECRAFT adds when it hands a recording to ESCAPEARTIST.',
      'Both kinds of record go to /_vercel/insights/ on escapesuite.tech itself, not to another site. Our code sets no cookies.',
      'A how-to video on a docs page is not a record, and it is the one thing the hosted site loads from another site: its file comes from the project’s GitHub releases (github.com, which hands it on to release-assets.githubusercontent.com), and only when you press play. GitHub sees that request as it sees any download from the project.',
      'The offline build contains no analytics code at all, and makes no network requests. Its built-in lockdown refuses any server address the page tries to load, a video address given to ESCAPEARTIST included (see “Offline file: what its lockdown does not cover”).',
    ],
    sources: [
      repoFile('docs/reference/vercel-analytics.md'),
      repoFile('packages/shared/src/analytics/index.ts'),
      repoFile('packages/shared/src/analytics/beforeSend.ts'),
      repoFile('docs/reference/integration-api.md'),
      repoFile('docs/reference/howto-videos.md'),
      { label: 'Privacy Policy', href: '/privacy' },
    ],
  },
  {
    id: 'network-readout',
    title: 'The request count in ESCAPECRAFT and ESCAPEARTIST: what it can’t see',
    body: [
      'ESCAPECRAFT’s Recording Tips and ESCAPEARTIST’s keyboard shortcuts sheet (press ?) show how many network requests the page has made since it opened, and to which sites, plus how many attempts the site’s Content-Security-Policy blocked. It is the page’s own report: it reads the browser’s Resource Timing list and the browser’s reports of blocked attempts. A copy of the page that had been changed could report anything, so your browser’s developer tools (see “Check it yourself” below) remain the independent check.',
      'The count starts when the app starts. Requests made while the page was still loading are included from the browser’s own record. Attempts blocked while the page was still loading are included where the browser keeps its reports of them, as Chromium-based browsers such as Chrome and Edge do; in a browser that does not, an attempt blocked before the app started is not counted. If this site answers a request by sending it on to another site and the policy blocks that second step, the browser does not tell the page where it was sent on to: the request is counted as one to this site, which it did reach, and the blocked attempt is named after this site. On escapesuite.tech in Chrome, Edge and other Chromium-based browsers, the Connection-Allowlist header (see “Check it yourself”) refuses that second step before the policy is asked, and the browser tells the page nothing of it: there the request is counted, but no blocked attempt is. Loading the page itself is not counted, and neither are data: and blob: addresses, which hold their contents in the address or in the tab’s memory and never leave your computer. A request the browser answers from its own cache, or from the hosted app’s saved offline copy, can still be counted, so the count can include requests that never reached the network.',
      'Resource Timing does not list WebSocket or WebRTC connections, so an open one would not be counted, though a blocked WebSocket attempt is. It lists only this page’s requests: a background worker keeps its own list, so a request a worker makes itself does not appear, and an attempt by a worker that the policy blocks is not counted either. Nor is what the hosted site’s service worker downloads to save the app for offline use (those go to escapesuite.tech too). Another window the app opens is not in this page’s count: the ESCAPEARTIST window “Open in Editor” opens shows its own, and the Float controls window has none. The browser’s own traffic and browser extensions are not seen at all.',
    ],
    sources: [
      repoFile('packages/shared/src/network/networkWatch.ts'),
      { label: 'MDN: PerformanceResourceTiming', href: `${MDN_URL}Web/API/PerformanceResourceTiming` },
      { label: 'MDN: SecurityPolicyViolationEvent', href: `${MDN_URL}Web/API/SecurityPolicyViolationEvent` },
      { label: 'MDN: ReportingObserver', href: `${MDN_URL}Web/API/ReportingObserver` },
      ticket('ESCSUITE-529'),
    ],
  },
]
