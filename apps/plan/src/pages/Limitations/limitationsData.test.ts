import { describe, it, expect } from 'vitest'
import { LIMITATIONS, MDN_URL, NETWORK_SILENCE_SPEC_URL, REPO_FILE_URL } from './limitationsData'

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

describe('LIMITATIONS', () => {
  it('names at least one source for every limitation', () => {
    expect(LIMITATIONS.length).toBeGreaterThan(0)
    for (const limitation of LIMITATIONS) {
      expect(limitation.sources.length, limitation.id).toBeGreaterThan(0)
      for (const source of limitation.sources) {
        expect(source.label.trim(), limitation.id).not.toBe('')
      }
    }
  })

  it('has unique ids, so each section can be linked to', () => {
    const ids = LIMITATIONS.map((limitation) => limitation.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  // ESCSUITE-402's list: each limitation the page must state, found by its
  // source rather than its wording, so a copy edit does not break the test.
  it.each([
    ['firefox-mp4-sound', 'apps/artist/docs/reference/export-dialog-browser-support.md'],
    ['system-audio', 'docs/reference/key-constraints.md'],
    ['safari-export-decoding', 'apps/artist/docs/reference/video-decode-worker.md'],
    ['three-hour-exports', 'apps/artist/src/core/exportTypes.ts'],
    ['storage-quota', 'docs/reference/shared-infrastructure.md'],
    ['safari-private-browsing', 'docs/reference/shared-infrastructure.md'],
    ['hosted-analytics', 'docs/reference/vercel-analytics.md'],
    // ESCSUITE-445
    ['transcribe-captions', 'apps/artist/docs/reference/on-device-transcription.md'],
    // ESCSUITE-473
    ['translate-captions', 'apps/artist/docs/reference/on-device-translation.md'],
    ['float-controls', 'apps/craft/src/hooks/useFloatingControlsWindow.ts'],
    ['unfinished-recordings', 'apps/craft/docs/reference/crash-safe-takes.md'],
    // ESCSUITE-474
    ['screen-stays-on', 'packages/shared/src/utils/screenWakeLock.ts'],
    // ESCSUITE-530
    ['save-recordings-to-a-folder', 'apps/craft/docs/reference/saving-to-a-folder.md'],
    // ESCSUITE-531
    ['air-gapped', 'docs/user/offline.md'],
    // ESCSUITE-533
    ['speaker-notes', 'apps/craft/docs/reference/speaker-notes.md'],
    // ESCSUITE-564
    ['player-page', 'apps/artist/docs/reference/player-page.md'],
    // ESCSUITE-566
    ['record-a-region', 'apps/craft/docs/reference/recording-modes.md'],
    // ESCSUITE-654
    ['stig-browser', 'docs/user/offline.md'],
    // ESCSUITE-737
    ['capture-turned-off', 'docs/user/offline.md'],
  ])('lists %s with its source document %s', (id, path) => {
    const limitation = LIMITATIONS.find((l) => l.id === id)
    expect(limitation).toBeDefined()
    expect(limitation!.sources.map((s) => s.href)).toContain(REPO_FILE_URL + path)
  })

  it.each([
    ['firefox-mp4-sound', 'ESCSUITE-295'],
    ['safari-export-decoding', 'ESCSUITE-285'],
    ['three-hour-exports', 'ESCSUITE-367'],
    ['safari-private-browsing', 'ESCSUITE-397'],
    ['transcribe-captions', 'ESCSUITE-404'],
    ['translate-captions', 'ESCSUITE-473'],
    ['float-controls', 'ESCSUITE-400'],
    ['unfinished-recordings', 'ESCSUITE-466'],
    ['screen-stays-on', 'ESCSUITE-474'],
    ['save-recordings-to-a-folder', 'ESCSUITE-530'],
    ['air-gapped', 'ESCSUITE-531'],
    ['speaker-notes', 'ESCSUITE-533'],
    ['player-page', 'ESCSUITE-564'],
    ['stig-browser', 'ESCSUITE-654'],
    ['capture-turned-off', 'ESCSUITE-737'],
  ])('lists %s with its ticket %s', (id, ticket) => {
    const limitation = LIMITATIONS.find((l) => l.id === id)
    expect(limitation!.sources.some((s) => s.label.startsWith(ticket))).toBe(true)
  })

  // ESCSUITE-659: a ticket's status goes stale (ESCSUITE-295 was "parked" long
  // after it closed), so a label names the ticket and nothing else.
  it('gives no ticket a status in its label', () => {
    const tickets = LIMITATIONS.flatMap((l) => l.sources).filter((s) => s.label.startsWith('ESCSUITE-'))
    expect(tickets.length).toBeGreaterThan(0)
    for (const { label } of tickets) expect(label).toMatch(/^ESCSUITE-\d+$/)
  })

  // ESCSUITE-564: the per-browser differences of the player page.
  it('says where the player page picks a folder, what a download can rename, and what is untested', () => {
    const body = LIMITATIONS.find((l) => l.id === 'player-page')!.body.join(' ')
    expect(body).toMatch(/Chromium\), on a computer, you pick a folder/)
    expect(body).toMatch(/Firefox and Safari have no folder picker, so the video and the page are two downloads/)
    expect(body).toMatch(/renames the new one/)
    expect(body).toMatch(/tested in Chromium; Firefox and Safari are not tested/)
    expect(body).toMatch(/Hide the caption tracks before you export/)
  })

  // ESCSUITE-466: name every take that is not kept, and what a full disk asks of the user.
  // ESCSUITE-530: which browsers can save recordings to a folder, that a lapsed
  // permission loses no recording, and that the offline file is unverified.
  it('says where saving to a folder works, what a lapsed permission does, and what is unverified', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'save-recordings-to-a-folder')!
    const body = entry.body.join(' ')
    // MDN browser-compat-data: showDirectoryPicker in Chrome and Edge 86,
    // Chrome for Android 132, Samsung Internet 29; not Firefox, not Safari
    // (nor any browser on iPhone or iPad, which all use Safari's engine).
    expect(entry.title).not.toMatch(/computer only/)
    expect(body).not.toMatch(/phones do not have it/)
    expect(body).toMatch(/Chrome and Edge on a computer/)
    expect(body).toMatch(/Chrome for Android \(version 132 and later\) and Samsung Internet \(version 29 and later\) also have it, but it has not been tested there/)
    expect(body).toMatch(/Firefox and Safari do not have it, nor does any browser on an iPhone or iPad/)
    expect(body).toMatch(/same names Download gives them/)
    expect(body).toMatch(/Allow again/)
    expect(body).toMatch(/still saved in your library/)
    expect(body).toMatch(/opened as a file on your computer \(the offline download\) has not been verified/)
    expect(entry.sources.some((s) => s.href?.endsWith('Web/API/Window/showDirectoryPicker'))).toBe(true)
  })

  it('says which recordings are not kept for recovery, and that recovering needs space free', () => {
    const body = LIMITATIONS.find((l) => l.id === 'unfinished-recordings')!.body.join(' ')
    expect(body).toMatch(/writes MP4 rather than WebM, such as older versions of Safari/)
    expect(body).toMatch(/only WebM can be recovered/)
    expect(body).toMatch(/free up some space first/)
    expect(body).toMatch(/Nothing is uploaded/)
  })

  // ESCSUITE-474: the screen-on lock holds only while the tab is visible.
  it('says the screen-on lock holds only while the ESCAPECRAFT tab is visible', () => {
    const limitation = LIMITATIONS.find((l) => l.id === 'screen-stays-on')!
    expect(limitation.title).toMatch(/only while the ESCAPECRAFT tab is visible/)
    expect(limitation.body.join(' ')).toMatch(/hidden/)
  })

  // ESCSUITE-445: claim only what ARTIST's own doc and notice claim.
  it('states what the transcription language pack is and that no audio leaves the device', () => {
    const body = LIMITATIONS.find((l) => l.id === 'transcribe-captions')!.body.join(' ')
    expect(body).toMatch(/Chrome on a computer, and Edge, Opera and Brave/)
    expect(body).toMatch(/real time/)
    expect(body).toMatch(/speech language pack/)
    expect(body).toMatch(/download/)
    // ARTIST's notice (languagePackNotice in apps/artist/src/core/transcriptionLanguage.ts) for en-US, word for word; plan cannot import ARTIST.
    expect(body).toContain(
      '“Your browser will download a speech language pack for English (United States) once. Your audio never leaves this device.”'
    )
    expect(body).not.toMatch(/browser language only/i)
  })

  // ESCSUITE-473: the vendor download, the notice word for word, and air-gapped use.
  it('states what the translation model download is, that it waits for consent, and the offline limit', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'translate-captions')!
    const body = entry.body.join(' ')
    // ARTIST's notice (translationModelNotice in apps/artist/src/core/translationLanguage.ts) for en → es; plan cannot import ARTIST.
    expect(body).toContain(
      '“Your browser will download a translation model for English to Spanish once. Your captions never leave this device.”'
    )
    expect(body).toMatch(/Nothing is downloaded until you confirm, and Cancel downloads nothing/)
    expect(body).toMatch(/Chrome gets it from Google/)
    expect(body).toMatch(/Translating makes no network request of its own/)
    expect(body).toMatch(/Without a network, translation works only if the model for that pair of languages is already installed/)
    expect(body).toMatch(/Chrome on a computer, from version 138/)
  })

  it('scopes the transcription privacy claim to transcribing, and does not date the browser list', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'transcribe-captions')!
    const body = entry.body.join(' ')
    expect(entry.title).toBe(
      'Transcribe to captions: with your browser’s on-device recognition, or with a speech model folder you bring'
    )
    expect(body).toMatch(/Transcribing makes no network request of its own/)
    expect(body).toMatch(/sends no audio or captions anywhere/)
    expect(body).not.toMatch(/anything else anywhere/)
    expect(body).toMatch(/Firefox is adding it; the button appears there once your version has it/)
    expect(body).not.toMatch(/released versions/)
    expect(body).toMatch(/tells you and does not transcribe/)
    expect(body).not.toMatch(/hides the button/)
  })

  // ESCSUITE-445: canFloatControls() feature-detects the API, so the entry must
  // not promise "Chromium only", nor name browsers the repo has no source for.
  it('says Float controls need Document Picture-in-Picture and a top-level page', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'float-controls')!
    const text = [entry.title, ...entry.body].join(' ')
    expect(text).toMatch(/Document Picture-in-Picture/)
    expect(text).toMatch(/embed/)
    expect(text).not.toMatch(/Chromium (browsers )?only|only Chromium/i)
    expect(text).toMatch(/Chrome and Edge have it; Safari does not/)
    expect(text).toMatch(/In any other browser the Float controls button appears only if that browser has it/)
    expect(text).not.toMatch(/Firefox has it/)
  })

  // ESCSUITE-533: the notes are kept out of a window or tab capture by living in
  // the floating window, which a whole-screen capture still shows.
  it('says speaker notes are never saved into a recording, and that a whole-screen recording shows them', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'speaker-notes')!
    const text = [entry.title, ...entry.body].join(' ')
    expect(text).toMatch(/never saved into a recording/)
    expect(text).toMatch(/record a single window or a browser tab, the floating window is not part of it/)
    expect(text).toMatch(/whole screen, the recording shows every window on that screen, the floating window and your notes included/)
    expect(text).toMatch(/Where Float controls are not available/)
    // It follows the Float controls entry it refers back to.
    const ids = LIMITATIONS.map((l) => l.id)
    expect(ids.indexOf('speaker-notes')).toBe(ids.indexOf('float-controls') + 1)
  })

  // ESCSUITE-607: the speech model folder, with every file and its SHA-256
  // (scripts/speech-model-docs.test.mjs checks them against ARTIST's manifest).
  it('names the speech model folder, its six files with their SHA-256, and that nothing is downloaded', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'transcribe-captions')!
    const body = entry.body.join(' ')
    expect(body).toMatch(/Speech model…/)
    expect(body).toMatch(/Firefox and Safari included, with no network/)
    expect(body).toMatch(/ESCAPEARTIST does not include the model and never downloads it/)
    expect(body).toMatch(/size and SHA-256/)
    for (const name of [
      'config.json',
      'generation_config.json',
      'vocab.json',
      'encoder_model_quantized.onnx',
      'decoder_model_merged_quantized.onnx',
      'ort-wasm-simd-threaded.wasm',
    ]) {
      expect(body).toMatch(new RegExp(`${escapeRegExp(name)} \\(SHA-256 [0-9a-f]{64}\\)`))
    }
    expect(body).toMatch(/licence stated on its model card or package page/)
    expect(body).toMatch(/Air-gapped deployment guide/)
    expect(entry.sources.map((s) => s.href)).toEqual(
      expect.arrayContaining([REPO_FILE_URL + 'docs/user/offline.md', REPO_FILE_URL + 'apps/artist/src/core/speechModel/manifest.json'])
    )
    expect(entry.sources.some((s) => s.label === 'ESCSUITE-607')).toBe(true)
    // The real-time limit is the browser recogniser's, not the folder's.
    expect(body).toMatch(/With your browser’s recognition, it listens in real time/)
  })

  it('says the air-gapped computer can transcribe with a speech model folder', () => {
    const body = LIMITATIONS.find((l) => l.id === 'air-gapped')!.body.join(' ')
    expect(body).toMatch(/Transcribe to captions works with no network, in any browser, once you bring a speech model folder/)
  })

  it('does not say ESCAPEARTIST picks where the language pack comes from', () => {
    const body = LIMITATIONS.find((l) => l.id === 'transcribe-captions')!.body.join(' ')
    expect(body).toMatch(/does not choose, see or pass on that download/)
    expect(body).not.toMatch(/Firefox, Safari and phones do not/)
  })

  // ESCSUITE-468: Safari's seven-day rule, with MDN as its source, and no
  // promise that asking for persistent storage beats it.
  it('states Safari’s seven-day eviction rule with its MDN source, without over-claiming persist()', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'safari-seven-day-eviction')!
    expect(entry).toBeDefined()
    const body = entry.body.join(' ')
    expect(body).toMatch(/seven days without clicking or tapping on that site/)
    expect(body).toMatch(/stored from script/)
    expect(body).toMatch(/does not document it as stopping the seven-day rule/)
    expect(body).toMatch(/may say no/)
    // CRAFT shows no storage figure: the line sits under the recordings there.
    expect(body).toMatch(/in ESCAPECRAFT under your recordings, in ESCAPEARTIST beside the storage figure/)
    expect(body).toContain('“Protected from automatic clean-up”')
    expect(body).toContain('“Your browser may delete these if it runs low on space; download what you want to keep.”')
    expect(body).not.toMatch(/guarantee/i)
    expect(entry.sources.map((s) => s.href)).toContain(
      `${MDN_URL}Web/API/Storage_API/Storage_quotas_and_eviction_criteria`
    )
    expect(entry.sources.some((s) => s.label === 'ESCSUITE-468')).toBe(true)
  })

  it('cites the owner ruling for no mobile support', () => {
    const mobile = LIMITATIONS.find((l) => l.id === 'no-mobile')
    expect(mobile!.sources.map((s) => s.label)).toContain('Owner ruling, 2026-10-01')
  })

  it('says the offline build sends nothing', () => {
    const analytics = LIMITATIONS.find((l) => l.id === 'hosted-analytics')
    expect(analytics!.body.join(' ')).toMatch(/offline build contains no analytics code/i)
    // The one fetch in app code, ESCAPEARTIST's ?video= / LOAD_VIDEO loader, is
    // refused for a server address by the offline policy (ESCSUITE-467).
    expect(analytics!.body.join(' ')).toMatch(/makes no network requests/i)
    expect(analytics!.body.join(' ')).toMatch(/refuses any server address the page tries to load, a video address given to ESCAPEARTIST included/)
    expect(analytics!.body.join(' ')).not.toMatch(/fetches only that address/)
  })

  // ESCSUITE-467: say what the offline file's Content-Security-Policy is, and
  // what it does not cover, without claiming it blocks the browser itself.
  it('says what the offline lockdown covers and what it does not', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'offline-lockdown')!
    const body = entry.body.join(' ')
    expect(entry.sources.map((s) => s.href)).toContain(REPO_FILE_URL + 'docs/VERIFY.md')
    expect(entry.sources.some((s) => s.label === 'ESCSUITE-467')).toBe(true)
    expect(body).toMatch(/Content-Security-Policy/)
    expect(body).toMatch(/governs the page, not the browser/)
    expect(body).toMatch(/link you click/)
    expect(body).toMatch(/speech language pack/)
    expect(body).toMatch(/extensions/)
    expect(body).toMatch(/WebRTC/)
    expect(body).toMatch(/A video address on a server is refused/)
    expect(body).not.toMatch(/blocks (all|every) (network|connection)/i)
  })

  // ESCSUITE-529: the in-app readout is the page's own report; say what it
  // cannot see, with the browser's documentation as the source.
  it('says what the in-app network readout cannot see', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'network-readout')!
    expect(entry).toBeDefined()
    const body = entry.body.join(' ')
    expect(body).toMatch(/page’s own report/)
    expect(body).toMatch(/Resource Timing/)
    expect(body).toMatch(/WebSocket/)
    expect(body).toMatch(/worker/)
    expect(body).toMatch(/service worker/)
    expect(body).toMatch(/attempt by a worker that the policy blocks is not counted/)
    expect(body).toMatch(/from its own cache/)
    expect(body).toMatch(/extensions/)
    expect(body).toMatch(/other window/i)
    expect(body).toMatch(/data: and blob:/)
    expect(body).toMatch(/developer tools/)
    // Blocked attempts from before the app started are counted only where the
    // browser keeps its reports of them (the Reporting API); requests from then always are.
    expect(body).toMatch(/blocked while the page was still loading/)
    expect(body).toMatch(/an attempt blocked before the app started is not counted/)
    // A redirect the policy refuses partway: the browser names only this site.
    expect(body).toMatch(/does not tell the page where it was sent on to/)
    // ESCSUITE-512: in Chromium the hosted Connection-Allowlist refuses that step
    // first and tells the page nothing, so no blocked attempt is counted there.
    expect(body).toMatch(/Connection-Allowlist header \(see “Check it yourself”\) refuses that second step/)
    expect(body).toMatch(/the request is counted, but no blocked attempt is/)
    expect(entry.sources.map((s) => s.href)).toEqual(
      expect.arrayContaining([
        REPO_FILE_URL + 'packages/shared/src/network/networkWatch.ts',
        `${MDN_URL}Web/API/PerformanceResourceTiming`,
        `${MDN_URL}Web/API/SecurityPolicyViolationEvent`,
        `${MDN_URL}Web/API/ReportingObserver`,
      ])
    )
    expect(entry.sources.some((s) => s.label === 'ESCSUITE-529')).toBe(true)
  })

  // ESCSUITE-531: the air-gapped guide's summary names every feature that needs
  // a download before the network goes, and says no offline installer is documented.
  it('says what works with no network and what needs a download first', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'air-gapped')!
    const body = entry.body.join(' ')
    expect(entry.sources.map((s) => s.href)).toContain(REPO_FILE_URL + 'apps/e2e/tests/standalone/air-gapped.spec.ts')
    expect(body).toMatch(/record, hand a recording to ESCAPEARTIST, edit and export/)
    expect(body).toMatch(/Transcribe to captions/)
    expect(body).toMatch(/Translate captions/)
    expect(body).toMatch(/before the computer is disconnected/)
    expect(body).toMatch(/no documented way/i)
    expect(body).toMatch(/same origin/)
  })

  // ESCSUITE-531 QC: only Chromium is tested, so the shared file:// origin is
  // scoped to Chromium-based browsers, with Firefox and Safari named as untested.
  it('scopes the shared file:// origin to Chromium-based browsers', () => {
    const entry = LIMITATIONS.find((l) => l.id === 'air-gapped')!
    const body = entry.body.join(' ')
    expect(body).toMatch(/Chromium-based browser, every local HTML file in a browser profile has the same origin/)
    expect(body).toMatch(/Firefox and Safari are not tested and may keep each local file’s storage separate/)
    expect(body).toMatch(/unless you have checked your browser, assume this applies/)
    expect(body).not.toMatch(/Opened from disk, every local HTML file/)
    expect(entry.sources.map((s) => s.href)).toContain(`${MDN_URL}Web/Security/Same-origin_policy#file_origins`)
  })

  it('names both apps and the host page in the embedding exception', () => {
    const body = LIMITATIONS.find((l) => l.id === 'hosted-analytics')!.body.join(' ')
    expect(body).toMatch(/embeds ESCAPECRAFT or ESCAPEARTIST/)
    expect(body).toMatch(/shows the app inside its own page/)
  })

  it('says the query is never sent, since ESCSUITE-406 strips it', () => {
    const body = LIMITATIONS.find((l) => l.id === 'hosted-analytics')!.body.join(' ')
    expect(body).toMatch(/never the part of the address after a \? or #/)
    expect(body).toMatch(/None of that is sent/)
    expect(body).not.toMatch(/that is sent as part of the address/)
  })

  // ESCSUITE-468 adds the one outside source, MDN, for a browser's own
  // behaviour the repository cannot document.
  it('links every document source to the repository on GitHub, this site, or MDN', () => {
    for (const source of LIMITATIONS.flatMap((l) => l.sources)) {
      if (source.href !== undefined) {
        expect(
          source.href.startsWith(REPO_FILE_URL) ||
            source.href.startsWith('/') ||
            source.href.startsWith(MDN_URL),
          source.href
        ).toBe(true)
      }
    }
  })
})

describe('NETWORK_SILENCE_SPEC_URL', () => {
  it('points at the production network-silence spec on main', () => {
    expect(NETWORK_SILENCE_SPEC_URL).toBe(
      'https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/apps/e2e/tests/production/network-silence.spec.ts'
    )
  })
})
