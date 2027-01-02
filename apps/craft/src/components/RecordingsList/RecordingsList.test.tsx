// The library panel, driven by props only.
//
// A row is a thumbnail, a name, a formatted duration and size, and four
// buttons. What is asserted is the text the App suite reads back out of
// `recordingItem`, the fallback for a recording that never got a thumbnail,
// and that each of the four buttons hands the caller the right recording —
// with its name where the caller needs one and without it where it does not.
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecordingsList } from './RecordingsList'
import type { Mp4Conversion } from '../../hooks/useMp4Download'
import { MP4_NO_VIDEO_REASON } from '../../core/converter'
import type { Recording } from '../../store/types'
import styles from '../../App.module.css'

function makeRecording(overrides: Partial<Recording> = {}): Recording {
  return {
    id: 'r1',
    name: 'Standup Demo',
    duration: 65.9,
    createdAt: 1_700_000_000_000,
    size: 1_572_864,
    thumbnailUrl: 'blob:thumb-1',
    hasWebcam: false,
    hasAudio: true,
    ...overrides,
  }
}

function renderList(
  recordings: Recording[] = [makeRecording()],
  mp4: {
    mp4Converting?: Mp4Conversion | null
    mp4BlockedReason?: string | null
    m4aBlockedReason?: string | null
    mp4Note?: string | null
    editorBlockedReason?: string | null
    storagePersisted?: boolean | null
    savedTakeId?: string | null
  } = {},
  // Absent by default, because that is what standalone CRAFT passes: no host,
  // no button. The panel is what decides; this component only draws.
  onUploadToHost?: (id: string, name: string) => void
) {
  const calls = {
    onPlay: vi.fn<(id: string, name: string) => void>(),
    onDownload: vi.fn<(id: string, name: string, createdAt: number) => void>(),
    onDownloadMp4: vi.fn<(id: string, name: string) => void>(),
    onDownloadM4a: vi.fn<(id: string, name: string) => void>(),
    onCancelMp4: vi.fn<() => void>(),
    onSendToEditor: vi.fn<(id: string) => void>(),
    onDelete: vi.fn<(recording: Recording, trigger: HTMLElement) => void>(),
  }
  const { container } = render(
    <RecordingsList
      recordings={recordings}
      mp4Converting={mp4.mp4Converting ?? null}
      mp4BlockedReason={mp4.mp4BlockedReason ?? null}
      m4aBlockedReason={mp4.m4aBlockedReason ?? null}
      mp4Note={mp4.mp4Note ?? null}
      editorBlockedReason={mp4.editorBlockedReason ?? null}
      storagePersisted={mp4.storagePersisted ?? null}
      savedTakeId={mp4.savedTakeId}
      onUploadToHost={onUploadToHost}
      {...calls}
    />
  )
  return { calls, container }
}

function items(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(`.${styles.recordingItem}`)]
}

// ESCSUITE-669: the take just saved.
describe('RecordingsList saved take', () => {
  const region = (container: HTMLElement) => container.querySelector<HTMLElement>('[aria-live]')!
  const marked = (container: HTMLElement) => items(container).filter((row) => row.textContent?.includes('New'))

  it('marks nothing and keeps an empty polite region when no take was just saved', () => {
    const { container } = renderList()
    expect(marked(container)).toEqual([])
    expect(region(container)).toHaveAttribute('aria-live', 'polite')
    expect(region(container)).toBeEmptyDOMElement()
  })

  it('has the region before the first take, so that take is announced', () => {
    const { container } = renderList([])
    expect(region(container)).toBeEmptyDOMElement()
  })

  it('marks one row of a take of several files and announces its name', () => {
    const { container } = renderList(
      [
        makeRecording({ id: 'a', name: 'Demo', takeId: 'a', role: 'screen' }),
        makeRecording({ id: 'cam', name: 'Demo — webcam', takeId: 'a', role: 'webcam' }),
        makeRecording({ id: 'old', name: 'Old' }),
      ],
      { savedTakeId: 'a' }
    )
    expect(marked(container)).toEqual([items(container)[0]])
    expect(items(container)[0]).toHaveClass(styles.recordingItemNew)
    // Its own element: the length and size read the same as any other row's.
    expect(screen.getByText('New')).not.toHaveClass(styles.recordingMeta)
    expect(items(container)[0].querySelector(`.${styles.recordingMeta}`)).toHaveTextContent(/MB$/)
    expect(region(container)).toHaveTextContent(/^Saved: Demo$/)
  })

  it('announces nothing for a take that has since been deleted', () => {
    const { container } = renderList([makeRecording()], { savedTakeId: 'gone' })
    expect(marked(container)).toEqual([])
    expect(region(container)).toBeEmptyDOMElement()
  })
})

