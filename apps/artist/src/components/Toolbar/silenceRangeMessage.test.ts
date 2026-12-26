import { describe, it, expect } from 'vitest'
import { silenceRangeMessage } from './silenceRangeMessage'

const range = { start: 1, end: 2.5 }

describe('silenceRangeMessage (ESCSUITE-612)', () => {
  it('names the range silenced and the captions removed', () => {
    expect(silenceRangeMessage({ kind: 'silenced', range, silenced: 2, removedCaptions: 1, flaggedCaptionIds: [] })).toEqual({
      message: 'Silenced 00:01.000–00:02.500. Removed 1 caption.',
      type: 'success',
    })
    expect(silenceRangeMessage({ kind: 'silenced', range, silenced: 1, removedCaptions: 3, flaggedCaptionIds: [] }).message).toBe(
      'Silenced 00:01.000–00:02.500. Removed 3 captions.'
    )
  })

  it('points at the captions across an edge, one or more', () => {
    expect(silenceRangeMessage({ kind: 'silenced', range, silenced: 1, removedCaptions: 0, flaggedCaptionIds: ['a'] })).toEqual({
      message: "Silenced 00:01.000–00:02.500. 1 caption crosses the section's edge and still holds its words: it is selected, so edit or delete it.",
      type: 'info',
    })
    expect(silenceRangeMessage({ kind: 'silenced', range, silenced: 1, removedCaptions: 0, flaggedCaptionIds: ['a', 'b'] }).message).toContain(
      "2 captions cross the section's edge and still hold their words: they are selected, so edit or delete them."
    )
  })

  it('does not claim to have silenced a range with no sound in it', () => {
    expect(silenceRangeMessage({ kind: 'silenced', range, silenced: 0, removedCaptions: 2, flaggedCaptionIds: [] }).message).toBe(
      'Nothing between 00:01.000 and 00:02.500 has sound. Removed 2 captions.'
    )
  })

  it('says when there was nothing to do, and which locked tracks held it back', () => {
    expect(silenceRangeMessage({ kind: 'nothing' })).toEqual({
      message: 'Nothing between the in and out points has sound or captions to silence.',
      type: 'info',
    })
    expect(silenceRangeMessage({ kind: 'locked', trackNames: ['Track 1', 'Captions'] })).toEqual({
      message: 'Nothing was silenced: unlock Track 1, Captions first.',
      type: 'error',
    })
  })
})
