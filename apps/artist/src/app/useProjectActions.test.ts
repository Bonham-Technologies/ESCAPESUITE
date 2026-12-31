// The project actions: saving, opening (with the safety dialog in front of
// it) and starting over.
//
// The two modules that reach outside the editor — the project file
// reader/writer and session storage — are replaced with the same recording
// doubles the App suite uses. Everything else is a plain `vi.fn()`, so each
// test can say exactly which store writes an action made.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useProjectActions, type ProjectActionsDeps } from './useProjectActions'
import * as confirmModule from './confirmAction'
import { findMissingSources, loadProject, saveProject, saveProjectToFile, showOpenProjectDialog } from '../core/projectManager'
import { rememberFileHandle } from '../core/saveFile'
import { domError, fakeFileHandle, installSavePicker } from '../test/doubles/fileHandle'
import { ProjectFileError } from '../core/projectFileFormat'
import { analytics } from '../utils/analytics'
import { revokeSourceThumbnails } from '../core/storage'
import { requestStoragePersistence } from '@escapesuite/shared/storage'
import { useEditorStore } from '../store/projectStore'
import { resetStoreForTest, store } from '../test/fixtures/projectStore'
import { sampleVideo } from '../test/appDoubles'
import { installMediaElementDoubles } from '../test/doubles/media'

vi.mock('../core/storage', async () => (await import('../test/appDoubles')).storageDouble())
// ESCSUITE-468: the request itself is the shared module's, tested there.
vi.mock('@escapesuite/shared/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@escapesuite/shared/storage')>()),
  requestStoragePersistence: vi.fn(async () => false),
}))
vi.mock('../core/projectManager', async () =>
  (await import('../test/appDoubles')).projectManagerDouble()
)

const projectFile = () => new File(['{}'], 'demo.escape', { type: 'application/json' })

let deps: ProjectActionsDeps

const mountActions = (overrides: Partial<ProjectActionsDeps> = {}) => {
  deps = { ...deps, ...overrides }
  return renderHook(() => useProjectActions(deps))
}

beforeEach(() => {
  resetStoreForTest()
  // resetStoreForTest() drives the REAL store's resetProject(), which calls
  // the same (mocked) revokeSourceThumbnails this file asserts on — clear
  // that setup call so a test's own assertion only sees what it did itself.
  vi.mocked(revokeSourceThumbnails).mockClear()
  // Put the doubles back to their quiet defaults: vi.clearAllMocks() forgets
  // the calls but keeps whatever implementation the last test installed.
  vi.mocked(saveProject).mockResolvedValue([])
  vi.mocked(loadProject).mockResolvedValue({ project: {} as never, sourceVideos: [] })
  vi.mocked(showOpenProjectDialog).mockResolvedValue(null)
  deps = {
    project: useEditorStore.getState().project,
    sourceVideos: [{ ...sampleVideo }],
    clipCount: 0,
    resetProject: vi.fn(),
    setProject: vi.fn(),
    addSourceVideo: vi.fn(),
    clearHistory: vi.fn(),
    showNotification: vi.fn(),
    clearSession: vi.fn(),
  }
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('saving', () => {
  it('writes the project and its media, and says so', async () => {
    const { result } = mountActions()

    await act(async () => {
      await result.current.handleSaveProject()
    })

    expect(saveProject).toHaveBeenCalledWith(deps.project, deps.sourceVideos, undefined, {
      inPoint: null,
      outPoint: null,
      markers: [],
    })
    expect(deps.showNotification).toHaveBeenCalledWith('Project saved successfully', 'success')
    expect(result.current.isSaving).toBe(false)
  })

  // ESCSUITE-468: a saved project asks the browser to keep the library its
  // media sits in (only the session's first ask reaches the browser).
  it('asks the browser to keep the library once the project is saved', async () => {
    const { result } = mountActions()

    expect(requestStoragePersistence).not.toHaveBeenCalled()
    await act(async () => {
      await result.current.handleSaveProject()
    })

    expect(requestStoragePersistence).toHaveBeenCalledTimes(1)
  })

  it('does not ask when the save fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(saveProject).mockRejectedValue(new Error('disk full'))
    const { result } = mountActions()

    await act(async () => {
      await result.current.handleSaveProject()
    })

    expect(requestStoragePersistence).not.toHaveBeenCalled()
  })

  it('names the earlier project when a download fails after replacement', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail!: (error: Error) => void
    vi.mocked(saveProject).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
    const { result, rerender } = mountActions({ project: { ...deps.project, name: 'A' } })
    let saving!: Promise<void>
    act(() => { saving = result.current.handleSaveProject() })
    act(() => result.current.forgetProjectFile())
    deps.project = { ...deps.project, name: 'B' }
    rerender()
    await act(async () => { fail(new Error('download refused')); await saving })
    expect(deps.showNotification).toHaveBeenCalledWith(expect.stringMatching(/"A".*Failed to save project/), 'error')
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"A"'), expect.any(Error))
    expect(result.current.isSaving).toBe(false)
  })

  it('holds isSaving up for as long as the write takes', async () => {
    let finishSave!: () => void
    vi.mocked(saveProject).mockReturnValue(new Promise((resolve) => { finishSave = () => resolve([]) }))
    const { result } = mountActions()

    act(() => { void result.current.handleSaveProject() })
    expect(result.current.isSaving).toBe(true)

    await act(async () => { finishSave() })
    expect(result.current.isSaving).toBe(false)
  })

  it('reports a failed write and lets go of the flag', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(saveProject).mockRejectedValue(new Error('disk full'))
    const { result } = mountActions()

    await act(async () => {
      await result.current.handleSaveProject()
    })

    expect(consoleError).toHaveBeenCalledWith('Save failed:', expect.any(Error))
    expect(deps.showNotification).toHaveBeenCalledWith('Failed to save project', 'error')
    expect(result.current.isSaving).toBe(false)
  })
})

// The writer's one refusal (ESCSUITE-260): an index past MAX_INDEX_BYTES.
// Unreachable in practice, and shown by name when it happens. The class is the
// real one: core/projectFileFormat is not mocked, so `instanceof` means the
// same here and in the hook.
describe('a save the writer refuses (ESCSUITE-260)', () => {
  const refusal = () =>
    new ProjectFileError("This project's index is 70000000 bytes, over the 67108864-byte limit a project file can hold.")

  it('shows the refusal\'s own sentence, not the generic one, and does not count a save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(analytics, 'projectSaved').mockImplementation(() => {})
    vi.mocked(saveProject).mockRejectedValue(refusal())
    const { result } = mountActions()

    await act(async () => {
      await result.current.handleSaveProject()
    })

    expect(deps.showNotification).toHaveBeenCalledWith(refusal().message, 'error')
    expect(deps.showNotification).not.toHaveBeenCalledWith('Failed to save project', 'error')
    expect(analytics.projectSaved).not.toHaveBeenCalled()
    expect(result.current.isSaving).toBe(false)
  })

  it('counts a save that did land', async () => {
    vi.spyOn(analytics, 'projectSaved').mockImplementation(() => {})
    const { result } = mountActions()
    await act(async () => {
      await result.current.handleSaveProject()
    })
    expect(analytics.projectSaved).toHaveBeenCalledTimes(1)
  })

  it('save-and-load shows the sentence, does not load, and keeps the dialog and file for another choice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    const { result } = mountActions({ clipCount: 2 })
    await act(async () => {
      await result.current.handleLoadProject()
    })
    expect(result.current.showProjectLoadDialog).toBe(true)
    vi.mocked(saveProject).mockRejectedValue(refusal())

    await act(async () => {
      await result.current.handleProjectLoadSaveAndLoad()
    })

    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(true)
    // The dialog says it (ESCSUITE-675), and no toast repeats it (ESCSUITE-733)...
    expect(deps.showNotification).not.toHaveBeenCalled()
    expect(result.current.projectLoadSaveError).toBe(refusal().message)
    // ...but not once the question is a new one.
    act(() => result.current.handleProjectFile(projectFile()))
    expect(result.current.projectLoadSaveError).toBeNull()

    // The file is still pending: discarding now loads it.
    await act(async () => {
      await result.current.handleProjectLoadDiscardAndLoad()
    })
    expect(loadProject).toHaveBeenCalledTimes(1)
  })
})

