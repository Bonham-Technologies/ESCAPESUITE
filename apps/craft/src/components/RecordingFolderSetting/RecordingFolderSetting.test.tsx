// ESCSUITE-530: the "Save recordings to a folder" setting. Shown only where the
// browser has a directory picker; ticking it asks for a folder, which is then
// named, can be changed or forgotten, and offers "Allow again" when the
// browser no longer lets CRAFT write there. ESCSUITE-579: it also says when a
// take's copy is running and when it has landed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PickedFolderDouble } from '../../test/doubles/pickedFolder'
import { useRecorderStore } from '../../store/recorderStore'

const settings = new Map<string, unknown>()
vi.mock('../../core/storage', () => ({
  getSetting: vi.fn(async (key: string) => settings.get(key)),
  setSetting: vi.fn(async (key: string, value: unknown) => {
    settings.set(key, value)
  }),
}))

import { RecordingFolderSetting } from './RecordingFolderSetting'
import { FOLDER_SETTING_KEY, copyTakeToFolder } from '../../core/recordingFolder'
import { trackFolderCopy } from '../../core/folderCopyStatus'

type PickerWindow = { showDirectoryPicker?: (options?: unknown) => Promise<unknown> }

let folder: PickedFolderDouble
let pick: () => Promise<unknown>

beforeEach(() => {
  settings.clear()
  folder = new PickedFolderDouble('Takes')
  pick = async () => folder
  ;(window as unknown as PickerWindow).showDirectoryPicker = vi.fn(() => pick())
  useRecorderStore.setState({ notice: null })
})

afterEach(() => {
  delete (window as unknown as PickerWindow).showDirectoryPicker
})

const toggle = () => screen.getByRole('checkbox', { name: 'Save recordings to a folder' })

describe('RecordingFolderSetting', () => {
  it('shows nothing where the browser has no directory picker', async () => {
    delete (window as unknown as PickerWindow).showDirectoryPicker
    const { container } = render(<RecordingFolderSetting />)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container).toBeEmptyDOMElement()
  })

  it('is off until a folder is chosen, and ticking it asks for one', async () => {
    render(<RecordingFolderSetting />)
    expect(await screen.findByRole('checkbox', { name: 'Save recordings to a folder' })).not.toBeChecked()

    await userEvent.click(toggle())

    await waitFor(() => expect(toggle()).toBeChecked())
    expect(screen.getByText('Saving each recording to “Takes”.')).toBeInTheDocument()
    expect(settings.get(FOLDER_SETTING_KEY)).toBe(folder)
  })

  it('stays off when the picker is cancelled', async () => {
    pick = async () => {
      throw new DOMException('The user aborted a request.', 'AbortError')
    }
    render(<RecordingFolderSetting />)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Save recordings to a folder' }))
    expect(toggle()).not.toBeChecked()
    expect(useRecorderStore.getState().notice).toBeNull()
  })

  it('says why when the picker fails', async () => {
    pick = async () => {
      throw new DOMException('File picker already active.', 'NotAllowedError')
    }
    render(<RecordingFolderSetting />)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Save recordings to a folder' }))
    await waitFor(() =>
      expect(useRecorderStore.getState().notice).toBe('No folder was chosen: File picker already active.'),
    )
    expect(toggle()).not.toBeChecked()
  })

  it('sets nothing after it is gone, when the read lands late', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    const { unmount, container } = render(<RecordingFolderSetting />)
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container).toBeEmptyDOMElement()
  })

  it('remembers the folder across a remount (a reload)', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())
    expect(screen.getByText('Saving each recording to “Takes”.')).toBeInTheDocument()
  })

  it('offers "Allow again" when permission has lapsed, and asks from the click', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.permission = 'prompt'
    render(<RecordingFolderSetting />)
    expect(await screen.findByText('Not saving to “Takes” until you allow it again.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Allow again' }))

    expect(folder.requests).toBe(1)
    expect(await screen.findByText('Saving each recording to “Takes”.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Allow again' })).toBeNull()
  })

  it('changes the folder', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    const other = new PickedFolderDouble('Elsewhere')
    pick = async () => other
    render(<RecordingFolderSetting />)
    await userEvent.click(await screen.findByRole('button', { name: 'Change folder…' }))
    expect(await screen.findByText('Saving each recording to “Elsewhere”.')).toBeInTheDocument()
  })

  it('unticking forgets the folder', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())
    await userEvent.click(toggle())
    await waitFor(() => expect(toggle()).not.toBeChecked())
    expect(settings.get(FOLDER_SETTING_KEY)).toBeUndefined()
    expect(screen.queryByText(/Takes/)).toBeNull()
  })

  it('says so, and stays on, when the folder cannot be forgotten', async () => {
    settings.set(FOLDER_SETTING_KEY, folder)
    const { setSetting } = await import('../../core/storage')
    vi.mocked(setSetting).mockRejectedValueOnce(new DOMException('The database is closed.', 'InvalidStateError'))
    render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())

    await userEvent.click(toggle())

    await waitFor(() =>
      expect(useRecorderStore.getState().notice).toBe(
        'Still saving recordings to the folder — it could not be turned off: The database is closed.',
      ),
    )
    expect(toggle()).toBeChecked()
    expect(settings.get(FOLDER_SETTING_KEY)).toBe(folder)
  })
})

