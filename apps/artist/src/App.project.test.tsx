// Project lifecycle: the File menu, saving, loading (including the safety
// dialog), the session restore prompt, and the chrome around them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { store, resetStoreForTest } from './test/fixtures/projectStore'
import { renderApp } from './test/renderApp'
import { installCanvasDouble, uninstallCanvasDouble } from './test/doubles/canvas'
import { installMediaPlaybackStubs } from './test/doubles/media'
import { sampleVideo, slotOf } from './test/appDoubles'
import { addClip } from './test/fixtures/projectStore'
import { loadProject, saveProject, showOpenProjectDialog } from './core/projectManager'
import { clearSessionState, getVideo, listSessionStates, type SessionState } from './core/storage'
import { TAB_ID_KEY } from './app/tabId'
import styles from './App.module.css'

vi.mock('./core/storage', async () => (await import('./test/appDoubles')).storageDouble())
vi.mock('./core/projectManager', async () =>
  (await import('./test/appDoubles')).projectManagerDouble()
)
vi.mock('./utils/integration', async () => (await import('./test/appDoubles')).integrationDouble())
vi.mock('./core/videoProcessor', async () =>
  (await import('./test/appDoubles')).videoProcessorDouble()
)

// jsdom's <video> pause()/play()/load() only report "Not implemented" to the
// virtual console, and the preview player pauses on every clip change. Patch
// them for the whole file — including the unmount that testing-library's
// cleanup triggers, which is outside any afterEach this file could own.
installMediaPlaybackStubs()

const projectFile = () => new File(['{}'], 'demo.escape', { type: 'application/json' })

const openFileMenu = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'File menu' }))

const notification = () => screen.queryByRole('status')?.textContent

const savedSession = (): SessionState => ({
  tabId: 'earlier-tab',
  project: { ...store().project, name: 'Saved Project' },
  sourceVideos: [{ ...sampleVideo }],
  currentTime: 4,
  selectedClipId: null,
  zoom: 2,
  // Recent: a slot older than SESSION_SLOT_MAX_AGE_MS is pruned, not offered.
  timestamp: Date.now() - 60_000,
})