// ESCSUITE-468: under the list, whether the browser has agreed to keep it.
describe('RecordingsList storage persistence line', () => {
  it('says the library is protected when the browser agreed', () => {
    const { container } = renderList([makeRecording()], { storagePersisted: true })

    const line = screen.getByText('Protected from automatic clean-up')
    expect(line).toHaveClass(styles.storagePersistence)
    expect(container.querySelector(`.${styles.recordingsList}`)).not.toContainElement(line)
  })

  it('says the browser may delete them, and to download, when it did not', () => {
    renderList([makeRecording()], { storagePersisted: false })

    expect(
      screen.getByText('Your browser may delete these if it runs low on space; download what you want to keep.')
    ).toBeInTheDocument()
    expect(screen.queryByText('Protected from automatic clean-up')).not.toBeInTheDocument()
  })

  it('says nothing before the state has been read', () => {
    const { container } = renderList([makeRecording()], { storagePersisted: null })

    expect(container.querySelector(`.${styles.storagePersistence}`)).toBeNull()
  })

  it('says nothing with no recordings to keep', () => {
    const { container } = renderList([], { storagePersisted: false })

    expect(container.querySelector(`.${styles.storagePersistence}`)).toBeNull()
  })
})

describe('RecordingsList empty state', () => {
  it('says there is nothing yet, under the Recordings heading', () => {
    const { container } = renderList([])

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Recordings')
    expect(screen.getByText('No recordings yet')).toBeInTheDocument()
    expect(items(container)).toHaveLength(0)
    expect(container.querySelector(`.${styles.emptyIcon}`)).toBeInTheDocument()
  })
})

describe('RecordingsList rows', () => {
  it('keeps the order it is given', () => {
    const { container } = renderList([
      makeRecording({ id: 'r1', name: 'First' }),
      makeRecording({ id: 'r2', name: 'Second' }),
    ])

    expect(items(container).map((item) => item.textContent)).toEqual([
      expect.stringContaining('First'),
      expect.stringContaining('Second'),
    ])
  })

  it('shows the duration as mm:ss and the size in whole tenths of a megabyte', () => {
    const { container } = renderList([makeRecording({ duration: 65.9, size: 1_572_864 })])

    expect(items(container)[0]).toHaveTextContent('01:05 • 1.5 MB')
  })

  it('shows the stored thumbnail as decorative artwork', () => {
    renderList([makeRecording({ thumbnailUrl: 'blob:thumb-1' })])

    const image = screen.getByRole('presentation', { hidden: true }) as HTMLImageElement
    expect(image.tagName).toBe('IMG')
    expect(image).toHaveAttribute('src', 'blob:thumb-1')
    expect(image).toHaveClass(styles.recordingThumbnail)
  })

  it('falls back to an empty tile when a recording has no thumbnail', () => {
    const { container } = renderList([makeRecording({ thumbnailUrl: undefined })])

    expect(container.querySelector('img')).toBeNull()
    const tile = container.querySelector(`.${styles.recordingThumbnail}`) as HTMLElement
    expect(tile.tagName).toBe('DIV')
    expect(tile).toBeEmptyDOMElement()
  })
})

