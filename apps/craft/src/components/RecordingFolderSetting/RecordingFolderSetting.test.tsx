// ESCSUITE-530: the "Save recordings to a folder" setting. Shown only where the
// browser has a directory picker; ticking it asks for a folder, which is then
// named, can be changed or forgotten, and offers "Allow again" when the
// browser no longer lets CRAFT write there.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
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
import { FOLDER_SETTING_KEY } from '../../core/recordingFolder'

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
