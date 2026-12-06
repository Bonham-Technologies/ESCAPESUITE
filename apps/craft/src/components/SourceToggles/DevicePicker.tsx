import type { CaptureDevice } from '../../core/captureDevices';
import styles from '../../App.module.css';

interface DevicePickerProps {
  /** The select's accessible name, e.g. "Microphone device". */
  label: string;
  /** The first entry, which asks for no particular device. */
  defaultLabel: string;
  /** Stands for a remembered device the browser does not name yet (no permission). */
  rememberedLabel: string;
  /** The devices the browser names; empty before permission. */
  devices: CaptureDevice[];
  /** The remembered device, or null for the default. */
  chosenId: string | null;
  disabled: boolean;
  onChoose: (deviceId: string | null) => void;
}

/**
 * Which microphone or camera a take records (ESCSUITE-511), drawn under that
 * source's row in the Sources panel. Props only.
 *
 * Shows what a take started now would ask for:
 * - the remembered device, when the browser names it;
 * - "Last chosen …", when a device is remembered but the browser is not
 *   naming devices yet — before permission names and ids are hidden, and the
 *   take will still ask for the remembered one;
 * - the default otherwise, including for a remembered device the browser
 *   names no longer: the take will open the default (`useMediaStreams`), and
 *   the notice channel says so (`useCaptureDevices`).
 *
 * Choosing the default forgets the device. A device that is unplugged keeps
 * its place in storage, so it is chosen again when it comes back.
 */
export function DevicePicker({
  label,
  defaultLabel,
  rememberedLabel,
  devices,
  chosenId,
  disabled,
  onChoose,
}: DevicePickerProps) {
  // A remembered device the browser cannot name yet, offered as its own entry.
  const unnamedId = devices.length === 0 ? chosenId : null;
  const listed = devices.some((d) => d.id === chosenId);
  const value = unnamedId ?? (listed ? chosenId : null) ?? '';

  return (
    <div className={styles.devicePicker}>
      <select
        className={styles.deviceSelect}
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChoose(event.target.value || null)}
      >
        <option value="">{defaultLabel}</option>
        {unnamedId !== null && <option value={unnamedId}>{rememberedLabel}</option>}
        {devices.map((device) => (
          <option key={device.id} value={device.id}>
            {device.label}
          </option>
        ))}
      </select>
    </div>
  );
}