describe('RecordingsList actions', () => {
  it('says an MP4 take downloads as the MP4 it was recorded in (ESCSUITE-704)', () => {
    renderList([makeRecording({ name: 'Standup Demo', mimeType: 'video/mp4' })])

    expect(screen.getByRole('button', { name: 'Download Standup Demo' })).toHaveAttribute('title', 'Download MP4 as recorded')
    expect(screen.getByRole('button', { name: 'Download Standup Demo as MP4' })).toHaveAttribute('title', 'Download MP4')
  })

  it('names every button after its recording', () => {
    renderList([makeRecording({ name: 'Standup Demo' })])

    expect(screen.getByRole('button', { name: 'Play Standup Demo' })).toHaveAttribute('title', 'Play')
    expect(screen.getByRole('button', { name: 'Download Standup Demo' })).toHaveAttribute('title', 'Download WebM')
    expect(screen.getByRole('button', { name: 'Open Standup Demo in Editor' })).toHaveAttribute('title', 'Open in Editor')
    expect(screen.getByRole('button', { name: 'Delete Standup Demo' })).toHaveAttribute('title', 'Delete')
  })

  it('plays the recording it was clicked on, by id and name', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })])

    await user.click(screen.getByRole('button', { name: 'Play Take Seven' }))

    expect(calls.onPlay).toHaveBeenCalledWith('r7', 'Take Seven')
  })

  it('downloads by id and name, so the file can be named after the take', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })])

    await user.click(screen.getByRole('button', { name: 'Download Take Seven' }))

    expect(calls.onDownload).toHaveBeenCalledWith('r7', 'Take Seven', 1_700_000_000_000)
  })

  it('hands the editor only an id — the editor reads the rest from storage', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })])

    await user.click(screen.getByRole('button', { name: 'Open Take Seven in Editor' }))

    expect(calls.onSendToEditor).toHaveBeenCalledWith('r7')
  })

  it('asks to delete the row, handing over the row and the button pressed', async () => {
    // ESCSUITE-483: the panel asks before deleting, so it needs the row to
    // name it and the button to hand focus back to on Cancel.
    const user = userEvent.setup()
    const recording = makeRecording({ id: 'r7', name: 'Take Seven' })
    const { calls } = renderList([recording])
    const button = screen.getByRole('button', { name: 'Delete Take Seven' })

    await user.click(button)

    expect(calls.onDelete).toHaveBeenCalledWith(recording, button)
  })

  it('acts on the row that was clicked, not the first one', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([
      makeRecording({ id: 'r1', name: 'First' }),
      makeRecording({ id: 'r2', name: 'Second' }),
    ])

    await user.click(screen.getByRole('button', { name: 'Delete Second' }))

    expect(calls.onDelete).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'r2' }),
      screen.getByRole('button', { name: 'Delete Second' })
    )
  })
})

