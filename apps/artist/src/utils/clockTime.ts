/**
 * A timeline time as `m:ss.cc` (ESCSUITE-603), as the "Remove silences" list
 * and the "Check captions" panel write it.
 *
 * Rounds to the millisecond first (so 5.1 reads 0:05.10 whatever the float
 * error), then to the centisecond, and only then splits into minutes and
 * seconds, so the seconds part is always under 60: 59.995 s reads 1:00.00,
 * never 0:60.00.
 */
export function clockTime(t: number): string {
  const centis = Math.round(Math.round(t * 1000) / 10);
  const minutes = Math.floor(centis / 6000);
  const rest = centis - minutes * 6000;
  const seconds = Math.floor(rest / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(rest % 100).padStart(2, '0')}`;
}
