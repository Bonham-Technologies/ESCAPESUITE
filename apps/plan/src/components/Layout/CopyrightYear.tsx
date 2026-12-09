import { useSyncExternalStore } from 'react'

const noSubscription = () => () => {}
const thisYear = () => new Date().getFullYear()
const buildYear = () => __BUILD_YEAR__

/**
 * The footer's copyright year (ESCSUITE-555). The build pre-renders the
 * footer, where `new Date()` would freeze the year at the build's. React renders
 * the server snapshot both on the server and in the client's hydration render,
 * so both say the build year (`__BUILD_YEAR__`, set by `vite.config.ts`) and
 * match; it then re-renders with this year at once if that differs, so a page
 * built last December says this year as soon as it runs.
 */
export function CopyrightYear() {
  return useSyncExternalStore(noSubscription, thisYear, buildYear)
}