describe('opening a project', () => {
  it('does nothing when the file picker is dismissed', async () => {
    const { result } = mountActions({ clipCount: 3 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(false)
  })

  it('loads straight away when the timeline is empty', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    vi.mocked(loadProject).mockResolvedValue({
      project: { ...deps.project, name: 'Opened' },
      sourceVideos: [{ ...sampleVideo }],
    })
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(deps.resetProject).toHaveBeenCalled()
    expect(deps.setProject).toHaveBeenCalledWith(expect.objectContaining({ name: 'Opened' }))
    // ESCSUITE-113 (review round 2): addSourceVideo is now called from an
    // explicit loop rather than `loadedVideos.forEach`, so it is called with
    // just the source — not forEach's incidental (element, index, array).
    expect(deps.addSourceVideo).toHaveBeenCalledWith(expect.objectContaining({ id: sampleVideo.id }))
    expect(deps.showNotification).toHaveBeenCalledWith('Project loaded successfully', 'success')
    expect(result.current.showProjectLoadDialog).toBe(false)
    expect(result.current.isLoading).toBe(false)
    // ESCSUITE-164: resetProject() + setProject() + one addSourceVideo per
    // source each push history on their own — clearHistory() runs once every
    // source has landed, parity with useSessionRestore and handleNewProject,
    // so opening a file is one undoable step at most (here: none at all).
    expect(deps.clearHistory).toHaveBeenCalled()
  })

  // ESCSUITE-164: on the REAL store, resetProject() + setProject() + two
  // addSourceVideo calls are four separate history pushes — one Ctrl+Z used
  // to land the user on "loaded project, one of two sources missing" rather
  // than back on whatever was open before. clearHistory() makes the whole
  // load a single non-undoable step, the way a session restore and New
  // Project already are.
  it('is not undoable — clearHistory() once every source is in, so opening a project is a new document, not an edit', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    const srcA = { ...sampleVideo, id: 'srcA' }
    const srcB = { ...sampleVideo, id: 'srcB' }
    vi.mocked(loadProject).mockResolvedValue({
      project: { ...deps.project, name: 'Loaded Project' },
      sourceVideos: [srcA, srcB],
    })
    const { result } = mountActions({
      clipCount: 0,
      resetProject: () => store().resetProject(),
      setProject: (p) => store().setProject(p),
      addSourceVideo: (v) => store().addSourceVideo(v),
      clearHistory: () => store().clearHistory(),
    })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(useEditorStore.getState().history).toEqual({ past: [], future: [] })

    act(() => { store().undo() })

    expect(useEditorStore.getState().project.name).toBe('Loaded Project')
    expect(useEditorStore.getState().sourceVideos.map((v) => v.id)).toEqual(['srcA', 'srcB'])
  })

  it('asks first when there is work on the timeline', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    const { result } = mountActions({ clipCount: 2 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(loadProject).not.toHaveBeenCalled()
  })

  it('holds isLoading up for as long as the read takes', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    let finishLoad!: (value: { project: never; sourceVideos: never[] }) => void
    vi.mocked(loadProject).mockReturnValue(
      new Promise((resolve) => { finishLoad = resolve as typeof finishLoad })
    )
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      void result.current.handleLoadProject()
    })
    expect(result.current.isLoading).toBe(true)

    await act(async () => {
      finishLoad({ project: deps.project as never, sourceVideos: [] })
    })
    expect(result.current.isLoading).toBe(false)
  })

  it('allows another Open after cancellation and asks about edits made while picking', async () => {
    let choose!: (file: File | null) => void
    const picker = () => new Promise<File | null>((resolve) => { choose = resolve })
    vi.mocked(showOpenProjectDialog).mockImplementation(picker)
    const { result, rerender } = mountActions()
    let opening!: Promise<void>
    act(() => { opening = result.current.handleLoadProject() })
    expect(showOpenProjectDialog).toHaveBeenCalledTimes(1)
    expect(loadProject).not.toHaveBeenCalled()
    await act(async () => { choose(null); await opening })
    act(() => { opening = result.current.handleLoadProject() })
    deps.clipCount = 1
    rerender()
    await act(async () => { choose(projectFile()); await opening })
    expect(showOpenProjectDialog).toHaveBeenCalledTimes(2)
    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(loadProject).not.toHaveBeenCalled()
  })

  it.each(['picker', 'drop'])('a %s supersedes a picker with no cancel event and ignores its late file', async (via) => {
    const { result } = mountActions()
    const next = new File([], 'next.veditor')
    let choose!: (file: File) => void
    vi.mocked(showOpenProjectDialog)
      .mockResolvedValue(next)
      .mockReturnValueOnce(new Promise((resolve) => { choose = resolve }))
    let first!: Promise<void>
    act(() => { first = result.current.handleLoadProject() })
    await act(async () => {
      if (via === 'picker') await result.current.handleLoadProject()
      else result.current.handleProjectFile(next)
    })
    expect(vi.mocked(loadProject).mock.calls[0]?.[0]).toBe(next)
    await act(async () => { choose(projectFile()); await first })
    expect(loadProject).toHaveBeenCalledTimes(1)
  })

  it.each(['cancel', 'replace', 'discard'])('refuses an obsolete Save & Load after %s', async (action) => {
    const { result } = mountActions({ clipCount: 1 })
    const first = new File([], 'A.veditor')
    const next = new File([], 'B.veditor')
    vi.mocked(loadProject).mockImplementation(async (file) => ({
      project: { ...deps.project, name: file.name }, sourceVideos: [],
    }))
    let finish!: () => void
    vi.mocked(saveProject).mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve([]) }))
    act(() => result.current.handleProjectFile(first))
    let saving!: Promise<void>
    act(() => { saving = result.current.handleProjectLoadSaveAndLoad() })
    if (action !== 'replace') act(() => result.current.handleProjectLoadCancel())
    if (action !== 'cancel') act(() => result.current.handleProjectFile(next))
    if (action === 'discard') await act(result.current.handleProjectLoadDiscardAndLoad)
    await act(async () => { finish(); await saving })
    expect(vi.mocked(loadProject).mock.calls.some(([file]) => file === first)).toBe(false)
    if (action === 'cancel') {
      expect(deps.resetProject).not.toHaveBeenCalled()
      return
    }
    // A writer may keep Discard disabled until the save has settled.
    if (result.current.showProjectLoadDialog) await act(result.current.handleProjectLoadDiscardAndLoad)
    expect(loadProject).toHaveBeenCalledExactlyOnceWith(next)
    expect(deps.setProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: next.name }))
  })

  it.each(['failure', 'success'])('ignores picker and uploader while reading until %s settles', async (outcome) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountActions()
    const first = projectFile()
    const second = new File([], 'second.veditor')
    let finish!: () => void
    vi.mocked(loadProject).mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => outcome === 'failure'
        ? reject(new ProjectFileError('rollback finished'))
        : resolve({ project: deps.project, sourceVideos: [] })
    })).mockResolvedValue({ project: { ...deps.project, name: 'Second' }, sourceVideos: [] })
    vi.mocked(showOpenProjectDialog).mockResolvedValue(second)
    await act(async () => {
      result.current.handleProjectFile(first)
      result.current.handleProjectFile(second)
      await result.current.handleLoadProject()
    })
    expect(loadProject).toHaveBeenCalledExactlyOnceWith(first)
    expect(showOpenProjectDialog).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(true)
    await act(async () => { finish() })
    expect(result.current.isLoading).toBe(false)
    expect(deps.resetProject).toHaveBeenCalledTimes(outcome === 'failure' ? 0 : 1)
    await act(result.current.handleLoadProject)
    expect(deps.setProject).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Second' }))
  })

  it('keeps the uploader from opening a second dialog during an accepted replacement', async () => {
    const { result } = mountActions({ clipCount: 1 })
    const file = projectFile()
    let finish!: () => void
    vi.mocked(loadProject).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ project: deps.project, sourceVideos: [] })
    }))
    act(() => result.current.handleProjectFile(file))
    let replacing!: Promise<void>
    act(() => { replacing = result.current.handleProjectLoadDiscardAndLoad() })
    act(() => result.current.handleProjectFile(new File([], 'next.veditor')))
    expect(result.current.showProjectLoadDialog).toBe(false)
    await act(async () => { finish(); await replacing })
    expect(loadProject).toHaveBeenCalledExactlyOnceWith(file)
    expect(result.current.showProjectLoadDialog).toBe(false)
  })

  it('reports a file it cannot read', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    vi.mocked(loadProject).mockRejectedValue(new Error('not a project'))
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(consoleError).toHaveBeenCalledWith('Load failed:', expect.any(Error))
    expect(deps.showNotification).toHaveBeenCalledWith('Failed to load project', 'error')
    expect(result.current.isLoading).toBe(false)
    // loadProject itself is what threw — there is nothing it minted to revoke.
    expect(revokeSourceThumbnails).not.toHaveBeenCalled()
  })

  it('names a project file it refused, in the sentence a malformed project uses (ESCSUITE-260)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    vi.mocked(loadProject).mockRejectedValue(
      new ProjectFileError('This project needs 1.5 GiB of storage and this browser has 1.0 GiB free.')
    )
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(deps.showNotification).toHaveBeenCalledWith(
      'Failed to load project: This project needs 1.5 GiB of storage and this browser has 1.0 GiB free.',
      'error'
    )
    expect(deps.resetProject).not.toHaveBeenCalled()
    expect(revokeSourceThumbnails).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
  })

  it('names a source the real loader could not decode, through the same sentence (ESCSUITE-302)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const media = installMediaElementDoubles({ video: { fail: true } })
    const actual = await vi.importActual<typeof import('../core/projectManager')>('../core/projectManager')
    vi.mocked(loadProject).mockImplementation(actual.loadProject)
    // A v1 file whose one source has no saved metadata, so the loader probes it.
    const file = new File(
      [
        JSON.stringify({
          version: 1,
          project: {
            id: 'p', name: 'P', created: 1, modified: 1, resolution: { width: 1280, height: 720 },
            timeline: {
              tracks: [{ id: 't1', name: 'Track 1', index: 0, visible: true, locked: false, muted: false, volume: 1, height: 60 }],
              clips: [{ id: 'c1', sourceVideoId: 'v1', name: 'c1', startTime: 0, endTime: 2, duration: 2, trackId: 't1', timelinePosition: 0 }],
              textOverlays: [], shapeOverlays: [], duration: 2,
            },
          },
          videos: [{ id: 'v1', name: 'clip.mp4', mimeType: 'video/mp4', data: btoa('abc') }],
        }),
      ],
      'old.veditor',
      { type: 'application/json' }
    )
    vi.mocked(showOpenProjectDialog).mockResolvedValue(file)
    const { result } = mountActions({ clipCount: 0 })

    try {
      await act(async () => {
        await result.current.handleLoadProject()
      })
    } finally {
      media.uninstall()
    }

    expect(deps.showNotification).toHaveBeenCalledWith(
      'Failed to load project: videos[0] ("clip.mp4") could not be decoded',
      'error'
    )
    expect(deps.resetProject).not.toHaveBeenCalled()
  })

  it('rejects a malformed project without emptying the editor first (ESCSUITE-102), and revokes the incoming thumbnails loadProject already minted', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    // A file that parses as JSON but is not a shape parseProject accepts —
    // no clips array on the timeline. loadProject still minted a thumbnail
    // for whatever it read before parseProject ever saw the result.
    const incoming = { ...sampleVideo, id: 'incoming', thumbnailUrl: 'blob:incoming' }
    vi.mocked(loadProject).mockResolvedValue({
      project: { id: 'p', name: 'Bad', created: 1, modified: 1, resolution: { width: 1920, height: 1080 }, timeline: {} } as never,
      sourceVideos: [incoming],
    })
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(deps.resetProject).not.toHaveBeenCalled()
    expect(deps.setProject).not.toHaveBeenCalled()
    expect(deps.addSourceVideo).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('Failed to load project'),
      'error'
    )
    expect(result.current.isLoading).toBe(false)
    // ESCSUITE-113: nothing is ever going to render these now, and nothing
    // else would ever free them either.
    expect(revokeSourceThumbnails).toHaveBeenCalledWith([incoming])
    // ESCSUITE-164: parseProject refused before resetProject/setProject ever
    // ran — there is no freshly loaded project to make non-undoable, and
    // whatever undo history the editor held must survive untouched.
    expect(deps.clearHistory).not.toHaveBeenCalled()
  })

  // ESCSUITE-113: loadProject succeeded (it minted thumbnails) but something
  // after it — here, parseProject itself — threw before the sources ever
  // reached the store. The outer catch is the only place left that can free
  // them.
  it('revokes what loadProject minted when something after it throws before the sources are ever added', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    const incoming = { ...sampleVideo, id: 'incoming', thumbnailUrl: 'blob:incoming' }
    vi.mocked(loadProject).mockResolvedValue({
      project: { ...deps.project, name: 'Opened' },
      sourceVideos: [incoming],
    })
    vi.mocked(deps.setProject).mockImplementation(() => { throw new Error('store exploded') })
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(consoleError).toHaveBeenCalledWith('Load failed:', expect.any(Error))
    expect(revokeSourceThumbnails).toHaveBeenCalledWith([incoming])
    // ESCSUITE-164: setProject threw before any source ever reached the
    // store — clearHistory() sits after the addSourceVideo loop, so this
    // throw never reaches it either.
    expect(deps.clearHistory).not.toHaveBeenCalled()
  })

  // ESCSUITE-113 (round 2 re-review): the loop shrinks `mintedButNotYetOwned`
  // after every successful addSourceVideo, so a throw partway through a
  // multi-source load revokes only the sources the store never took in —
  // never the ones already live and on screen. A plain forEach would revoke
  // all three here.
  it('revokes only the sources the store never took in when addSourceVideo throws partway through', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    const incoming = ['a', 'b', 'c'].map((id) => ({ ...sampleVideo, id, thumbnailUrl: `blob:${id}` }))
    vi.mocked(loadProject).mockResolvedValue({
      project: { ...deps.project, name: 'Opened' },
      sourceVideos: incoming,
    })
    vi.mocked(deps.addSourceVideo)
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => { throw new Error('store exploded') })
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(consoleError).toHaveBeenCalledWith('Load failed:', expect.any(Error))
    expect(deps.addSourceVideo).toHaveBeenCalledTimes(2)
    expect(revokeSourceThumbnails).toHaveBeenCalledTimes(1)
    expect(revokeSourceThumbnails).toHaveBeenCalledWith([incoming[1], incoming[2]])
    // ESCSUITE-164: clearHistory() only runs once every source has landed —
    // a load that dies partway through must not wipe whatever undo history
    // the editor held before the user picked this (now-rejected) file.
    expect(deps.clearHistory).not.toHaveBeenCalled()
  })

  it('does not revoke a source that made it into the store before a load is reported successful', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    vi.mocked(loadProject).mockResolvedValue({
      project: { ...deps.project, name: 'Opened' },
      sourceVideos: [{ ...sampleVideo, id: 'incoming', thumbnailUrl: 'blob:incoming' }],
    })
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(deps.addSourceVideo).toHaveBeenCalled()
    expect(revokeSourceThumbnails).not.toHaveBeenCalled()
  })

  // ESCSUITE-113 (MINOR 1 review): resetProject() itself owns revoking the
  // outgoing library — real behaviour pinned through the REAL store, the
  // same pattern the ESCSUITE-102 review test below uses, rather than a
  // mocked resetProject that would hide whether the real one still does it.
  it('revoking the outgoing library on load goes through the REAL resetProject, not a second call from this hook', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    vi.mocked(loadProject).mockResolvedValue({
      project: { ...deps.project, name: 'Opened' },
      sourceVideos: [],
    })
    store().addSourceVideo({ ...sampleVideo, id: 'outgoing', thumbnailUrl: 'blob:outgoing' })
    const { result } = mountActions({
      clipCount: 0,
      resetProject: () => store().resetProject(),
      setProject: (p) => store().setProject(p),
      addSourceVideo: (v) => store().addSourceVideo(v),
    })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:outgoing')
    expect(store().sourceVideos.find((v) => v.id === 'outgoing')).toBeUndefined()
  })

  it('leaves the REAL store untouched by a bad file — same project reference, no history entry (ESCSUITE-102 review)', async () => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    vi.mocked(loadProject).mockResolvedValue({
      project: {
        id: 'p', name: 'Bad', created: 1, modified: 1,
        resolution: { width: 1920, height: 1080 }, timeline: {},
      } as never,
      sourceVideos: [],
    })
    const projectBefore = useEditorStore.getState().project
    const historyLengthBefore = useEditorStore.getState().history.past.length
    // Wired to the real store's own actions, not the vi.fn() doubles every
    // other test in this file uses — this test is about what the store
    // itself ends up holding, not about which callback was invoked.
    const { result } = mountActions({
      resetProject: () => store().resetProject(),
      setProject: (p) => store().setProject(p),
      clipCount: 0,
    })

    await act(async () => {
      await result.current.handleLoadProject()
    })

    expect(useEditorStore.getState().project).toBe(projectBefore)
    expect(useEditorStore.getState().history.past).toHaveLength(historyLengthBefore)
  })
})