// ESCSUITE-579: a copy in flight says so under the setting, and leaving the
// page asks first; a finished copy says where it landed, politely announced.
describe('RecordingFolderSetting while a take is copied', () => {
  let release: () => void

  beforeEach(() => {
    settings.set(FOLDER_SETTING_KEY, folder)
    folder.writeGate = new Promise<void>((resolve) => {
      release = resolve
    })
  })

  afterEach(() => {
    release()
  })

  /** What a tab close would meet now: true when the page asks first. */
  const leavingAsks = () => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  const take = (name: string) => [{ name, blob: new Blob([name]) }]
  const status = () => screen.getByRole('status')

  it('says "Saving to folder…" while the copy runs, then "Saved to" the folder', async () => {
    render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())
    expect(status()).toHaveAttribute('aria-live', 'polite')
    expect(status()).toHaveTextContent('')
    expect(leavingAsks()).toBe(false)

    const copied = act(async () => {
      await trackFolderCopy(copyTakeToFolder(take('a.webm')))
    })

    await waitFor(() => expect(status()).toHaveTextContent('Saving to folder…'))
    expect(leavingAsks()).toBe(true)

    release()
    await copied

    expect(status()).toHaveTextContent('Saved to “Takes”.')
    expect(leavingAsks()).toBe(false)
    expect(folder.committedNames()).toEqual(['a.webm'])
  })

  it('keeps asking before leaving until the last of several copies finishes', async () => {
    render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())

    let releaseSecond!: () => void
    const first = trackFolderCopy(copyTakeToFolder(take('a.webm')))
    await waitFor(() => expect(status()).toHaveTextContent('Saving to folder…'))
    // The first copy is held at its write; a second, slower one joins it.
    folder.writeGate = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })
    const second = trackFolderCopy(copyTakeToFolder(take('b.webm')))

    release()
    await act(async () => {
      await first
    })
    expect(status()).toHaveTextContent('Saving to folder…')
    expect(leavingAsks()).toBe(true)

    releaseSecond()
    await act(async () => {
      await second
    })
    expect(status()).toHaveTextContent('Saved to “Takes”.')
    expect(leavingAsks()).toBe(false)
  })

  it('stops asking before leaving once it is gone', async () => {
    const { unmount } = render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())
    const copied = trackFolderCopy(copyTakeToFolder(take('a.webm')))
    await waitFor(() => expect(leavingAsks()).toBe(true))

    unmount()

    expect(leavingAsks()).toBe(false)
    release()
    await copied
  })

  it('claims nothing when the copy fails: the failure is the notice’s to say', async () => {
    folder.writeErrorAt = 1
    folder.writeError = new DOMException('full', 'QuotaExceededError')
    render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())

    const copied = act(async () => {
      await trackFolderCopy(copyTakeToFolder(take('a.webm')))
    })
    await waitFor(() => expect(status()).toHaveTextContent('Saving to folder…'))
    release()
    await copied

    expect(status()).toHaveTextContent('')
    expect(leavingAsks()).toBe(false)
  })

  it('drops "Saved to" once the folder changes', async () => {
    const other = new PickedFolderDouble('Elsewhere')
    pick = async () => other
    render(<RecordingFolderSetting />)
    await waitFor(() => expect(toggle()).toBeChecked())
    release()
    await act(async () => {
      await trackFolderCopy(copyTakeToFolder(take('a.webm')))
    })
    expect(status()).toHaveTextContent('Saved to “Takes”.')

    await userEvent.click(screen.getByRole('button', { name: 'Change folder…' }))

    expect(await screen.findByText('Saving each recording to “Elsewhere”.')).toBeInTheDocument()
    expect(status()).toHaveTextContent('')
  })

  it('says nothing, and never asks before leaving, with no folder chosen', async () => {
    settings.delete(FOLDER_SETTING_KEY)
    render(<RecordingFolderSetting />)
    await screen.findByRole('checkbox', { name: 'Save recordings to a folder' })

    const copied = trackFolderCopy(copyTakeToFolder(take('a.webm')))
    expect(leavingAsks()).toBe(false)
    await act(async () => {
      await copied
    })
    expect(screen.queryByRole('status')).toBeNull()
    expect(leavingAsks()).toBe(false)
  })
})