describe('RecordingsList MP4 downloads', () => {
  it('offers MP4 beside WebM, named after its recording', () => {
    renderList([makeRecording({ name: 'Standup Demo' })])

    const mp4 = screen.getByRole('button', { name: 'Download Standup Demo as MP4' })
    expect(mp4).toHaveAttribute('title', 'Download MP4')
    expect(mp4).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download Standup Demo' })).toHaveAttribute(
      'title',
      'Download WebM'
    )
  })

  it('converts by id and name, so the file can be named after the take', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })])

    await user.click(screen.getByRole('button', { name: 'Download Take Seven as MP4' }))

    expect(calls.onDownloadMp4).toHaveBeenCalledWith('r7', 'Take Seven')
  })

  it('says why MP4 is unavailable rather than hiding the button', () => {
    const reason = 'This browser cannot convert to MP4.'
    const { container } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {
      mp4BlockedReason: reason,
      mp4Note: reason,
    })

    const mp4 = screen.getByRole('button', { name: 'Download Take Seven as MP4' })
    expect(mp4).toBeDisabled()
    expect(mp4).toHaveAttribute('title', reason)
    const describedBy = mp4.getAttribute('aria-describedby')!
    expect(container.querySelector(`#${describedBy}`)).toHaveTextContent(reason)
    // The WebM download is never affected by an MP4 problem.
    expect(screen.getByRole('button', { name: 'Download Take Seven' })).toBeEnabled()
  })

  it('keeps a reason with no note to the button itself', () => {
    // "Checking what this browser can convert…" is true for a moment on every
    // load. Said out loud under the library it would appear and vanish each
    // time, moving the page; the button still carries it.
    const checking = 'Checking what this browser can convert…'
    const { container } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {
      mp4BlockedReason: checking,
    })

    const mp4 = screen.getByRole('button', { name: 'Download Take Seven as MP4' })
    expect(mp4).toBeDisabled()
    expect(mp4).toHaveAttribute('title', checking)
    expect(mp4).not.toHaveAttribute('aria-describedby')
    expect(container.querySelector(`.${styles.mp4BlockedReason}`)).toBeNull()
    expect(screen.queryByText(checking)).toBeNull()
  })

  // ESCSUITE-143. Mirrors "says a take has no audio rather than offering an
  // empty file" below: MP4 gets the same disabled-with-a-reason treatment for
  // a take with no picture, rather than letting the user start a conversion
  // `convertToMP4` can only refuse at the last step.
  it('says a take has no picture rather than offering an MP4 conversion', () => {
    renderList([makeRecording({ id: 'r7', name: 'Take Seven', mediaType: 'audio' })])

    const mp4 = screen.getByRole('button', { name: 'Download Take Seven as MP4' })
    expect(mp4).toBeDisabled()
    expect(mp4).toHaveAttribute('title', MP4_NO_VIDEO_REASON)
    // The take is still audible, so both of the other downloads are untouched.
    expect(screen.getByRole('button', { name: 'Download Take Seven as M4A audio' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download Take Seven' })).toBeEnabled()
  })

  it('lets the browser-level reason win over a take with no picture', () => {
    // A browser that cannot convert at all is the truer reason than this
    // take's own shape — the same precedence `blockedReason` reads in.
    const reason = 'This browser cannot convert to MP4.'
    renderList([makeRecording({ id: 'r7', name: 'Take Seven', mediaType: 'audio' })], {
      mp4BlockedReason: reason,
    })

    const mp4 = screen.getByRole('button', { name: 'Download Take Seven as MP4' })
    expect(mp4).toBeDisabled()
    expect(mp4).toHaveAttribute('title', reason)
  })

  it('offers the conversion with a note where the MP4 will be silent', () => {
    // Not a blocked reason: nothing is disabled, but the row says what the
    // file will be missing before the user spends the minutes on it.
    const silent = 'MP4 will have no audio in this browser (no AAC encoder)'
    const { container } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {
      mp4Note: silent,
    })

    const mp4 = screen.getByRole('button', { name: 'Download Take Seven as MP4' })
    expect(mp4).toBeEnabled()
    expect(mp4).toHaveAttribute('title', 'Download MP4')
    const describedBy = mp4.getAttribute('aria-describedby')!
    expect(container.querySelector(`#${describedBy}`)).toHaveTextContent(silent)
  })

  it('shows what the converter is doing, and how far, on the row being converted', () => {
    const { container } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {
      mp4Converting: {
        id: 'r7',
        format: 'mp4',
        message: 'Encoding frames (playing video)...',
        progress: 42,
      },
    })

    const progress = screen.getByRole('progressbar', { name: 'Converting Take Seven to MP4' })
    expect(progress).toHaveAttribute('aria-valuenow', '42')
    // The converter's own sentence, not its coarser lower-case phase name.
    expect(container.querySelector(`.${styles.conversionProgress}`)).toHaveTextContent(
      'Encoding frames (playing video)...'
    )
    expect(container.querySelector(`.${styles.conversionProgress}`)).toHaveTextContent('42%')
    expect(container.querySelector<HTMLElement>(`.${styles.conversionProgressFill}`)).toHaveStyle({
      width: '42%',
    })
  })

  it('cancels the conversion from the row it is running on', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {
      mp4Converting: { id: 'r7', format: 'mp4', message: 'Encoding frames...', progress: 42 },
    })

    await user.click(screen.getByRole('button', { name: 'Cancel MP4 conversion of Take Seven' }))

    expect(calls.onCancelMp4).toHaveBeenCalledTimes(1)
  })

  it('blocks the other rows while one conversion runs, and shows no progress on them', () => {
    const busy = 'One conversion at a time.'
    const { container } = renderList(
      [makeRecording({ id: 'r1', name: 'First' }), makeRecording({ id: 'r2', name: 'Second' })],
      {
        mp4Converting: { id: 'r1', format: 'mp4', message: 'Preparing conversion...', progress: 0 },
        mp4BlockedReason: busy,
        mp4Note: busy,
      }
    )

    expect(container.querySelectorAll(`.${styles.conversionProgress}`)).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Download Second as MP4' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Download Second as MP4' })).toHaveAttribute(
      'title',
      busy
    )
    // The converting row's own button is disabled too — it is already running.
    expect(screen.getByRole('button', { name: 'Download First as MP4' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Download First as MP4' })).toHaveAttribute(
      'title',
      'Converting to MP4…'
    )
  })
})