describe('a project file handed in from elsewhere', () => {
  // `handleProjectFile` is the "given a project file" half of
  // `handleLoadProject`, exposed so the uploader's drop/pick path can ask the
  // same question instead of owning a second dialog of its own (ESCSUITE-63).
  it('loads it straight away when the timeline is empty', async () => {
    const file = projectFile()
    vi.mocked(loadProject).mockResolvedValue({
      project: { ...deps.project, name: 'Dropped' },
      sourceVideos: [],
    })
    const { result } = mountActions({ clipCount: 0 })

    await act(async () => {
      result.current.handleProjectFile(file)
    })

    expect(loadProject).toHaveBeenCalledWith(file)
    expect(deps.setProject).toHaveBeenCalledWith(expect.objectContaining({ name: 'Dropped' }))
    expect(deps.showNotification).toHaveBeenCalledWith('Project loaded successfully', 'success')
    expect(result.current.showProjectLoadDialog).toBe(false)
    // Nothing was picked: the file arrived from the caller, not the file picker.
    expect(showOpenProjectDialog).not.toHaveBeenCalled()
  })

  it('asks first when there is work on the timeline, and the answer loads that file', async () => {
    const file = projectFile()
    const { result } = mountActions({ clipCount: 2 })

    act(() => {
      result.current.handleProjectFile(file)
    })
    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(loadProject).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.handleProjectLoadDiscardAndLoad()
    })

    expect(loadProject).toHaveBeenCalledWith(file)
  })
})

