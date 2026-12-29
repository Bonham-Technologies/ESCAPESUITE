// ESCSUITE-732: the toast that says a marker went, and that it is back.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useEditorStore } from '../store/projectStore'
import { useMarkerNotices } from './useMarkerNotices'

const store = () => useEditorStore.getState()

let show: ReturnType<typeof vi.fn<(message: string, type?: string) => void>>
const said = () => show.mock.calls.map(([message]) => message)

beforeEach(() => {
  store().resetProject()
  store().clearHistory()
  show = vi.fn()
})

function watch() {
  return renderHook(() => useMarkerNotices(show))
}

describe('useMarkerNotices', () => {
  it('says a marker was deleted, is back, and was deleted again', () => {
    const marker = store().addMarker(5, 'Intro')
    watch()

    act(() => store().removeMarker(marker.id))
    act(() => store().undo())
    act(() => store().redo())

    expect(said()).toEqual([
      'Marker “Intro” deleted. Ctrl+Z brings it back.',
      'Marker “Intro” is back.',
      'Marker “Intro” deleted. Ctrl+Z brings it back.',
    ])
  })

  it('names a marker with no label by its time', () => {
    const marker = store().addMarker(65)
    watch()
    act(() => store().removeMarker(marker.id))
    expect(said()).toEqual(['Marker at 1:05 deleted. Ctrl+Z brings it back.'])
  })

  it('says nothing for a marker added, renamed or cleared', () => {
    watch()
    act(() => {
      const marker = store().addMarker(1, 'One')
      store().updateMarker(marker.id, { label: 'Two' })
      store().clearMarkers()
    })
    expect(said()).toEqual([])
  })

  it('says nothing when undoing a later step lands on the deletion', () => {
    const marker = store().addMarker(5, 'Intro')
    store().removeMarker(marker.id)
    act(() => store().addTrack())
    store().addMarker(6, 'Later')
    watch()

    act(() => store().undo())
    act(() => store().addMarker(7, 'Later still'))
    expect(said()).toEqual([])
  })

  it('stops with the app', () => {
    const marker = store().addMarker(5, 'Intro')
    const { unmount } = watch()
    unmount()
    act(() => store().removeMarker(marker.id))
    expect(said()).toEqual([])
  })
})