describe('RecordingsList M4A downloads', () => {
  it('offers M4A beside MP4, named after its recording', () => {
    renderList([makeRecording({ name: 'Standup Demo' })])

    const m4a = screen.getByRole('button', { name: 'Download Standup Demo as M4A audio' })
    expect(m4a).toHaveAttribute('title', 'Download audio only (M4A)')
    expect(m4a).toBeEnabled()
    expect(m4a).toHaveTextContent('M4A')
  })

  it('converts by id and name, so the file can be named after the take', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })])

    await user.click(screen.getByRole('button', { name: 'Download Take Seven as M4A audio' }))

    expect(calls.onDownloadM4a).toHaveBeenCalledWith('r7', 'Take Seven')
    expect(calls.onDownloadMp4).not.toHaveBeenCalled()
  })

  it('says a take has no audio rather than offering an empty file', () => {
    // A screen-only take. The reason is about this row, not about the browser,
    // so it is the one gate `RecordingsList` decides for itself.
    renderList([makeRecording({ id: 'r7', name: 'Take Seven', hasAudio: false })])

    const m4a = screen.getByRole('button', { name: 'Download Take Seven as M4A audio' })
    expect(m4a).toBeDisabled()
    expect(m4a).toHaveAttribute('title', 'This recording has no audio')
    // The take is still a video, so both of the other downloads are untouched.
    expect(screen.getByRole('button', { name: 'Download Take Seven as MP4' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download Take Seven' })).toBeEnabled()
  })

  it('says why M4A is unavailable while MP4 stays offered', () => {
    // A browser with no AAC encoder: the MP4 is silent, the M4A is nothing.
    const silent = 'MP4 will have no audio in this browser (no AAC encoder)'
    const { container } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {
      m4aBlockedReason: silent,
      mp4Note: silent,
    })

    const m4a = screen.getByRole('button', { name: 'Download Take Seven as M4A audio' })
    expect(m4a).toBeDisabled()
    expect(m4a).toHaveAttribute('title', silent)
    const describedBy = m4a.getAttribute('aria-describedby')!
    expect(container.querySelector(`#${describedBy}`)).toHaveTextContent(silent)
    expect(screen.getByRole('button', { name: 'Download Take Seven as MP4' })).toBeEnabled()
  })

  it('names the format on the row being converted, and on the way out of it', () => {
    const { container } = renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {
      mp4Converting: { id: 'r7', format: 'm4a', message: 'Encoding audio…', progress: 42 },
    })

    // The progress row is the same row; what it says is not the same thing.
    expect(
      screen.getByRole('progressbar', { name: 'Converting Take Seven to M4A' })
    ).toHaveAttribute('aria-valuenow', '42')
    expect(
      screen.getByRole('button', { name: 'Cancel M4A conversion of Take Seven' })
    ).toBeInTheDocument()
    expect(container.querySelector(`.${styles.conversionProgress}`)).toHaveTextContent(
      'Encoding audio…'
    )
    // Both downloads are disabled while it runs, and both say which conversion
    // is holding the processor.
    for (const name of ['Download Take Seven as MP4', 'Download Take Seven as M4A audio']) {
      const button = screen.getByRole('button', { name })
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', 'Converting to M4A…')
    }
  })

  it('blocks the other rows while an audio conversion runs', () => {
    const busy = 'One conversion at a time.'
    renderList(
      [makeRecording({ id: 'r1', name: 'First' }), makeRecording({ id: 'r2', name: 'Second' })],
      {
        mp4Converting: { id: 'r1', format: 'm4a', message: 'Encoding audio…', progress: 10 },
        mp4BlockedReason: busy,
        m4aBlockedReason: busy,
        mp4Note: busy,
      }
    )

    const other = screen.getByRole('button', { name: 'Download Second as M4A audio' })
    expect(other).toBeDisabled()
    expect(other).toHaveAttribute('title', busy)
  })
})