describe('the safety dialog', () => {
  /** Open the dialog the way Ctrl+O over a populated timeline does. */
  const openDialog = async (result: { current: { handleLoadProject: () => Promise<void> } }) => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    await act(async () => {
      await result.current.handleLoadProject()
    })
  }

  it('cancelling shuts the dialog and forgets the file', async () => {
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)

    act(() => result.current.handleProjectLoadCancel())
    expect(result.current.showProjectLoadDialog).toBe(false)

    // The file is gone, so "save and load anyway" now has nothing to load.
    await act(async () => {
      await result.current.handleProjectLoadSaveAndLoad()
    })
    expect(loadProject).not.toHaveBeenCalled()
  })

  it('cancelling a pending write prevents even the first read of the incoming file', async () => {
    let finish!: () => void
    vi.mocked(saveProject).mockReturnValue(new Promise((resolve) => { finish = () => resolve([]) }))
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)
    let saving!: Promise<void>
    act(() => { saving = result.current.handleProjectLoadSaveAndLoad() })
    act(() => result.current.handleProjectLoadCancel())
    await act(async () => { finish(); await saving })
    expect(loadProject).not.toHaveBeenCalled()
    expect(deps.resetProject).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledExactlyOnceWith('Project saved successfully', 'success')
  })

  it('keeps an accepted second question through the first load’s reset', async () => {
    const { result } = mountActions({ clipCount: 2 })
    const first = new File([], 'A.veditor')
    const next = new File([], 'B.veditor')
    let finish!: () => void
    vi.mocked(loadProject).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ project: { ...deps.project, name: 'A' }, sourceVideos: [] })
    })).mockResolvedValue({ project: { ...deps.project, name: 'B' }, sourceVideos: [] })
    act(() => result.current.handleProjectFile(first))
    let reading!: Promise<void>
    act(() => { reading = result.current.handleProjectLoadDiscardAndLoad() })
    vi.mocked(showOpenProjectDialog).mockResolvedValue(next)
    await act(result.current.handleLoadProject)
    const accepted = vi.mocked(showOpenProjectDialog).mock.calls.length > 0
    expect(result.current.showProjectLoadDialog).toBe(accepted)
    await act(async () => { finish(); await reading })
    expect(deps.setProject).toHaveBeenCalledWith(expect.objectContaining({ name: 'A' }))
    // A serialized Open (ESCSUITE-688) refuses a picker during the read.
    if (!accepted) await act(result.current.handleLoadProject)
    expect(result.current.showProjectLoadDialog).toBe(true)
    await act(result.current.handleProjectLoadDiscardAndLoad)
    expect(vi.mocked(loadProject).mock.calls[1]?.[0]).toBe(next)
    expect(deps.setProject).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'B' }))
  })

  it.each(['host', 'new'])('the %s project replacement revokes an outstanding decision', async (source) => {
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)
    let finish!: () => void
    vi.mocked(saveProject).mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve([]) }))
    let saving!: Promise<void>
    act(() => { saving = result.current.handleProjectLoadSaveAndLoad() })
    if (source === 'host') act(() => result.current.forgetProjectFile())
    else {
      vi.spyOn(confirmModule, 'confirmAction').mockResolvedValue(true)
      await act(result.current.handleNewProject)
    }
    expect(result.current.showProjectLoadDialog).toBe(false)
    await act(async () => { finish(); await saving })
    expect(loadProject).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalledWith('Project saved successfully', 'success')
    expect(result.current.isSaving).toBe(false)
  })

  it('a new request for even the same File needs its own decision', async () => {
    let finish!: () => void
    vi.mocked(saveProject).mockReturnValue(new Promise((resolve) => { finish = () => resolve([]) }))
    const { result } = mountActions({ clipCount: 2 })
    const file = projectFile()
    act(() => result.current.handleProjectFile(file))
    let saving!: Promise<void>
    act(() => { saving = result.current.handleProjectLoadSaveAndLoad() })
    act(() => result.current.handleProjectFile(file))
    await act(async () => { finish(); await saving })
    expect(loadProject).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledExactlyOnceWith('Project saved successfully', 'success')
    expect(result.current.showProjectLoadDialog).toBe(true)
    await act(result.current.handleProjectLoadDiscardAndLoad)
    expect(loadProject).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('accepts one answer per request, including same-tick clicks', async () => {
    let finish!: () => void
    vi.mocked(saveProject).mockReturnValue(new Promise((resolve) => { finish = () => resolve([]) }))
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)
    const actions = result.current
    await act(async () => {
      const first = actions.handleProjectLoadSaveAndLoad()
      const second = actions.handleProjectLoadSaveAndLoad()
      const discard = actions.handleProjectLoadDiscardAndLoad()
      expect(loadProject).not.toHaveBeenCalled()
      finish()
      await Promise.all([first, second, discard])
    })
    expect(saveProject).toHaveBeenCalledTimes(1)
    expect(loadProject).toHaveBeenCalledTimes(1)

    await openDialog(result)
    const next = result.current
    await act(async () => {
      await Promise.all([next.handleProjectLoadDiscardAndLoad(), next.handleProjectLoadDiscardAndLoad(),
        next.handleProjectLoadSaveAndLoad()])
    })
    expect(loadProject).toHaveBeenCalledTimes(2)
    expect(saveProject).toHaveBeenCalledTimes(1)
  })

  it('keeps the dialog mounted while the save is running', async () => {
    let finishSave!: () => void
    vi.mocked(saveProject).mockReturnValue(new Promise((resolve) => { finishSave = () => resolve([]) }))
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)

    let pending!: Promise<void>
    act(() => { pending = result.current.handleProjectLoadSaveAndLoad() })
    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(loadProject).not.toHaveBeenCalled()

    await act(async () => { finishSave(); await pending })
    expect(result.current.showProjectLoadDialog).toBe(false)
    expect(loadProject).toHaveBeenCalled()
  })

  it('saves before it loads when asked to', async () => {
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)

    await act(async () => {
      await result.current.handleProjectLoadSaveAndLoad()
    })

    expect(deps.showNotification).toHaveBeenCalledWith('Project saved', 'success')
    expect(result.current.showProjectLoadDialog).toBe(false)
    const saved = vi.mocked(saveProject).mock.invocationCallOrder[0]
    const loaded = vi.mocked(loadProject).mock.invocationCallOrder[0]
    expect(saved).toBeLessThan(loaded)
  })

  it('does not load when the save it was asked for fails, and leaves the dialog open', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)
    vi.mocked(saveProject).mockRejectedValue(new Error('disk full'))

    await act(async () => {
      await result.current.handleProjectLoadSaveAndLoad()
    })

    expect(consoleError).toHaveBeenCalledWith('Failed to save current project:', expect.any(Error))
    expect(result.current.projectLoadSaveError).toBe('Failed to save project')
    expect(deps.showNotification).not.toHaveBeenCalled()
    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(true)
  })

  it('raises a notice for a save that fails after the question was cancelled, with no dialog left to say so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)
    let fail!: (error: Error) => void
    vi.mocked(saveProject).mockReturnValue(new Promise((_, reject) => { fail = reject }))

    let saving!: Promise<void>
    act(() => { saving = result.current.handleProjectLoadSaveAndLoad() })
    act(() => result.current.handleProjectLoadCancel())
    await act(async () => {
      fail(new Error('disk full'))
      await saving
    })

    expect(result.current.showProjectLoadDialog).toBe(false)
    expect(deps.showNotification).toHaveBeenCalledWith('Failed to save project', 'error')
  })

  it('discards the current work when asked to', async () => {
    const { result } = mountActions({ clipCount: 2 })
    await openDialog(result)

    await act(async () => {
      await result.current.handleProjectLoadDiscardAndLoad()
    })

    expect(saveProject).not.toHaveBeenCalled()
    expect(loadProject).toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(false)
  })

  it('discarding with no file pending loads nothing', async () => {
    const { result } = mountActions({ clipCount: 2 })

    await act(async () => {
      await result.current.handleProjectLoadDiscardAndLoad()
    })

    expect(loadProject).not.toHaveBeenCalled()
  })
})

describe('starting a new project', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not ask when there is nothing to lose', async () => {
    const confirmSpy = vi.spyOn(confirmModule, 'confirmAction').mockResolvedValue(true)
    const { result } = mountActions({ clipCount: 0 })

    await act(() => result.current.handleNewProject())

    expect(confirmSpy).not.toHaveBeenCalled()
    expect(deps.resetProject).toHaveBeenCalled()
    expect(deps.clearHistory).toHaveBeenCalled()
    expect(deps.clearSession).toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('New project created', 'info')
  })

  it('asks, and starts over when the answer is yes', async () => {
    const confirmSpy = vi.spyOn(confirmModule, 'confirmAction').mockResolvedValue(true)
    const { result } = mountActions({ clipCount: 2 })

    await act(() => result.current.handleNewProject())

    expect(confirmSpy).toHaveBeenCalledWith('Start a new project? Unsaved changes will be lost.', 'Start new project')
    expect(deps.resetProject).toHaveBeenCalled()
  })

  // ESCSUITE-274: every tab has its own slot, so New Project empties this
  // tab's and nobody else's — `clearSession` is the autosave's, which knows
  // the tab id and that a host-driven editor writes nothing.
  it('clears this tab\'s saved session, once', async () => {
    const { result } = mountActions({ clipCount: 0 })

    await act(() => result.current.handleNewProject())

    expect(deps.clearSession).toHaveBeenCalledTimes(1)
  })

  it('leaves everything alone when the answer is no', async () => {
    vi.spyOn(confirmModule, 'confirmAction').mockResolvedValue(false)
    const { result } = mountActions({ clipCount: 2 })

    await act(() => result.current.handleNewProject())

    expect(deps.resetProject).not.toHaveBeenCalled()
    expect(deps.clearHistory).not.toHaveBeenCalled()
    expect(deps.clearSession).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
  })
})

