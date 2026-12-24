import { describe, expect, it } from 'vitest'
import { stepFrame, stepSecond } from './frameStep'

const RATES: [string, number][] = [
  ['23.976', 24000 / 1001],
  ['29.97', 30000 / 1001],
  ['30', 30],
  ['60', 60],
]

describe('stepFrame', () => {
  it('steps a frame of the video export by default', () => {
    expect(stepFrame(0, 1)).toBe(1 / 30)
    expect(stepFrame(1, 1)).toBe(31 / 30)
    expect(stepFrame(1, -1)).toBe(29 / 30)
  })

  it.each(RATES)('lands exactly on frame n after n steps, and back on 0, at %s fps', (_, rate) => {
    const steps = 20_000
    let time = 0
    for (let n = 1; n <= steps; n++) {
      time = stepFrame(time, 1, rate)
      if (time !== n / rate) expect(time, `step ${n}`).toBe(n / rate)
    }
    for (let n = steps - 1; n >= 0; n--) {
      time = stepFrame(time, -1, rate)
      if (time !== n / rate) expect(time, `step back to ${n}`).toBe(n / rate)
    }
    expect(time).toBe(0)
  })

  it.each(RATES)('goes to the next or previous frame from between two, at %s fps', (_, rate) => {
    expect(stepFrame(10.4 / rate, 1, rate)).toBe(11 / rate)
    expect(stepFrame(10.4 / rate, -1, rate)).toBe(10 / rate)
    expect(stepFrame(10.9 / rate, 1, rate)).toBe(11 / rate)
    expect(stepFrame(10.9 / rate, -1, rate)).toBe(10 / rate)
  })

  it('takes a time rounded to the millisecond, or an ulp off, as on its frame', () => {
    expect(stepFrame(1.033, 1)).toBe(32 / 30)
    expect(stepFrame(1.067, -1)).toBe(31 / 30)
    // Twelve additions of 1/30 fall an ulp short of 0.4.
    let summed = 0
    for (let i = 0; i < 12; i++) summed += 1 / 30
    expect(summed).not.toBe(12 / 30)
    expect(stepFrame(summed, 1)).toBe(13 / 30)
    expect(stepFrame(summed, -1)).toBe(11 / 30)
  })
})

describe('stepSecond', () => {
  it('moves a second, exactly on a frame when it lands on one', () => {
    expect(stepSecond(0, 1)).toBe(1)
    expect(stepSecond(31 / 30, 1)).toBe(61 / 30)
    expect(stepSecond(61 / 30, -1)).toBe(31 / 30)
  })

  it('keeps a time between two frames between them', () => {
    expect(stepSecond(0.51, 1)).toBe(1.51)
  })
})