describe('RecordingsList upload to host', () => {
  const onUploadToHost = vi.fn<(id: string, name: string) => void>()

  it('offers no upload button when it is given no handler', () => {
    // Standalone CRAFT: there is no host to post to, so the action does not
    // exist. This component never asks whether it is embedded — the absence
    // of the prop IS the answer, and that is the whole props-only contract.
    renderList([makeRecording({ name: 'Standup Demo' })])

    expect(screen.queryByRole('button', { name: /to host$/ })).toBeNull()
  })

  it('offers the upload named after its recording when it is given a handler', () => {
    renderList([makeRecording({ name: 'Standup Demo' })], {}, onUploadToHost)

    const upload = screen.getByRole('button', { name: 'Upload Standup Demo to host' })
    expect(upload).toHaveAttribute('title', 'Upload to host')
    expect(upload).toHaveClass(styles.iconButton)
  })

  it('uploads by id and name, so the host can name the file it receives', async () => {
    const user = userEvent.setup()
    renderList([makeRecording({ id: 'r7', name: 'Take Seven' })], {}, onUploadToHost)

    await user.click(screen.getByRole('button', { name: 'Upload Take Seven to host' }))

    expect(onUploadToHost).toHaveBeenCalledWith('r7', 'Take Seven')
  })

  it('sits between the MP4 download and the editor handoff', async () => {
    // The three downloads first, then the two ways out of CRAFT (host,
    // editor), then delete. The order is what a keyboard user tabs through.
    const { container } = renderList(
      [makeRecording({ name: 'Take Seven' })],
      {},
      onUploadToHost
    )

    const labels = [
      ...container.querySelectorAll<HTMLElement>(`.${styles.recordingActions} button`),
    ].map((button) => button.getAttribute('aria-label'))
    expect(labels).toEqual([
      'Play Take Seven',
      'Download Take Seven',
      'Download Take Seven as MP4',
      'Download Take Seven as M4A audio',
      'Upload Take Seven to host',
      'Open Take Seven in Editor',
      'Delete Take Seven',
    ])
  })
})