describe('the editor block (ESCSUITE-245)', () => {
  const marker = (id: string, time: number) => ({ id, time, label: id, color: '#ffcc00' })
  const projectWithClip = () => ({
    ...useEditorStore.getState().project,
    timeline: {
      ...useEditorStore.getState().project.timeline,
      clips: [{
        id: 'c1', sourceVideoId: 'v1', name: 'c1', startTime: 0, endTime: 10, duration: 10,
        trackId: useEditorStore.getState().project.timeline.tracks[0].id, timelinePosition: 0,
        blendMode: 'normal', transform: { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
        effects: { blur: 0 }, transition: { type: 'none', duration: 0.5 },
      }],
      duration: 10,
    },
  })
  const open = async (editor: unknown) => {
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    vi.mocked(loadProject).mockResolvedValue({
      project: projectWithClip() as never,
      sourceVideos: [{ ...sampleVideo }],
      editor,
    } as never)
    const view = mountActions({ clipCount: 0 })
    await act(async () => {
      await view.result.current.handleLoadProject()
    })
    return view
  }

  it('saves the store\'s current range and markers with the project', async () => {
    store().setInPoint(1)
    store().setOutPoint(4)
    store().addMarker(2, 'two')
    const { result } = mountActions()

    await act(async () => {
      await result.current.handleSaveProject()
    })

    expect(saveProject).toHaveBeenCalledWith(deps.project, deps.sourceVideos, undefined, {
      inPoint: 1,
      outPoint: 4,
      markers: useEditorStore.getState().markers,
    })
  })

  it('applies a loaded range and markers after the project lands, then clears the history', async () => {
    const order: string[] = []
    deps.setProject = vi.fn(() => { order.push('setProject') })
    deps.clearHistory = vi.fn(() => { order.push(`clearHistory:${useEditorStore.getState().inPoint}`) })

    const undoableBefore = useEditorStore.getState().canUndo()
    await open({ inPoint: 1, outPoint: 40, markers: [marker('b', 6), marker('a', 2)] })

    expect(useEditorStore.getState().inPoint).toBe(1)
    expect(useEditorStore.getState().outPoint).toBe(10)
    expect(useEditorStore.getState().markers).toEqual([marker('a', 2), marker('b', 6)])
    expect(order).toEqual(['setProject', 'clearHistory:1'])
    expect(useEditorStore.getState().canUndo()).toBe(undoableBefore)
  })

  it('leaves the reset defaults alone for a file with no block', async () => {
    await open(undefined)

    expect(useEditorStore.getState().inPoint).toBeNull()
    expect(useEditorStore.getState().markers).toEqual([])
    expect(deps.showNotification).toHaveBeenCalledWith('Project loaded successfully', 'success')
  })

  it('refuses a malformed block before resetting the editor, naming the field', async () => {
    await open({ inPoint: 5, outPoint: 1, markers: [] })

    expect(deps.resetProject).not.toHaveBeenCalled()
    expect(deps.setProject).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('editor.inPoint'),
      'error'
    )
  })
})