describe('App project lifecycle', () => {
  beforeEach(() => {
    resetStoreForTest()
    store().clearHistory()
    installCanvasDouble()
    // The timeline-height tests write to localStorage, and artist's test setup
    // installs its own store that the shared afterEach does not clear.
    localStorage.clear()
  })

  afterEach(() => {
    uninstallCanvasDouble()
    vi.clearAllMocks()
  })

  describe('the File menu', () => {
    it('opens and closes again from its backdrop', async () => {
      const user = userEvent.setup()
      const { container } = await renderApp()

      await openFileMenu(user)
      expect(screen.getByRole('menu', { name: 'File options' })).toBeInTheDocument()

      await user.click(container.querySelector(`.${styles.menuBackdrop}`) as HTMLElement)
      expect(screen.queryByRole('menu', { name: 'File options' })).not.toBeInTheDocument()
    })

    it('will not export an empty timeline', async () => {
      const user = userEvent.setup()
      await renderApp()

      await openFileMenu(user)

      expect(screen.getByRole('menuitem', { name: /Export Video/ })).toBeDisabled()
    })

    it('exports from the menu once there is a clip', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Export Video/ }))

      expect(await screen.findByRole('heading', { name: 'Export Video' })).toBeInTheDocument()
    })
  })

  describe('a new project', () => {
    it('starts one without asking when nothing would be lost', async () => {
      const user = userEvent.setup()
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /New Project/ }))

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(clearSessionState).toHaveBeenCalled()
      expect(notification()).toBe('New project created')
    })

    // ESCSUITE-448: asked in the editor's own dialog, not confirm(), which
    // a sandboxed embed without allow-modals answers no without asking.
    it('asks before throwing away a timeline', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /New Project/ }))
      const dialog = screen.getByRole('alertdialog', { name: 'Start a new project? Unsaved changes will be lost.' })
      expect(store().project.timeline.clips).toHaveLength(1)
      await user.click(within(dialog).getByRole('button', { name: 'Start new project' }))

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(store().project.timeline.clips).toHaveLength(0)
      expect(store().history.past).toHaveLength(0)
    })

    it('keeps the work when the question is declined', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /New Project/ }))
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(store().project.timeline.clips).toHaveLength(1)
      expect(clearSessionState).not.toHaveBeenCalled()
    })

    it('takes no editor shortcut while the question is up', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /New Project/ }))
      expect(screen.getByRole('alertdialog')).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Delete' })

      expect(store().project.timeline.clips).toHaveLength(1)
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
      expect(store().project.timeline.clips).toHaveLength(1)
    })
  })

  describe('saving', () => {
    it('saves from the quick action button', async () => {
      const user = userEvent.setup()
      await renderApp()

      await user.click(screen.getByRole('button', { name: 'Save project' }))

      await waitFor(() => expect(notification()).toBe('Project saved successfully'))
      expect(saveProject).toHaveBeenCalledWith(
        store().project,
        store().sourceVideos,
        undefined,
        { inPoint: null, outPoint: null, markers: [] }
      )
    })

    it('saves from the File menu', async () => {
      const user = userEvent.setup()
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Save Project/ }))

      await waitFor(() => expect(saveProject).toHaveBeenCalled())
    })
  })

  describe('loading', () => {
    it('does nothing when the picker is dismissed', async () => {
      const user = userEvent.setup()
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Open Project/ }))

      await waitFor(() => expect(showOpenProjectDialog).toHaveBeenCalled())
      expect(loadProject).not.toHaveBeenCalled()
    })

    it('loads straight away when the timeline is empty', async () => {
      const user = userEvent.setup()
      const file = projectFile()
      vi.mocked(showOpenProjectDialog).mockResolvedValueOnce(file)
      vi.mocked(loadProject).mockResolvedValueOnce({
        project: { ...store().project, name: 'Loaded Project' },
        sourceVideos: [{ ...sampleVideo, id: 'loaded1' }],
      })
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Open Project/ }))

      await waitFor(() => expect(notification()).toBe('Project loaded successfully'))
      expect(loadProject).toHaveBeenCalledWith(file)
      expect(store().project.name).toBe('Loaded Project')
      expect(store().sourceVideos.map((v) => v.id)).toEqual(['loaded1'])
    })

    it('reports a project it cannot read', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      vi.mocked(showOpenProjectDialog).mockResolvedValueOnce(projectFile())
      vi.mocked(loadProject).mockRejectedValueOnce(new Error('corrupt'))
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Open Project/ }))

      await waitFor(() => expect(notification()).toBe('Failed to load project'))
      expect(consoleError).toHaveBeenCalledWith('Load failed:', expect.any(Error))
      consoleError.mockRestore()
    })
  })

  describe('the load safety dialog', () => {
    const openWithWork = async (user: ReturnType<typeof userEvent.setup>) => {
      addClip('clip1', 0, 2)
      vi.mocked(showOpenProjectDialog).mockResolvedValueOnce(projectFile())
      await renderApp()
      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Open Project/ }))
      expect(await screen.findByTestId('project-load-dialog')).toBeInTheDocument()
    }

    it('asks before replacing work in progress', async () => {
      const user = userEvent.setup()
      await openWithWork(user)

      await user.click(screen.getByTestId('project-load-cancel'))

      expect(screen.queryByTestId('project-load-dialog')).not.toBeInTheDocument()
      expect(loadProject).not.toHaveBeenCalled()
      expect(store().project.timeline.clips).toHaveLength(1)
    })

    it('saves first when asked to', async () => {
      // The project-manager double resolves an empty project, which the load
      // path logs as a failure; spy so the suite's output stays clean.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      await openWithWork(user)

      await user.click(screen.getByTestId('project-load-save'))

      await waitFor(() => expect(loadProject).toHaveBeenCalled())
      expect(saveProject).toHaveBeenCalled()
      consoleError.mockRestore()
      expect(vi.mocked(saveProject).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(loadProject).mock.invocationCallOrder[0]
      )
    })

    it('does not load, and keeps the dialog open, when that save fails', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      vi.mocked(saveProject).mockRejectedValueOnce(new Error('disk full'))
      await openWithWork(user)

      await user.click(screen.getByTestId('project-load-save'))

      await waitFor(() =>
        expect(consoleError).toHaveBeenCalledWith(
          'Failed to save current project:',
          expect.any(Error)
        )
      )
      expect(loadProject).not.toHaveBeenCalled()
      expect(screen.getByTestId('project-load-save')).toBeInTheDocument()
      consoleError.mockRestore()
    })

    it('asks again when that save left media out, and loads only on Load Anyway (ESCSUITE-696)', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      vi.mocked(saveProject).mockResolvedValueOnce(['"take-1.webm"'])
      await openWithWork(user)

      await user.click(screen.getByTestId('project-load-save'))

      const anyway = await screen.findByRole('button', { name: 'Load Anyway' })
      expect(screen.getByRole('alert')).toHaveTextContent('"take-1.webm"')
      expect(loadProject).not.toHaveBeenCalled()
      expect(store().project.timeline.clips).toHaveLength(1)

      await user.click(anyway)
      await waitFor(() => expect(loadProject).toHaveBeenCalledTimes(1))
      expect(saveProject).toHaveBeenCalledTimes(1)
      consoleError.mockRestore()
    })

    it('discards the current work when asked to', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      await openWithWork(user)

      await user.click(screen.getByTestId('project-load-discard'))

      await waitFor(() => expect(loadProject).toHaveBeenCalled())
      expect(saveProject).not.toHaveBeenCalled()
      consoleError.mockRestore()
    })
  })

  describe('one project-load dialog', () => {
    // ESCSUITE-63: dropping a `.veditor` on the uploader used to open a *second*
    // `ProjectLoadDialog` — the uploader's own, with its own pending file and its
    // own copies of the replace/merge handlers. That flag was not in `modalOpen`,
    // so Ctrl+O still fired from behind it and opened App's copy on top: two
    // mounted dialogs, a duplicate `id="project-load-title"` (the second
    // dialog's `aria-labelledby` then silently resolving to the first heading),
    // a duplicate testid, and two focus traps fighting over Tab.
    const dropProjectFile = async (dropped: File) => {
      const zone = screen.getByText('Drop media or click to browse').parentElement as HTMLElement
      fireEvent.drop(zone, { dataTransfer: { files: [dropped] } })
      expect(await screen.findByTestId('project-load-dialog')).toBeInTheDocument()
    }

    it('shows one dialog, and Ctrl+O cannot stack a second on it', async () => {
      addClip('clip1', 0, 2)
      vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
      await renderApp()

      await dropProjectFile(new File(['{}'], 'dropped.veditor', { type: '' }))
      fireEvent.keyDown(window, { key: 'o', ctrlKey: true })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(screen.getAllByRole('dialog', { name: 'Load Project' })).toHaveLength(1)
      expect(screen.getAllByTestId('project-load-dialog')).toHaveLength(1)
      // The gate held: the picker was never even opened.
      expect(showOpenProjectDialog).not.toHaveBeenCalled()
    })

    it('loads the dropped file from that one dialog', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      const dropped = new File(['{}'], 'dropped.veditor', { type: '' })
      await renderApp()
      await dropProjectFile(dropped)

      await user.click(screen.getByTestId('project-load-discard'))

      await waitFor(() => expect(loadProject).toHaveBeenCalledWith(dropped))
      expect(saveProject).not.toHaveBeenCalled()
      consoleError.mockRestore()
    })

    it('reports a dropped file it cannot read through the notice channel, not an alert', async () => {
      // The drop path used to `alert('Failed to load project file.')` from the
      // uploader's own error handling. It reports through the app's one notice
      // channel now, like every other ARTIST failure and like the File menu's
      // own load — the change this describe exists to pin.
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
      vi.mocked(loadProject).mockRejectedValueOnce(new Error('corrupt'))
      await renderApp()

      const zone = screen.getByText('Drop media or click to browse').parentElement as HTMLElement
      fireEvent.drop(zone, {
        dataTransfer: { files: [new File(['{}'], 'dropped.veditor', { type: '' })] },
      })

      await waitFor(() => expect(notification()).toBe('Failed to load project'))
      expect(alertSpy).not.toHaveBeenCalled()
      expect(consoleError).toHaveBeenCalledWith('Load failed:', expect.any(Error))
      alertSpy.mockRestore()
      consoleError.mockRestore()
    })

    it('loads a dropped file straight away with an empty timeline, and says so', async () => {
      const dropped = new File(['{}'], 'dropped.veditor', { type: '' })
      vi.mocked(loadProject).mockResolvedValueOnce({
        project: { ...store().project, name: 'Dropped Project' },
        sourceVideos: [],
      })
      await renderApp()

      const zone = screen.getByText('Drop media or click to browse').parentElement as HTMLElement
      fireEvent.drop(zone, { dataTransfer: { files: [dropped] } })

      // The drop path used to load in silence, and `alert()` on failure. It is
      // the app's own notice channel now, the same as the File menu's.
      await waitFor(() => expect(notification()).toBe('Project loaded successfully'))
      expect(store().project.name).toBe('Dropped Project')
      expect(screen.queryByTestId('project-load-dialog')).not.toBeInTheDocument()
    })
  })

  describe('the session restore prompt', () => {
    // The saved session is read by more than the restore prompt: since
    // ESCSUITE-268 the media library reads it too, as a reference its "files
    // from earlier sessions" line must not offer. So each case scripts every
    // read, not just the first one to arrive, and puts the double's default
    // (no saved session) back afterwards — `vi.clearAllMocks()` keeps a
    // scripted implementation.
    //
    // A restore reads each source's row too (ESCSUITE-307) and leaves out one
    // whose bytes are gone, so these cases have every row still stored — and
    // put the double's own default (nothing stored) back afterwards.
    beforeEach(() => {
      vi.mocked(getVideo).mockImplementation(async (id) => ({ blob: new Blob(['bytes']), metadata: { ...sampleVideo, id } }))
    })
    afterEach(() => {
      vi.mocked(listSessionStates).mockImplementation(() => Promise.resolve([]))
      vi.mocked(getVideo).mockImplementation(async () => undefined)
    })

    it('restores the saved session', async () => {
      const user = userEvent.setup()
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession())])
      await renderApp()

      expect(await screen.findByText('Resume Previous Session?')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Restore Session' }))

      expect(store().project.name).toBe('Saved Project')
      expect(store().currentTime).toBe(4)
      expect(store().zoom).toBe(2)
      expect(store().history.past).toHaveLength(0)
      expect(notification()).toBe('Session restored')
      expect(screen.queryByText('Resume Previous Session?')).not.toBeInTheDocument()
    })

    it('lists a restored video once when the library already holds its id', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      // resetStoreForTest seeds the library with one source video, and the saved session
      // names that same id — exactly what an autosave of the current session looks like on
      // the next visit.
      expect(store().sourceVideos.map((v) => v.id)).toEqual([sampleVideo.id])
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession())])
      await renderApp()

      await user.click(await screen.findByRole('button', { name: 'Restore Session' }))

      expect(store().sourceVideos.map((v) => v.id)).toEqual([sampleVideo.id])
      expect(screen.getAllByText(sampleVideo.name)).toHaveLength(1)
      expect(screen.getByText('1 item')).toBeInTheDocument()
      // Two library rows under one React key is not cosmetic: React says the behaviour
      // is unsupported, and a click on either row addresses the same source.
      const keyWarning = consoleError.mock.calls.find((args) =>
        args.some((arg) => typeof arg === 'string' && arg.includes('same key'))
      )
      expect(keyWarning).toBeUndefined()
      consoleError.mockRestore()
    })

    it('describes what is on offer', async () => {
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession())])
      await renderApp()

      expect(await screen.findByText('Saved Project')).toBeInTheDocument()
      expect(screen.getByText(/1 video\(s\), 0 clip\(s\) on timeline/)).toBeInTheDocument()
    })

    // ESCSUITE-306: this tab's own slot (a reload) is thrown away; another
    // tab's is left in storage. This case used the default other tab's slot.
    it('throws the session away when the user starts fresh', async () => {
      const user = userEvent.setup()
      sessionStorage.setItem(TAB_ID_KEY, 'reloaded-tab')
      vi.mocked(listSessionStates).mockResolvedValue([slotOf(savedSession(), 'reloaded-tab')])
      await renderApp()

      await user.click(await screen.findByRole('button', { name: 'Start Fresh' }))

      expect(clearSessionState).toHaveBeenCalled()
      expect(store().project.name).not.toBe('Saved Project')
      expect(screen.queryByText('Resume Previous Session?')).not.toBeInTheDocument()
    })

    it('offers nothing for a session with no sources and no clips', async () => {
      vi.mocked(listSessionStates).mockResolvedValue([slotOf({ ...savedSession(), sourceVideos: [] })])
      await renderApp()

      expect(screen.queryByText('Resume Previous Session?')).not.toBeInTheDocument()
    })

    it('carries on when the session lookup fails', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(listSessionStates).mockRejectedValue(new Error('db closed'))
      await renderApp()

      expect(consoleError).toHaveBeenCalledWith('Failed to check session:', expect.any(Error))
      expect(screen.queryByText('Resume Previous Session?')).not.toBeInTheDocument()
      consoleError.mockRestore()
    })
  })

  describe('the editor chrome', () => {
    it('renames the project from the header field', async () => {
      const user = userEvent.setup()
      await renderApp()

      const field = screen.getByLabelText('Project name')
      await user.clear(field)
      await user.type(field, 'Client cut')

      expect(store().project.name).toBe('Client cut')
    })

    it('collapses and reopens the media library', async () => {
      const user = userEvent.setup()
      await renderApp()

      await user.click(screen.getByTitle('Collapse sidebar'))
      expect(screen.queryByText('Media Library')).not.toBeInTheDocument()

      await user.click(screen.getByTitle('Expand sidebar'))
      expect(screen.getByText('Media Library')).toBeInTheDocument()
    })

    it('adds a track from the timeline controls', async () => {
      const user = userEvent.setup()
      await renderApp()

      await user.click(screen.getByRole('button', { name: 'Add Track' }))

      expect(store().project.timeline.tracks).toHaveLength(2)
    })

    it('drags the timeline taller and remembers the height', async () => {
      const { container } = await renderApp()
      const handle = screen.getByTitle('Drag to resize timeline (double-click to reset)')
      const footer = container.querySelector('footer') as HTMLElement

      fireEvent.mouseDown(handle)
      fireEvent.mouseMove(document, { clientY: window.innerHeight - 400 })
      expect(footer).toHaveStyle({ height: '400px' })

      fireEvent.mouseUp(document)
      expect(localStorage.getItem('escapeartist-timeline-height')).toBe('400')
    })

    it('clamps the timeline height to its limits', async () => {
      const { container } = await renderApp()
      const handle = screen.getByTitle('Drag to resize timeline (double-click to reset)')
      const footer = container.querySelector('footer') as HTMLElement

      fireEvent.mouseDown(handle)
      fireEvent.mouseMove(document, { clientY: window.innerHeight - 5000 })
      expect(footer).toHaveStyle({ height: '600px' })

      fireEvent.mouseMove(document, { clientY: window.innerHeight })
      expect(footer).toHaveStyle({ height: '120px' })
      fireEvent.mouseUp(document)
    })

    it('resets the timeline height on a double-click', async () => {
      const user = userEvent.setup()
      const { container } = await renderApp()
      const handle = screen.getByTitle('Drag to resize timeline (double-click to reset)')

      fireEvent.mouseDown(handle)
      fireEvent.mouseMove(document, { clientY: window.innerHeight - 500 })
      fireEvent.mouseUp(document)

      await user.dblClick(handle)

      expect(container.querySelector('footer')).toHaveStyle({ height: '320px' })
      expect(localStorage.getItem('escapeartist-timeline-height')).toBe('320')
      expect(notification()).toBe('Timeline height reset')
    })

    it('starts at the height it was left at', async () => {
      localStorage.setItem('escapeartist-timeline-height', '250')

      const { container } = await renderApp()

      expect(container.querySelector('footer')).toHaveStyle({ height: '250px' })
    })

    it('opens and closes the export dialog from the header', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 2)
      await renderApp()

      await user.click(screen.getByRole('button', { name: 'Export video' }))
      expect(await screen.findByRole('heading', { name: 'Export Video' })).toBeInTheDocument()

      await user.click(screen.getByTitle('Close'))
      expect(screen.queryByRole('heading', { name: 'Export Video' })).not.toBeInTheDocument()
    })

    it('opens the shortcut sheet from the toolbar and closes it again', async () => {
      const user = userEvent.setup()
      await renderApp()

      await user.click(screen.getByTitle('Keyboard Shortcuts (?)'))
      expect(screen.getByRole('heading', { name: 'Keyboard Shortcuts' })).toBeInTheDocument()

      await user.click(screen.getByTitle('Close (Escape)'))
      expect(screen.queryByRole('heading', { name: 'Keyboard Shortcuts' })).not.toBeInTheDocument()
    })

    it('exports just the selected region from the timeline', async () => {
      const user = userEvent.setup()
      addClip('clip1', 0, 10)
      store().setInPoint(2)
      store().setOutPoint(6)
      await renderApp()

      await user.click(screen.getByRole('button', { name: 'Export Section' }))

      expect(await screen.findByRole('heading', { name: 'Export Video' })).toBeInTheDocument()
    })

    it('shows a loading overlay while a project is being read', async () => {
      const user = userEvent.setup()
      let finishLoad: (value: { project: unknown; sourceVideos: unknown[] }) => void = () => {}
      vi.mocked(showOpenProjectDialog).mockResolvedValueOnce(projectFile())
      vi.mocked(loadProject).mockReturnValueOnce(
        new Promise((resolve) => {
          finishLoad = resolve as typeof finishLoad
        }) as ReturnType<typeof loadProject>
      )
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Open Project/ }))

      expect(await screen.findByText('Loading project...')).toBeInTheDocument()

      await act(async () => {
        finishLoad({ project: store().project, sourceVideos: [] })
      })
      await waitFor(() => expect(screen.queryByText('Loading project...')).not.toBeInTheDocument())
    })

    // ESCSUITE-718: a shortcut pressed after "Discard & Load" still edited the
    // outgoing project, and the load then threw that edit away.
    it.each([
      ['succeeds', true],
      ['fails', false],
    ])('takes no edit while a project is being read, and takes them again once the read %s', async (_, succeeds) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const user = userEvent.setup()
      let settle: () => void = () => {}
      vi.mocked(showOpenProjectDialog).mockResolvedValueOnce(projectFile())
      vi.mocked(loadProject).mockReturnValueOnce(
        new Promise((resolve, reject) => {
          settle = () => {
            if (succeeds) resolve({ project: store().project, sourceVideos: [] } as Awaited<ReturnType<typeof loadProject>>)
            else reject(new Error('corrupt'))
          }
        })
      )
      addClip('clip1', 0, 2)
      store().setSelectedClipId('clip1')
      const clips = () => store().project.timeline.clips.length
      await renderApp()

      await openFileMenu(user)
      await user.click(screen.getByRole('menuitem', { name: /Open Project/ }))
      await user.click(await screen.findByTestId('project-load-discard'))

      const overlay = await screen.findByRole('dialog', { name: 'Loading project...' })
      expect(overlay).toHaveFocus()
      await user.keyboard('{Control>}d{/Control}')
      expect(clips()).toBe(1)
      await user.keyboard('{Delete}')
      expect(clips()).toBe(1)
      await user.tab()
      expect(overlay).toHaveFocus()
      await user.keyboard('{Escape}')
      expect(overlay).toBeInTheDocument()

      await act(async () => settle())
      expect(overlay).not.toBeInTheDocument()
      act(() => store().setSelectedClipId('clip1'))
      await user.keyboard('{Control>}d{/Control}')
      expect(clips()).toBe(2)
      consoleError.mockRestore()
    })
  })
})
