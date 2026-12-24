// ESCSUITE-669: the row of a take just saved is scrolled to, without focus,
// and stops being "the take just saved" after a few seconds on screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { SAVED_TAKE_MARK_MS, useSavedTakeReveal } from './useSavedTakeReveal'
import { useRecorderStore } from '../store/recorderStore'

let hidden = false
let reducedMotion = false
let row: HTMLDivElement
let scrollIntoView: ReturnType<typeof vi.fn>

const savedTakeId = () => useRecorderStore.getState().savedTakeId
const save = (id: string | null) => act(() => useRecorderStore.setState({ savedTakeId: id }))
const setHidden = (value: boolean) =>
  act(() => {
    hidden = value
    document.dispatchEvent(new Event('visibilitychange'))
  })

/** The hook with its ref on a row, as the list attaches it. */
function renderReveal() {
  return renderHook(() => {
    const reveal = useSavedTakeReveal()
    reveal.savedRowRef.current = row
    return reveal
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  reducedMotion = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches: reducedMotion && query.includes('reduce') }) as MediaQueryList
  )
  row = document.createElement('div')
  scrollIntoView = vi.fn()
  row.scrollIntoView = scrollIntoView as unknown as typeof row.scrollIntoView
  useRecorderStore.setState({ savedTakeId: null })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useSavedTakeReveal', () => {
  it('scrolls to nothing until a take is saved', () => {
    renderReveal()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('scrolls smoothly to each take as it is saved, once', () => {
    const { rerender } = renderReveal()
    save('a')
    rerender()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' })
    save('b')
    expect(scrollIntoView).toHaveBeenCalledTimes(2)
  })

  it('jumps with reduced motion', () => {
    reducedMotion = true
    renderReveal()
    save('a')
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'instant' })
  })

  it('unmarks the take after a few seconds', () => {
    renderReveal()
    save('a')
    act(() => vi.advanceTimersByTime(SAVED_TAKE_MARK_MS - 1))
    expect(savedTakeId()).toBe('a')
    act(() => vi.advanceTimersByTime(1))
    expect(savedTakeId()).toBeNull()
  })

  it('gives a second take its own full time', () => {
    renderReveal()
    save('a')
    act(() => vi.advanceTimersByTime(SAVED_TAKE_MARK_MS - 1))
    save('b')
    act(() => vi.advanceTimersByTime(SAVED_TAKE_MARK_MS - 1))
    expect(savedTakeId()).toBe('b')
  })

  it('jumps on a hidden page, and keeps the mark until the page has been seen', () => {
    hidden = true
    renderReveal()
    save('a')
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'instant' })
    act(() => vi.advanceTimersByTime(SAVED_TAKE_MARK_MS * 10))
    expect(savedTakeId()).toBe('a')

    setHidden(false)
    act(() => vi.advanceTimersByTime(SAVED_TAKE_MARK_MS - 1))
    setHidden(true)
    act(() => vi.advanceTimersByTime(SAVED_TAKE_MARK_MS))
    expect(savedTakeId()).toBe('a')

    setHidden(false)
    act(() => vi.advanceTimersByTime(SAVED_TAKE_MARK_MS))
    expect(savedTakeId()).toBeNull()
  })

  it('leaves no timer behind when it unmounts', () => {
    const { unmount } = renderReveal()
    save('a')
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