describe('a take recorded as separate tracks', () => {
  const primary = makeRecording({
    id: 'take-1',
    name: 'Standup Demo',
    takeId: 'take-1',
    role: 'screen',
    hasWebcam: true,
  })
  const companion = makeRecording({
    id: 'part-2',
    name: 'Standup Demo — webcam',
    takeId: 'take-1',
    role: 'webcam',
    hasWebcam: true,
    hasAudio: false,
  })

  it('labels the companion row as the webcam half of its take', () => {
    renderList([primary, companion])

    // The row's own name already ends in "— webcam"; the meta line says what
    // the row *is*, next to the numbers that say how big it is.
    expect(screen.getByText(/^Webcam track • /)).toBeInTheDocument()
  })

  it('offers the companion play, WebM and delete — and no conversions', () => {
    renderList([primary, companion])

    expect(screen.getByRole('button', { name: 'Play Standup Demo — webcam' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download Standup Demo — webcam' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Delete Standup Demo — webcam' })).toBeEnabled()
    // MP4 and M4A live on the primary row only: they are the take's downloads,
    // not the part's.
    expect(
      screen.queryByRole('button', { name: 'Download Standup Demo — webcam as MP4' })
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Download Standup Demo — webcam as M4A audio' })
    ).toBeNull()
  })

  it('sends the take, not the part, to the editor from either row', async () => {
    const { calls } = renderList([primary, companion])

    await userEvent.click(screen.getByRole('button', { name: 'Open Standup Demo — webcam in Editor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Open Standup Demo in Editor' }))

    // One take opens one project: the editor is handed the primary's id both
    // times, and resolves the siblings itself (slice 2).
    expect(calls.onSendToEditor.mock.calls).toEqual([['take-1'], ['take-1']])
  })

  it('falls back to its own id when its primary is gone (ESCSUITE-145)', async () => {
    // The primary was deleted from ARTIST's media library, so `takeOrder.ts`
    // shows the orphaned companion on its own — a row the user can still see
    // and delete. Sending its `takeId` (the deleted primary's id) to the
    // editor would answer "Recording not found" for bytes that are still in
    // storage and still listed; the row's own id opens it alone instead.
    const { calls } = renderList([companion])

    await userEvent.click(
      screen.getByRole('button', { name: 'Open Standup Demo — webcam in Editor' })
    )

    expect(calls.onSendToEditor).toHaveBeenCalledWith('part-2')
  })

  it('claims nothing about a missing webcam on the primary row', () => {
    renderList([primary, companion])

    // The interim note — "MP4 and M4A cover the screen track only" — is gone
    // because both halves of it stopped being true: MP4 draws the camera back
    // into the corner it was recorded in, and M4A always had the whole mix (the
    // audio parts are a second tap, not a diversion). The one case where a file
    // really is missing the camera is a fact about a file the user already has,
    // and it goes through the notice channel as MP4_SAVED_WITHOUT_WEBCAM.
    expect(screen.queryByText(/not included yet/)).toBeNull()
    const mp4 = screen.getByRole('button', { name: 'Download Standup Demo as MP4' })
    expect(mp4).toBeEnabled()
    // Nothing describes it, because there is nothing app-wide to say either.
    expect(mp4.getAttribute('aria-describedby')).toBeNull()
  })

  it('says nothing of the sort on a take whose camera row is gone either', () => {
    renderList([primary])

    expect(screen.queryByText(/not included yet/)).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Download Standup Demo as MP4' })
    ).toBeEnabled()
  })

  it('says nothing of the sort on a plain take', () => {
    renderList([makeRecording()])

    expect(screen.queryByText(/not included yet/)).toBeNull()
  })

  it('is described by the app-wide note alone, on both conversion buttons', () => {
    // There used to be two notes to list here — one about the browser, one
    // about the take. The take's is retired, so `aria-describedby` is one id
    // again, and both buttons carry it because every sentence the app-wide note
    // can hold is true of both formats.
    const silent = 'MP4 will have no audio in this browser (no AAC encoder)'
    renderList([primary, companion], { mp4Note: silent })

    const mp4 = screen.getByRole('button', { name: 'Download Standup Demo as MP4' })
    const describedBy = mp4.getAttribute('aria-describedby')!
    expect(describedBy.split(' ')).toHaveLength(1)
    expect(document.getElementById(describedBy)).toHaveTextContent(silent)

    const m4a = screen.getByRole('button', { name: 'Download Standup Demo as M4A audio' })
    expect(m4a.getAttribute('aria-describedby')).toBe(describedBy)
  })

  const micRow = makeRecording({
    id: 'part-3',
    name: 'Standup Demo — microphone',
    takeId: 'take-1',
    role: 'mic',
    hasWebcam: false,
    hasAudio: true,
  })
  const systemRow = makeRecording({
    id: 'part-4',
    name: 'Standup Demo — system audio',
    takeId: 'take-1',
    role: 'system',
    hasWebcam: false,
    hasAudio: true,
  })

  it('labels each audio row as the track it is', () => {
    renderList([primary, companion, micRow, systemRow])

    expect(screen.getByText(/^Webcam track • /)).toBeInTheDocument()
    expect(screen.getByText(/^Microphone track • /)).toBeInTheDocument()
    expect(screen.getByText(/^System audio track • /)).toBeInTheDocument()
  })

  it('offers an audio row play, WebM and delete — and no conversions', () => {
    renderList([primary, companion, micRow, systemRow])

    expect(screen.getByRole('button', { name: 'Play Standup Demo — microphone' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Download Standup Demo — microphone' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Delete Standup Demo — microphone' })).toBeEnabled()
    // No M4A on an audio row either: the row's own bytes are already an audio
    // file, downloadable as they stand, and the take's conversions live on the
    // primary. Offering a conversion of a part would be slice 4's composite
    // pretending to exist.
    expect(
      screen.queryByRole('button', { name: 'Download Standup Demo — microphone as M4A audio' })
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Download Standup Demo — system audio as MP4' })
    ).toBeNull()
  })

  it('sends the take to the editor from an audio row too', async () => {
    const { calls } = renderList([primary, micRow])

    await userEvent.click(
      screen.getByRole('button', { name: 'Open Standup Demo — microphone in Editor' })
    )

    expect(calls.onSendToEditor.mock.calls).toEqual([['take-1']])
  })

  it('claims nothing about a missing webcam however many parts the take has', () => {
    renderList([primary, companion, micRow, systemRow])

    // Four rows, four chances to say something no longer true.
    expect(screen.queryByText(/not included yet/)).toBeNull()
    expect(screen.queryByText(/screen track only/)).toBeNull()
  })
})