// ESCSUITE-470: where the browser has the save picker, Save writes over the
// file the project came from (or the first save picked) instead of
// downloading another copy.
describe('saving to a file (ESCSUITE-470)', () => {
  const editor = { inPoint: null, outPoint: null, markers: [] }
  // ESCSUITE-497: a file the picker just made has nothing to lose.
  const newFile = { leaveOutMissing: true }
  let uninstall: () => void
  let picked: ReturnType<typeof fakeFileHandle>
  const picker = () => (window as unknown as { showSaveFilePicker: ReturnType<typeof vi.fn> }).showSaveFilePicker

  beforeEach(() => {
    vi.mocked(saveProjectToFile).mockResolvedValue([])
    vi.mocked(findMissingSources).mockResolvedValue([])
    vi.mocked(loadProject).mockResolvedValue({ project: { ...deps.project, name: 'Opened' }, sourceVideos: [] })
    picked = fakeFileHandle('Untitled Project.veditor')
    uninstall = installSavePicker(async () => picked.handle)
  })
  afterEach(() => uninstall())

  const save = async (result: { current: ReturnType<typeof useProjectActions> }, as = false) => {
    await act(async () => {
      await (as ? result.current.handleSaveProjectAs() : result.current.handleSaveProject())
    })
  }

  /** Open `file` through the open picker, as `handle`, on an empty timeline. */
  const openThroughPicker = async (result: { current: ReturnType<typeof useProjectActions> }) => {
    const opened = fakeFileHandle('opened.veditor')
    const file = projectFile()
    rememberFileHandle(file, opened.handle)
    vi.mocked(showOpenProjectDialog).mockResolvedValue(file)
    await act(async () => {
      await result.current.handleLoadProject()
    })
    return opened
  }

  it('refuses an invalid range before opening the picker (ESCSUITE-683)', async () => {
    useEditorStore.setState({ inPoint: 2, outPoint: 2 })
    const { result } = mountActions()
    await save(result, true)
    expect(picker()).not.toHaveBeenCalled()
    expect(saveProjectToFile).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith(expect.stringContaining('editor.inPoint'), 'error')
  })

  it('asks where the first save goes, then writes there again without asking', async () => {
    const { result } = mountActions()

    await save(result)
    expect(picker()).toHaveBeenCalledWith({
      suggestedName: 'Untitled Project.veditor',
      types: [expect.objectContaining({ accept: { 'application/octet-stream': ['.veditor'] } })],
    })
    expect(saveProjectToFile).toHaveBeenCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor, newFile)
    expect(saveProject).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith('Project saved successfully', 'success')

    await save(result)
    expect(picker()).toHaveBeenCalledTimes(1)
    expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor)
  })

  it('saves after Open over the file that was opened, once write access is given', async () => {
    const { result } = mountActions()
    const opened = await openThroughPicker(result)

    await save(result)

    expect(opened.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
    expect(picker()).not.toHaveBeenCalled()
    expect(saveProjectToFile).toHaveBeenCalledWith(opened.handle, deps.project, deps.sourceVideos, undefined, editor)
  })

  it('does not save over the opened file when write access is refused, and says what to do', async () => {
    const { result } = mountActions()
    const opened = await openThroughPicker(result)
    opened.requestPermission.mockResolvedValue('denied')

    await save(result)

    expect(saveProjectToFile).not.toHaveBeenCalled()
    expect(deps.showNotification).toHaveBeenCalledWith(
      'Not saved: permission to write to "opened.veditor" was not given. Use Save Project As... to choose a file.',
      'error'
    )
  })

  it.each(['cancel', 'replace'])('names omitted media after a pending Save & Load is revoked by %s', async (action) => {
    const { result } = mountActions({ clipCount: 1 })
    let finish!: () => void
    vi.mocked(saveProjectToFile).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve(['"tone.wav"'])
    }))
    act(() => result.current.handleProjectFile(projectFile()))
    let saving!: Promise<void>
    await act(async () => { saving = result.current.handleProjectLoadSaveAndLoad() })
    if (action === 'cancel') act(() => result.current.handleProjectLoadCancel())
    else act(() => result.current.handleProjectFile(projectFile()))
    await act(async () => { finish(); await saving })
    expect(deps.showNotification).toHaveBeenCalledExactlyOnceWith(
      'Project saved without the media for "tone.wav", which is no longer stored in this browser. ' +
      'The clips that use it stay in the project, without media.', 'info'
    )
    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(action === 'replace')
  })

  it('keeps all saves locked after Cancel until the original write finishes', async () => {
    const { result } = mountActions({ clipCount: 1 })
    let finish!: () => void
    vi.mocked(saveProjectToFile).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve([])
    }))
    act(() => result.current.handleProjectFile(projectFile()))
    let saving!: Promise<void>
    await act(async () => { saving = result.current.handleProjectLoadSaveAndLoad() })
    expect(finish).toBeDefined()
    picked = fakeFileHandle('other.veditor')
    await act(async () => {
      result.current.handleProjectLoadCancel()
      await result.current.handleSaveProjectAs()
      await result.current.handleSaveProject()
    })
    expect(result.current.isSaving).toBe(true)
    act(() => result.current.handleProjectFile(projectFile()))
    await act(result.current.handleProjectLoadSaveAndLoad)
    expect(picker()).toHaveBeenCalledTimes(1)
    expect(saveProjectToFile).toHaveBeenCalledTimes(1)
    await act(async () => { finish(); await saving })
    expect(result.current.isSaving).toBe(false)
    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(true)
    act(() => result.current.handleProjectLoadCancel())
    await save(result, true)
    await save(result)
    expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor)
  })

  it('blocks a same-tick Save & Load when an ordinary save already started', async () => {
    const { result } = mountActions({ clipCount: 1 })
    act(() => result.current.handleProjectFile(projectFile()))
    await act(async () => {
      await Promise.all([result.current.handleSaveProject(), result.current.handleProjectLoadSaveAndLoad()])
    })
    expect(picker()).toHaveBeenCalledTimes(1)
    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(true)
  })

  it('never offers Save As after New while an earlier write would silently block it', async () => {
    const { result } = mountActions()
    let finish!: () => void
    vi.mocked(saveProjectToFile).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve([])
    }))
    let saving!: Promise<void>
    await act(async () => { saving = result.current.handleSaveProject() })
    expect(finish).toBeDefined()
    await act(result.current.handleNewProject)
    // A document with an independent writer can save immediately. A shared
    // writer must stay visibly busy until the previous write settles.
    const enabled = !result.current.isSaving
    picked = fakeFileHandle('other.veditor')
    await act(result.current.handleSaveProjectAs)
    expect(picker()).toHaveBeenCalledTimes(enabled ? 2 : 1)
    await act(async () => { finish(); await saving })
    expect(result.current.isSaving).toBe(false)
    await save(result, true)
    expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor, newFile)
  })

  it('Save As always asks, and later saves go to the new file', async () => {
    const { result } = mountActions()
    await openThroughPicker(result)

    await save(result, true)
    expect(picker()).toHaveBeenCalledTimes(1)
    expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor, newFile)

    await save(result)
    expect(picker()).toHaveBeenCalledTimes(1)
    expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor)
  })

  // ESCSUITE-497: the picker's default answer to Save As must not be the
  // project's own file, which replacing would empty.
  it('Save As from a project with a file suggests a copy\'s name; with none, the project\'s name', async () => {
    const { result } = mountActions()

    await save(result, true)
    expect(picker()).toHaveBeenLastCalledWith(expect.objectContaining({ suggestedName: 'Untitled Project.veditor' }))

    await save(result, true)
    expect(picker()).toHaveBeenLastCalledWith(expect.objectContaining({ suggestedName: 'Untitled Project copy.veditor' }))

    await openThroughPicker(result)
    await save(result, true)
    expect(picker()).toHaveBeenLastCalledWith(expect.objectContaining({ suggestedName: 'Untitled Project copy.veditor' }))
  })

  it('forgets the file on New Project, and on opening a file that came another way', async () => {
    const { result } = mountActions()
    await save(result)
    await act(async () => {
      await result.current.handleNewProject()
    })
    await save(result)
    expect(picker()).toHaveBeenCalledTimes(2)

    // A dropped file has no handle: the save after it asks again.
    act(() => result.current.handleProjectFile(projectFile()))
    await vi.waitFor(() => expect(deps.showNotification).toHaveBeenCalledWith('Project loaded successfully', 'success'))
    await save(result)
    expect(picker()).toHaveBeenCalledTimes(3)
  })

  it('forgets the file when told to (a host replaced the project), so the next save asks', async () => {
    const { result } = mountActions()
    await save(result)
    act(() => result.current.forgetProjectFile())
    await save(result)
    expect(picker()).toHaveBeenCalledTimes(2)
  })

  describe('save ownership (ESCSUITE-684)', () => {
    // Hold the write itself, after the picker has handed the file over.
    async function holdWrite(start: () => Promise<void>, missing: string[] = []) {
      let finish!: () => void
      let fail!: () => void
      vi.mocked(saveProjectToFile).mockImplementationOnce(() => new Promise((resolve, reject) => {
        finish = () => resolve(missing)
        fail = () => reject(new Error('disk full'))
      }))
      let saving!: Promise<void>
      await act(async () => { saving = start() })
      expect(finish).toBeDefined()
      return async (failure = false) => {
        await act(async () => {
          if (failure) fail()
          else finish()
          await saving
        })
      }
    }

    it('preserves the picked Open destination when the previous Save As finishes', async () => {
      const { result, rerender } = mountActions()
      await save(result)
      picked = fakeFileHandle('copy.veditor')
      const finish = await holdWrite(result.current.handleSaveProjectAs)
      const opened = await openThroughPicker(result)
      deps.project = { ...deps.project, name: 'Opened' }
      rerender()
      await finish()
      await save(result)
      expect(saveProjectToFile).toHaveBeenLastCalledWith(opened.handle, deps.project, deps.sourceVideos, undefined, editor)
      expect(picker()).toHaveBeenCalledTimes(2)
    })

    it.each([
      ['New', 'success'], ['New', 'failure'], ['host', 'success'], ['host', 'failure'], ['host', 'missing'],
    ])('keeps the %s save independent of A’s late %s', async (via, outcome) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { result, rerender } = mountActions({ project: { ...deps.project, name: 'A' } })
      vi.spyOn(analytics, 'projectSaved').mockImplementation(() => {})
      const finishA = await holdWrite(result.current.handleSaveProject, outcome === 'missing' ? ['"lost.mov"'] : [])
      if (via === 'New') await act(() => result.current.handleNewProject())
      else act(() => result.current.forgetProjectFile())
      deps.project = { ...deps.project, name: 'B' }
      deps.clipCount = 1
      rerender()
      expect(result.current.isSaving).toBe(false)
      picked = fakeFileHandle('B.veditor')
      const finishB = await holdWrite(result.current.handleSaveProject)
      expect(picker()).toHaveBeenLastCalledWith(expect.objectContaining({ suggestedName: 'B.veditor' }))
      vi.mocked(deps.showNotification).mockClear()
      await finishA(outcome === 'failure')
      if (outcome === 'failure') {
        expect(deps.showNotification).toHaveBeenCalledWith(expect.stringMatching(/"A".*Failed to save project/), 'error')
        expect(log).toHaveBeenCalledWith(expect.stringContaining('"A"'), expect.any(Error))
      } else if (outcome === 'missing') {
        expect(deps.showNotification).toHaveBeenCalledWith(expect.stringMatching(/"A".*lost.mov/), 'info')
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/"A".*lost.mov/))
      } else expect(deps.showNotification).not.toHaveBeenCalled()
      expect(requestStoragePersistence).not.toHaveBeenCalled()
      expect(analytics.projectSaved).not.toHaveBeenCalled()
      expect(result.current.isSaving).toBe(true)
      await save(result, true)
      expect(picker()).toHaveBeenCalledTimes(2)
      await finishB()
      expect(result.current.isSaving).toBe(false)
      await save(result)
      expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor)
      act(() => result.current.handleProjectFile(projectFile()))
      expect(result.current.showProjectLoadDialog).toBe(true)
    })

    it.each(['same handle', 'same entry', 'Save As', 'identity check failed'])('commits B last after reopening A (%s)', async (via) => {
      const { result, rerender } = mountActions({ project: { ...deps.project, name: 'A' } })
      const file = await openThroughPicker(result)
      const alias = via === 'same handle' ? file.handle : {
        ...file.handle,
        isSameEntry: async (other: FileSystemHandle) => {
          if (via === 'identity check failed') throw new Error('unavailable')
          return other === file.handle
        },
      }
      // Both handles write to the very same bytes. Hold A as early as the
      // media check, before permission or a writable stream has been acquired.
      let release!: () => void
      vi.mocked(findMissingSources).mockImplementationOnce(() => new Promise((resolve) => {
        release = () => resolve([])
      }))
      const write = async (handle: FileSystemFileHandle, project: typeof deps.project) => {
        const stream = await handle.createWritable()
        await stream.write(new Blob([project.name]))
        await stream.close()
        return []
      }
      vi.mocked(saveProjectToFile).mockImplementationOnce(write).mockImplementationOnce(write)
      let a!: Promise<void>
      await act(async () => { a = result.current.handleSaveProject() })
      const reopened = projectFile()
      rememberFileHandle(reopened, alias)
      await act(async () => { result.current.handleProjectFile(reopened) })
      deps.project = { ...deps.project, name: 'B' }
      rerender()
      picked = { ...file, handle: alias }
      let b!: Promise<void>
      await act(async () => {
        b = via === 'Save As' ? result.current.handleSaveProjectAs() : result.current.handleSaveProject()
      })
      const busy = result.current.isSaving
      await act(async () => { release(); await Promise.all([a, b]) })
      expect(file.bytes()).toEqual([...new TextEncoder().encode('B')])
      expect(busy).toBe(true)
      expect(result.current.isSaving).toBe(false)
      expect(deps.showNotification).toHaveBeenLastCalledWith('Project saved successfully', 'success')
    })

    it.each(['success', 'failure', 'cancel', 'picker error'])('reserves a picker before its destination is known (%s)', async (outcome) => {
      const { result, rerender } = mountActions({ project: { ...deps.project, name: 'A' } })
      let answer!: () => void
      picker().mockImplementationOnce(() => new Promise((resolve, reject) => {
        answer = () => {
          if (outcome === 'cancel') reject(domError('AbortError'))
          else if (outcome === 'picker error') reject(new Error('picker failed'))
          else resolve(picked.handle)
        }
      }))
      if (outcome === 'failure') vi.mocked(saveProjectToFile).mockRejectedValueOnce(new Error('disk full'))
      let a!: Promise<void>
      await act(async () => { a = result.current.handleSaveProject() })
      await act(() => result.current.handleNewProject())
      deps.project = { ...deps.project, name: 'B' }
      rerender()
      let b!: Promise<void>
      await act(async () => { b = result.current.handleSaveProject() })
      expect(picker()).toHaveBeenCalledTimes(2)
      expect(saveProjectToFile).not.toHaveBeenCalled()
      await act(async () => { answer(); await Promise.all([a, b]) })
      expect(vi.mocked(saveProjectToFile).mock.calls.map(([, project]) => project.name))
        .toEqual(outcome === 'cancel' || outcome === 'picker error' ? ['B'] : ['A', 'B'])
      expect(result.current.isSaving).toBe(false)
      expect(deps.showNotification).toHaveBeenLastCalledWith('Project saved successfully', 'success')
    })

    it.each(['Save', 'Save & Load'])('shares one save lock when %s starts first', async (first) => {
      const { result } = mountActions({ clipCount: 1 })
      const startSave = () => result.current.handleSaveProject()
      const startSaveAndLoad = () => result.current.handleProjectLoadSaveAndLoad()
      if (first === 'Save & Load') act(() => result.current.handleProjectFile(projectFile()))
      const finish = await holdWrite(first === 'Save' ? startSave : startSaveAndLoad)
      if (first === 'Save') act(() => result.current.handleProjectFile(projectFile()))
      await act(first === 'Save' ? startSaveAndLoad : startSave)
      expect(picker()).toHaveBeenCalledTimes(1)
      expect(saveProjectToFile).toHaveBeenCalledTimes(1)
      expect(loadProject).not.toHaveBeenCalled()
      expect(result.current.isSaving).toBe(true)
      await finish()
      expect(result.current.isSaving).toBe(false)
      if (first === 'Save') await act(startSaveAndLoad)
      expect(loadProject).toHaveBeenCalledTimes(1)
    })

    it('keeps the current save and its destination when Open fails validation', async () => {
      const { result } = mountActions()
      const finish = await holdWrite(result.current.handleSaveProject)
      vi.mocked(loadProject).mockResolvedValueOnce({ project: {} as never, sourceVideos: [] })
      await openThroughPicker(result)
      expect(deps.resetProject).not.toHaveBeenCalled()
      expect(result.current.isSaving).toBe(true)
      await finish()
      await save(result)
      expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor)
    })

    it('asks for a new file if Open fails after resetting the old project', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { result } = mountActions()
      await save(result)
      vi.mocked(deps.setProject).mockImplementationOnce(() => { throw new Error('partial load') })
      await openThroughPicker(result)
      expect(deps.resetProject).toHaveBeenCalledOnce()
      picked = fakeFileHandle('fresh.veditor')
      await save(result)
      expect(picker()).toHaveBeenCalledTimes(2)
      expect(saveProjectToFile).toHaveBeenLastCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor, newFile)
    })

    it.each(['success', 'failure', 'missing'])('keeps the new dialog after a late Save & Load %s', async (outcome) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { result, rerender } = mountActions({ clipCount: 1, project: { ...deps.project, name: 'A' } })
      act(() => result.current.handleProjectFile(projectFile()))
      const finish = await holdWrite(result.current.handleProjectLoadSaveAndLoad, outcome === 'missing' ? ['"lost.mov"'] : [])
      act(() => result.current.forgetProjectFile())
      deps.project = { ...deps.project, name: 'B' }
      rerender()
      act(() => result.current.handleProjectFile(new File(['{}'], 'next.veditor')))
      await finish(outcome === 'failure')
      expect(loadProject).not.toHaveBeenCalled()
      expect(result.current.showProjectLoadDialog).toBe(true)
      if (outcome === 'failure') {
        expect(deps.showNotification).toHaveBeenCalledWith(expect.stringMatching(/"A".*Failed to save project/), 'error')
        expect(log).toHaveBeenCalledWith(expect.stringContaining('"A"'), expect.any(Error))
      } else if (outcome === 'missing') {
        expect(deps.showNotification).toHaveBeenCalledWith(expect.stringMatching(/"A".*lost.mov/), 'info')
      } else expect(deps.showNotification).not.toHaveBeenCalled()
      act(() => result.current.handleProjectLoadCancel())
      await save(result)
      expect(picker()).toHaveBeenCalledTimes(2)
    })
  })

  it('runs one save at a time: a second press while the first is picking opens no second picker', async () => {
    let choose!: (handle: FileSystemFileHandle) => void
    uninstall()
    uninstall = installSavePicker(() => new Promise((resolve) => (choose = resolve)))
    const { result } = mountActions()

    let first!: Promise<void>
    act(() => {
      first = result.current.handleSaveProject()
    })
    expect(result.current.isSaving).toBe(true)
    await act(async () => {
      await result.current.handleSaveProject()
    })
    expect(picker()).toHaveBeenCalledTimes(1)
    // The refused press did not end the first save early.
    expect(result.current.isSaving).toBe(true)

    await act(async () => {
      choose(picked.handle)
      await first
    })
    expect(saveProjectToFile).toHaveBeenCalledTimes(1)
    expect(result.current.isSaving).toBe(false)
  })

  it('saves nothing, and says nothing, when the picker is cancelled', async () => {
    uninstall()
    uninstall = installSavePicker(() => Promise.reject(domError('AbortError')))
    const { result } = mountActions()

    await save(result)

    expect(saveProjectToFile).not.toHaveBeenCalled()
    expect(saveProject).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
    expect(result.current.isSaving).toBe(false)
  })

  it('downloads, as before, where the page may not open the picker', async () => {
    uninstall()
    uninstall = installSavePicker(() => Promise.reject(domError('SecurityError')))
    const { result } = mountActions()

    await save(result)

    expect(saveProject).toHaveBeenCalledWith(deps.project, deps.sourceVideos, undefined, editor)
    expect(saveProjectToFile).not.toHaveBeenCalled()
  })

  it('shows a write the disk refused in its own words', async () => {
    const { FileWriteError } = await import('../core/saveFile')
    vi.mocked(saveProjectToFile).mockRejectedValue(new FileWriteError('Could not write "x": the disk is full.'))
    const { result } = mountActions()

    await save(result)

    expect(deps.showNotification).toHaveBeenCalledWith('Could not write "x": the disk is full.', 'error')
  })

  it('Save & Load writes the open project to its file, and a cancelled picker loads nothing', async () => {
    const { result } = mountActions({ clipCount: 2 })
    vi.mocked(showOpenProjectDialog).mockResolvedValue(projectFile())
    await act(async () => {
      await result.current.handleLoadProject()
    })
    uninstall()
    uninstall = installSavePicker(() => Promise.reject(domError('AbortError')))

    await act(async () => {
      await result.current.handleProjectLoadSaveAndLoad()
    })

    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.showProjectLoadDialog).toBe(true)

    uninstall()
    uninstall = installSavePicker(async () => picked.handle)
    await act(async () => {
      await result.current.handleProjectLoadSaveAndLoad()
    })
    expect(saveProjectToFile).toHaveBeenCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor, newFile)
    expect(loadProject).toHaveBeenCalled()
  })

  // ESCSUITE-497: a used source with no stored bytes.
  describe('a source whose media is no longer stored (ESCSUITE-497)', () => {
    const refusal =
      'Not saved: the media for "take-1.webm" is no longer stored in this browser, so the project file would lose it. ' +
      'The file was left as it was. Remove the clips that use it, then save. ' +
      'Or use Save Project As... to save a copy under a different name: replacing this file would lose that media.'
    const leftOutNotice =
      'Project saved without the media for "take-1.webm", which is no longer stored in this browser. ' +
      'The clips that use it stay in the project, without media.'

    it('an in-place Save checks first, and asks for nothing and writes nothing when it would refuse', async () => {
      const { result } = mountActions()
      const opened = await openThroughPicker(result)
      vi.mocked(findMissingSources).mockResolvedValue(['"take-1.webm"'])

      await save(result)

      expect(findMissingSources).toHaveBeenCalledWith(deps.project, deps.sourceVideos)
      // No permission prompt, no picker, no write.
      expect(opened.requestPermission).not.toHaveBeenCalled()
      expect(picker()).not.toHaveBeenCalled()
      expect(saveProjectToFile).not.toHaveBeenCalled()
      expect(opened.streams).toHaveLength(0)
      expect(deps.showNotification).toHaveBeenCalledWith(refusal, 'error')
      expect(deps.showNotification).not.toHaveBeenCalledWith('Project saved successfully', 'success')
      expect(result.current.isSaving).toBe(false)
    })

    it('an in-place Save with every source stored checks before it asks for write access', async () => {
      const { result } = mountActions()
      const opened = await openThroughPicker(result)

      await save(result)

      expect(vi.mocked(findMissingSources).mock.invocationCallOrder[0]).toBeLessThan(
        opened.requestPermission.mock.invocationCallOrder[0]
      )
      expect(saveProjectToFile).toHaveBeenCalledWith(opened.handle, deps.project, deps.sourceVideos, undefined, editor)
    })

    it('the first Save still saves, to a new file without that media, and says which', async () => {
      vi.mocked(saveProjectToFile).mockResolvedValue(['"take-1.webm"'])
      const { result } = mountActions()

      await save(result)

      expect(picker()).toHaveBeenCalledTimes(1)
      expect(saveProjectToFile).toHaveBeenCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor, newFile)
      expect(deps.showNotification).toHaveBeenCalledWith(leftOutNotice, 'info')
      expect(deps.showNotification).not.toHaveBeenCalledWith('Project saved successfully', 'success')

      // The next Save writes in place, so it refuses rather than write again.
      vi.mocked(findMissingSources).mockResolvedValue(['"take-1.webm"'])
      await save(result)
      expect(saveProjectToFile).toHaveBeenCalledTimes(1)
      expect(deps.showNotification).toHaveBeenLastCalledWith(refusal, 'error')
    })

    it('Save As over an opened file saves a new file without that media', async () => {
      const { result } = mountActions()
      const opened = await openThroughPicker(result)
      vi.mocked(findMissingSources).mockResolvedValue(['"take-1.webm"'])
      vi.mocked(saveProjectToFile).mockResolvedValue(['"take-1.webm"'])

      await save(result, true)

      expect(saveProjectToFile).toHaveBeenCalledTimes(1)
      expect(saveProjectToFile).toHaveBeenCalledWith(picked.handle, deps.project, deps.sourceVideos, undefined, editor, newFile)
      expect(opened.streams).toHaveLength(0)
      expect(deps.showNotification).toHaveBeenCalledWith(leftOutNotice, 'info')
    })

    it('names several sources in one notice', async () => {
      vi.mocked(saveProjectToFile).mockResolvedValue(['"a.webm"', '"b.mp4"'])
      const { result } = mountActions()

      await save(result)

      expect(deps.showNotification).toHaveBeenCalledWith(
        'Project saved without the media for "a.webm", "b.mp4", which are no longer stored in this browser. ' +
          'The clips that use them stay in the project, without media.',
        'info'
      )
    })

    it('opens the picker before anything is awaited, so the click can still open it', () => {
      const { result } = mountActions()

      act(() => {
        void result.current.handleSaveProject()
      })

      expect(picker()).toHaveBeenCalledTimes(1)
    })
  })
})

