// What "Silence In–Out range" (ESCSUITE-612) tells the user once it has run.
import { formatTimecode } from '../../utils/timeUtils';
import type { NotificationType } from '../../app/useNotification';
import type { SilenceRangeSummary } from '../../store/silenceRange';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The toast for a `silenceRange` answer. */
export function silenceRangeMessage(summary: SilenceRangeSummary): { message: string; type: NotificationType } {
  if (summary.kind === 'nothing') {
    return { message: 'Nothing between the in and out points has sound or captions to silence.', type: 'info' };
  }
  if (summary.kind === 'locked') {
    return { message: `Nothing was silenced: unlock ${summary.trackNames.join(', ')} first.`, type: 'error' };
  }
  const { range, silenced, removedCaptions, flaggedCaptionIds } = summary;
  const parts = [`Silenced ${formatTimecode(range.start)}–${formatTimecode(range.end)}.`];
  if (removedCaptions > 0) {
    parts.push(`Removed ${removedCaptions} ${plural(removedCaptions, 'caption', 'captions')}.`);
  }
  const flagged = flaggedCaptionIds.length;
  if (flagged > 0) {
    parts.push(
      flagged === 1
        ? "1 caption crosses the range's edge and still holds its words: it is selected, so edit or delete it."
        : `${flagged} captions cross the range's edge and still hold their words: they are selected, so edit or delete them.`
    );
  }
  // A range with only captions in it silenced no sound: say so rather than imply it.
  if (silenced === 0) parts[0] = `Nothing between ${formatTimecode(range.start)} and ${formatTimecode(range.end)} has sound.`;
  return { message: parts.join(' '), type: flagged > 0 ? 'info' : 'success' };
}
