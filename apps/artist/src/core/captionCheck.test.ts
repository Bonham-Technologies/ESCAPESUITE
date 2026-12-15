// "Check captions" (ESCSUITE-569): each rule at its boundary.
import { describe, it, expect } from 'vitest'
import {
  MAX_CHARS_PER_LINE,
  MAX_CHARS_PER_SECOND,
  MAX_LINES,
  MIN_DURATION,
  captionCuesOf,
  checkCaptions,
  hardToReadCount,
  hardToReadText,
  type CheckedCue,
} from './captionCheck'
import type { Clip, Track } from '../store/types'

let next = 0
const cue = (start: number, end: number, text: string, trackId = 't1'): CheckedCue => ({
  id: `c${++next}`,
  trackId,
  start,
  end,
  text,
})
const rules = (cues: CheckedCue[]) => checkCaptions(cues).map((f) => f.rule)

describe('checkCaptions (ESCSUITE-569)', () => {
  it('names its thresholds', () => {
    expect([MAX_CHARS_PER_SECOND, MAX_CHARS_PER_LINE, MAX_LINES]).toEqual([20, 42, 2])
    expect(MIN_DURATION).toBeCloseTo(0.8333, 4)
  })

  it('passes exactly 20 characters per second and flags just over', () => {
    expect(rules([cue(0, 2, 'a'.repeat(40))])).toEqual([])
    expect(rules([cue(0.1, 2.1, 'a'.repeat(40))])).toEqual([]) // 2.0000000000000004 s
    expect(rules([cue(0, 2, 'a'.repeat(41))])).toEqual(['reading-rate'])
    expect(checkCaptions([cue(0, 1, 'a'.repeat(30))])[0].message).toBe(
      'Reads at 30 characters per second; at most 20 is comfortable.'
    )
  })

  it('never shows a flagged rate at or under the limit', () => {
    expect(checkCaptions([cue(0, 2.01, 'a'.repeat(41))])[0].message).toBe(
      'Reads at 20.4 characters per second; at most 20 is comfortable.'
    )
    // 20.02 characters a second would round to a "20" that reads as fine.
    expect(checkCaptions([cue(0, 20.03, 'a'.repeat(401))])[0].message).toBe(
      'Reads at 20.1 characters per second; at most 20 is comfortable.'
    )
  })

  it('counts spaces but not line breaks, and code points not UTF-16 units', () => {
    expect(rules([cue(0, 1, 'aaaaaaaaa\naaaaaaaaa b')])).toEqual([]) // 20 characters
    expect(rules([cue(0, 1, 'aaaaaaaaa aaaaaaaaa b')])).toEqual(['reading-rate']) // 21
    expect(rules([cue(0, 1, '😀'.repeat(20))])).toEqual([])
  })

  it('passes a 42-character line and flags 43', () => {
    expect(rules([cue(0, 5, 'a'.repeat(42))])).toEqual([])
    const found = checkCaptions([cue(0, 5, `short\n${'a'.repeat(43)}`)])
    expect(found.map((f) => f.rule)).toEqual(['line-too-long'])
    expect(found[0].message).toBe('A line has 43 characters; at most 42 is comfortable.')
  })

  it('passes two lines and flags three', () => {
    expect(rules([cue(0, 5, 'one\ntwo')])).toEqual([])
    expect(rules([cue(0, 5, 'one\ntwo\nthree')])).toEqual(['too-many-lines'])
  })

  it('passes a cue up for exactly 5/6 s and flags a shorter one', () => {
    expect(rules([cue(0, 5 / 6, 'Hi')])).toEqual([])
    expect(rules([cue(10, 10 + 20 / 24, 'Hi')])).toEqual([])
    expect(rules([cue(0, 0.833, 'Hi')])).toEqual(['too-short'])
    expect(checkCaptions([cue(0, 0.5, 'Hi')])[0].message).toBe(
      'Shows for 0.50 s; at least 5/6 of a second is needed to read it.'
    )
    // An SRT's 830 ms: rounded down, so it never reads as long enough.
    expect(checkCaptions([cue(1, 1.83, 'Hi')])[0].message).toBe(
      'Shows for 0.83 s; at least 5/6 of a second is needed to read it.'
    )
  })

  it('passes touching cues and flags overlapping ones on the same track only', () => {
    const touching = [cue(0, 2, 'one'), cue(2, 4, 'two')]
    expect(rules(touching)).toEqual([])
    const a = cue(0, 2, 'one')
    const b = cue(1.999, 4, 'two')
    const found = checkCaptions([b, a])
    expect(found).toEqual([
      { cueId: b.id, start: 1.999, rule: 'overlap', message: 'Overlaps the caption at 0:00.00 on the same track.' },
    ])
    expect(rules([cue(0, 2, 'one', 't1'), cue(1, 3, 'uno', 't2')])).toEqual([])
  })

  it('never writes a minute as 0:60.00 in the overlap message (ESCSUITE-603)', () => {
    const found = checkCaptions([cue(59.996, 66, 'one'), cue(62, 70, 'two')])
    expect(found[0].message).toBe('Overlaps the caption at 1:00.00 on the same track.')
  })

  it('names the overlapped caption by its time as the panel writes it', () => {
    const found = checkCaptions([cue(60, 66, 'one'), cue(65.5, 70, 'two')])
    expect(found.map((f) => f.message)).toEqual(['Overlaps the caption at 1:00.00 on the same track.'])
  })

  it('flags a cue inside a long one, after a short one between', () => {
    const long = cue(0, 10, 'long')
    const inner = cue(2, 3, 'inner')
    const later = cue(5, 6, 'later')
    expect(checkCaptions([long, inner, later]).map((f) => f.cueId)).toEqual([inner.id, later.id])
  })

  it('lists findings in time order and counts each caption once', () => {
    const late = cue(10, 10.5, 'x'.repeat(43))
    const early = cue(0, 5, 'one\ntwo\nthree')
    const found = checkCaptions([late, early])
    expect(found.map((f) => [f.cueId, f.rule])).toEqual([
      [early.id, 'too-many-lines'],
      [late.id, 'reading-rate'],
      [late.id, 'line-too-long'],
      [late.id, 'too-short'],
    ])
    expect(hardToReadCount(found)).toBe(2)
    expect(hardToReadCount([])).toBe(0)
    expect(hardToReadText(1)).toBe('1 caption may be hard to read')
    expect(hardToReadText(2)).toBe('2 captions may be hard to read')
  })

  it('does not divide by a zero length', () => {
    expect(rules([cue(1, 1, 'Hi')])).toEqual(['too-short'])
  })
})

describe('captionCuesOf (ESCSUITE-569)', () => {
  it('reads the text clips of every caption track and nothing else', () => {
    const tracks = [
      { id: 'cap', kind: 'captions' },
      { id: 'es', kind: 'captions' },
      { id: 'v', name: 'Video' },
    ] as Track[]
    const text = (id: string, trackId: string, text?: unknown): Clip =>
      ({
        id,
        trackId,
        timelinePosition: 1,
        duration: 2,
        overlayType: 'text',
        textData: text === undefined ? undefined : { text },
      }) as unknown as Clip
    const clips = [
      text('a', 'cap', 'Hello'),
      text('b', 'es', 'Hola'),
      text('c', 'v', 'Title'),
      text('d', 'cap'),
      { ...text('e', 'cap', 'x'), overlayType: undefined } as Clip,
    ]
    expect(captionCuesOf(clips, tracks)).toEqual([
      { id: 'a', trackId: 'cap', start: 1, end: 3, text: 'Hello' },
      { id: 'b', trackId: 'es', start: 1, end: 3, text: 'Hola' },
    ])
  })
})
