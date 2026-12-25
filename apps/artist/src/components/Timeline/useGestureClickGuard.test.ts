// The mark a gesture leaves so its release's click is not acted on. The three
// gesture hooks' own tests cover when they set it.
import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useGestureClickGuard } from './useGestureClickGuard'

const at = (clientX: number, clientY = 0) => ({ clientX, clientY })
const click = () => document.dispatchEvent(new MouseEvent('click', { bubbles: true }))

/** A mouseup whose target is that clip, or empty timeline for null. */
const releaseOn = (clipId: string | null) => {
  const target = document.createElement('div')
  if (clipId) target.setAttribute('data-clip-id', clipId)
  const event = new MouseEvent('mouseup')
  target.dispatchEvent(event)
  return event
}

const mountGuard = () => {
  const justFinished = { current: false }
  const view = renderHook(() => useGestureClickGuard(justFinished))
  return { justFinished, ...view }
}

describe('useGestureClickGuard', () => {
  it('holds one click listener however often it is armed', () => {
    const { justFinished, result, unmount } = mountGuard()
    result.current.arm()
    result.current.arm()

    unmount()
    click()

    expect(justFinished.current).toBe(true)
  })

  it('is stable across renders', () => {
    const { result, rerender } = mountGuard()
    const first = result.current

    rerender()

    expect(result.current).toBe(first)
  })

  it('arms on release only after travel, measured from the latest press', () => {
    const { justFinished, result } = mountGuard()

    result.current.press(at(10))
    result.current.move(at(100))
    result.current.press(at(100))
    result.current.move(at(102, 2))
    result.current.release(releaseOn('clip1'), 'clip1')

    expect(justFinished.current).toBe(false)

    result.current.press(at(10))
    result.current.move(at(13, 4))
    result.current.release(releaseOn('clip1'), 'clip1')

    expect(justFinished.current).toBe(true)
  })

  it('ignores a move with no press', () => {
    const { justFinished, result } = mountGuard()

    result.current.move(at(100))
    result.current.release(releaseOn('clip1'), 'clip1')

    expect(justFinished.current).toBe(false)
  })

  it.each([
    ['empty timeline', null],
    ['another clip', 'clip2'],
  ])('arms on a release over %s, however short the travel', (_where, target) => {
    const { justFinished, result } = mountGuard()

    result.current.press(at(10))
    result.current.move(at(12))
    result.current.release(releaseOn(target), 'clip1')

    expect(justFinished.current).toBe(true)
  })
})
