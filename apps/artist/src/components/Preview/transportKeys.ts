// The keys `PlaybackControls`' window listener binds, as the shortcut sheet
// labels them. Pinned against the sheet by `KeyboardShortcuts.test.tsx`
// (ESCSUITE-247); add a key here when the transport binds one. Kept out of the
// component file so that file exports components only.
// ← and → step one frame.
export const TRANSPORT_KEYS: readonly string[] = ['Space', '←', '→', 'Home', 'End'];

// The ones it also binds with Shift: ← and → then step one second (ESCSUITE-670).
export const TRANSPORT_SHIFT_KEYS: readonly string[] = ['←', '→'];