describe('RecordingsList editor button blocked reason (ESCSUITE-221)', () => {
  const REASON = 'Open the offline ESCAPEARTIST file and import this recording\'s WebM.'

  it('disables "Open in Editor" and shows the reason, described by it', async () => {
    const user = userEvent.setup()
    const { calls } = renderList([makeRecording()], { editorBlockedReason: REASON })

    const open = screen.getByRole('button', { name: 'Open Standup Demo in Editor' })
    expect(open).toBeDisabled()
    expect(open).toHaveAttribute('title', REASON)
    expect(open).toHaveAccessibleDescription(REASON)
    expect(screen.getByText(REASON)).toBeVisible()
    await user.click(open)
    expect(calls.onSendToEditor).not.toHaveBeenCalled()
  })

  it('keeps the button enabled, titled and unexplained with no reason', () => {
    renderList([makeRecording()])

    const open = screen.getByRole('button', { name: 'Open Standup Demo in Editor' })
    expect(open).toBeEnabled()
    expect(open).toHaveAttribute('title', 'Open in Editor')
    expect(open).not.toHaveAttribute('aria-describedby')
  })

  it('treats an empty reason as no reason: enabled, default title, nothing described', () => {
    renderList([makeRecording()], { editorBlockedReason: '' })

    const open = screen.getByRole('button', { name: 'Open Standup Demo in Editor' })
    expect(open).toBeEnabled()
    expect(open).toHaveAttribute('title', 'Open in Editor')
    expect(open).not.toHaveAttribute('aria-describedby')
  })

  it('shows no reason for an empty library', () => {
    renderList([], { editorBlockedReason: REASON })
    expect(screen.queryByText(REASON)).not.toBeInTheDocument()
  })
})