// ESCSUITE-696: a copy saved without some media, by either route, says so, and
// Save & Load asks again before it replaces the project that copy came from.
describe('an incomplete saved copy (ESCSUITE-696)', () => {
  const notice =
    'Project saved without the media for "take-1.webm", which is no longer stored in this browser. ' +
    'The clips that use it stay in the project, without media.'
  let uninstall: (() => void) | undefined
  beforeEach(() => {
    vi.mocked(findMissingSources).mockResolvedValue([])
  })
  afterEach(() => {
    uninstall?.()
    uninstall = undefined
  })

  /** Make every save leave take-1.webm out, by `route`; returns the writer it goes through. */
  const leaveOut = (route: string) => {
    if (route !== 'download') {
      const { handle } = fakeFileHandle('picked.veditor')
      uninstall = installSavePicker(() =>
        route === 'picker' ? Promise.resolve(handle) : Promise.reject(domError('SecurityError')))
    }
    const writer = route === 'picker' ? saveProjectToFile : saveProject
    vi.mocked(writer).mockResolvedValue(['"take-1.webm"'])
    return writer
  }

  const routes = ['download', 'refused picker', 'picker']

  it.each(routes)('an ordinary save names what it left out (%s)', async (route) => {
    leaveOut(route)
    const { result } = mountActions()
    await act(result.current.handleSaveProject)
    expect(deps.showNotification).toHaveBeenCalledExactlyOnceWith(notice, 'info')
  })

  /** Save & Load `file` over two clips, with a save that leaves the take out. */
  const askThenSave = async (route: string, file = projectFile()) => {
    const writer = leaveOut(route)
    const { result } = mountActions({ clipCount: 2 })
    act(() => result.current.handleProjectFile(file))
    expect(result.current.projectLoadIncompleteSave).toBeNull()
    await act(result.current.handleProjectLoadSaveAndLoad)
    return { result, writer }
  }

  it.each(routes)('Save & Load keeps the project and asks again, in the dialog alone (%s)', async (route) => {
    const { result } = await askThenSave(route)

    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(result.current.projectLoadIncompleteSave).toBe(notice)
    expect(result.current.projectLoadSaveError).toBeNull()
    expect(result.current.isSaving).toBe(false)
    expect(loadProject).not.toHaveBeenCalled()
    expect(deps.resetProject).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  it.each(routes)('loading anyway opens the pending file without a second save (%s)', async (route) => {
    const file = projectFile()
    const { result, writer } = await askThenSave(route, file)
    vi.mocked(loadProject).mockResolvedValue({ project: { ...deps.project, name: 'Next' }, sourceVideos: [] })

    await act(result.current.handleProjectLoadDiscardAndLoad)

    expect(loadProject).toHaveBeenCalledExactlyOnceWith(file)
    expect(writer).toHaveBeenCalledTimes(1)
    expect(result.current.showProjectLoadDialog).toBe(false)
    expect(deps.showNotification).toHaveBeenCalledExactlyOnceWith('Project loaded successfully', 'success')
  })

  it.each(routes)('Cancel keeps the project and loads nothing (%s)', async (route) => {
    const { result } = await askThenSave(route)

    act(() => result.current.handleProjectLoadCancel())

    expect(result.current.showProjectLoadDialog).toBe(false)
    expect(result.current.projectLoadIncompleteSave).toBeNull()
    await act(result.current.handleProjectLoadDiscardAndLoad)
    expect(loadProject).not.toHaveBeenCalled()
    expect(deps.resetProject).not.toHaveBeenCalled()
    expect(deps.showNotification).not.toHaveBeenCalled()
  })

  it('another question, even for the same file, does not inherit the notice', async () => {
    const file = projectFile()
    const { result } = await askThenSave('download', file)

    act(() => result.current.handleProjectFile(file))

    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(result.current.projectLoadIncompleteSave).toBeNull()
  })

  it('a question cancelled during a download reports the omission as an ordinary save does', async () => {
    let finish!: () => void
    vi.mocked(saveProject).mockReturnValue(new Promise((resolve) => { finish = () => resolve(['"take-1.webm"']) }))
    const { result } = mountActions({ clipCount: 2 })
    act(() => result.current.handleProjectFile(projectFile()))
    let saving!: Promise<void>
    act(() => { saving = result.current.handleProjectLoadSaveAndLoad() })
    act(() => result.current.handleProjectLoadCancel())
    await act(async () => { finish(); await saving })

    expect(deps.showNotification).toHaveBeenCalledExactlyOnceWith(notice, 'info')
    expect(result.current.showProjectLoadDialog).toBe(false)
    expect(result.current.projectLoadIncompleteSave).toBeNull()
    expect(loadProject).not.toHaveBeenCalled()
  })

  it('a newer question opened during an incomplete save stays an ordinary one, and a toast names the omission', async () => {
    let finish!: () => void
    vi.mocked(saveProject).mockReturnValue(new Promise((resolve) => { finish = () => resolve(['"take-1.webm"']) }))
    const { result } = mountActions({ clipCount: 2 })
    const file = projectFile()
    act(() => result.current.handleProjectFile(file))
    let saving!: Promise<void>
    act(() => { saving = result.current.handleProjectLoadSaveAndLoad() })
    act(() => result.current.handleProjectFile(file))
    await act(async () => { finish(); await saving })

    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(result.current.projectLoadIncompleteSave).toBeNull()
    expect(deps.showNotification).toHaveBeenCalledExactlyOnceWith(notice, 'info')
    expect(loadProject).not.toHaveBeenCalled()
  })

  it('an in-place Save & Load still refuses, writes nothing and loads nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    leaveOut('picker')
    vi.mocked(findMissingSources).mockResolvedValue(['"take-1.webm"'])
    const { result } = mountActions({ clipCount: 2 })
    // The first save makes the picked file the project's.
    await act(result.current.handleSaveProject)
    vi.mocked(saveProjectToFile).mockClear()
    vi.mocked(deps.showNotification).mockClear()

    act(() => result.current.handleProjectFile(projectFile()))
    await act(result.current.handleProjectLoadSaveAndLoad)

    expect(saveProjectToFile).not.toHaveBeenCalled()
    expect(loadProject).not.toHaveBeenCalled()
    expect(result.current.projectLoadSaveError).toContain('The file was left as it was.')
    expect(result.current.projectLoadIncompleteSave).toBeNull()
    expect(result.current.showProjectLoadDialog).toBe(true)
    expect(deps.showNotification).not.toHaveBeenCalled()
  })
})
