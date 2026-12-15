// The "Record voice-over" row under the preview's transport (ESCSUITE-515).
// Props-free: everything it shows comes from `useVoiceOver`.
import { VOICE_OVER_TRANSPORT_NOTE } from '../../core/voiceOver';
import { useVoiceOver } from './useVoiceOver';
import styles from './VoiceOverControl.module.css';

function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function VoiceOverControl() {
  const voiceOver = useVoiceOver();
  const { phase, devices, deviceId } = voiceOver;
  const idle = phase === 'idle';
  const live = phase === 'countdown' || phase === 'recording';

  // As ESCAPECRAFT's picker (ESCSUITE-511): a remembered microphone the
  // browser does not name yet (no permission) is offered as its own entry.
  const unnamedId = devices.length === 0 ? deviceId : null;
  const listed = devices.some((device) => device.id === deviceId);
  const value = unnamedId ?? (listed ? deviceId : null) ?? '';

  const status =
    phase === 'countdown'
      ? `Recording starts in ${voiceOver.countdown}`
      : phase === 'recording'
        ? `Recording voice-over ${formatElapsed(voiceOver.elapsed)}`
        : phase === 'saving'
          ? 'Saving voice-over…'
          : '';

  return (
    <div className={styles.voiceOver} role="group" aria-label="Voice-over">
      {idle || phase === 'opening' ? (
        <button
          type="button"
          className={styles.recordButton}
          onClick={() => void voiceOver.start()}
          disabled={!idle || voiceOver.blocked}
          aria-describedby={voiceOver.reason ? 'voice-over-reason' : undefined}
        >
          <span className={styles.dot} aria-hidden="true" />
          Record voice-over
        </button>
      ) : (
        <button
          type="button"
          className={`${styles.recordButton} ${styles.stopButton}`}
          onClick={voiceOver.stop}
          disabled={phase === 'saving'}
          aria-describedby={phase === 'recording' ? 'voice-over-transport-note' : undefined}
        >
          {phase === 'countdown' ? 'Cancel voice-over' : 'Stop voice-over'}
        </button>
      )}

      <select
        className={styles.deviceSelect}
        aria-label="Voice-over microphone"
        value={value}
        disabled={!idle || voiceOver.blocked}
        onChange={(event) => voiceOver.chooseDevice(event.target.value || null)}
      >
        <option value="">Default microphone</option>
        {unnamedId !== null && <option value={unnamedId}>Last chosen microphone</option>}
        {devices.map((device) => (
          <option key={device.id} value={device.id}>
            {device.label}
          </option>
        ))}
      </select>

      <label className={styles.muteOption}>
        <input
          type="checkbox"
          checked={voiceOver.muteTimeline}
          disabled={!idle}
          onChange={(event) => voiceOver.setMuteTimeline(event.target.checked)}
          aria-describedby="voice-over-headphones"
        />
        Mute timeline while recording
      </label>
      <span id="voice-over-headphones" className={styles.note}>
        {voiceOver.muteTimeline
          ? 'To hear the timeline while you record, wear headphones and untick this.'
          : 'Wear headphones, or the microphone will record the timeline too.'}
      </span>

      {/* ESCSUITE-600: a pause or a seek ends the recording, so say so while
          it runs, here and as the Stop button's description. */}
      {phase === 'recording' && (
        <span id="voice-over-transport-note" className={styles.note}>
          {VOICE_OVER_TRANSPORT_NOTE}
        </span>
      )}

      {live && (
        <meter className={styles.meter} aria-label="Microphone level" min={0} max={1} value={voiceOver.level} />
      )}
      {/* Only while there is something to say: the app's notice is the page's
          one standing status region, and App suites find it by that role. */}
      {status && (
        <span className={styles.status} role="status">
          {status}
        </span>
      )}
      {voiceOver.reason && (
        <p id="voice-over-reason" className={styles.reason} role="alert">
          {voiceOver.reason}
        </p>
      )}
    </div>
  );
}
