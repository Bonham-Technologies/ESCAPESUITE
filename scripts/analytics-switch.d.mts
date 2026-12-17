/** Types for analytics-switch.mjs (ESCSUITE-608); see that file for the full explanation. */

/** `'on'` or `'off'` for the `VITE_ANALYTICS` value `value` (default: the environment's); throws on anything else. */
export function analyticsSwitch(value?: string): 'on' | 'off'
