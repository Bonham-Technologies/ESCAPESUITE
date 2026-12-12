// The microphones and cameras the Sources panel's pickers offer (ESCSUITE-511).
//
// Read from `enumerateDevices()` on mount, on every `devicechange` (a device
// plugged in or unplugged) and after every recorder state change: before the
// site has permission the browser hides names and ids, and it is a take's
// first request that grants it, so the list is read again once a take is
// under way. It is read again, too, each time a "Test microphone" is granted
// (`grants`, ESCSUITE-554), the other way permission arrives before a take.
// None of this touches a running take — the take holds the streams
// it opened at Start, and the pickers are frozen until it is over.
//
// It also says, through the one notice channel, when a remembered device is
// not in the list: the next take will record the default instead
// (`useMediaStreams`). Said once per disappearance, only while idle, and only
// on a free channel — a take says it again itself if it opens the default.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  emptyDeviceLists,
  listCaptureDevices,
  missingDevices,
  type CaptureDeviceKind,
  type CaptureDeviceLists,
} from '../core/captureDevices';
import { useRecorderStore } from '../store/recorderStore';
import { chosenDeviceMissing } from '../utils/notices';

function sameDevices(a: CaptureDeviceLists, b: CaptureDeviceLists): boolean {
  const same = (x: { id: string; label: string }[], y: { id: string; label: string }[]) =>
    x.length === y.length && x.every((d, i) => d.id === y[i].id && d.label === y[i].label);
  return same(a.microphones, b.microphones) && same(a.cameras, b.cameras);
}

/**
 * @param grants How many microphone tests have been granted
 *   (`useMicrophoneTest`); each new one reads the list again.
 */
export function useCaptureDevices(grants = 0): CaptureDeviceLists {
  const [lists, setLists] = useState<CaptureDeviceLists>(emptyDeviceLists);
  const state = useRecorderStore((s) => s.state);
  // Which missing devices have been said already, so a device that stays
  // gone is not announced on every read.
  const announcedRef = useRef<CaptureDeviceKind[]>([]);
  // Reads can overlap (a devicechange during a state change); only the
  // latest one's answer counts.
  const readRef = useRef(0);

  const refresh = useCallback(async () => {
    const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
    if (typeof mediaDevices?.enumerateDevices !== 'function') return;
    const read = ++readRef.current;
    let next: CaptureDeviceLists;
    try {
      next = listCaptureDevices(await mediaDevices.enumerateDevices());
    } catch {
      return;
    }
    if (read !== readRef.current) return;
    setLists((previous) => (sameDevices(previous, next) ? previous : next));

    const store = useRecorderStore.getState();
    const missing = missingDevices(store.devicePreferences, next);
    announcedRef.current = announcedRef.current.filter((kind) => missing.includes(kind));
    const unsaid = missing.some((kind) => !announcedRef.current.includes(kind));
    if (unsaid && store.state === 'idle' && store.notice === null) {
      store.setNotice(chosenDeviceMissing(missing));
      announcedRef.current = missing;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, state, grants]);

  useEffect(() => {
    const mediaDevices = navigator.mediaDevices as MediaDevices | undefined;
    if (typeof mediaDevices?.addEventListener !== 'function') return;
    const onChange = () => void refresh();
    mediaDevices.addEventListener('devicechange', onChange);
    return () => mediaDevices.removeEventListener('devicechange', onChange);
  }, [refresh]);

  return lists;
}
