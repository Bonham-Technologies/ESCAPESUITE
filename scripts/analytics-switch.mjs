/**
 * The analytics switch (ESCSUITE-608), read by every app's vite config.
 *
 * `VITE_ANALYTICS=off` builds the hosted layout with no analytics runtime at
 * all: `pnpm build:intranet` sets it for a team's own internal web server. The
 * apps compare the value through `ANALYTICS_ENABLED`
 * (`packages/shared/src/config`), which each vite config folds to a literal
 * with `define`, so the bundler drops `@vercel/analytics` where it is off.
 *
 * Unset or empty means on, because Vercel's build never sets it. Any other
 * value stops the build: a typo such as `VITE_ANALYTICS=false` must not ship
 * analytics to a host that asked for none.
 *
 * Plain ESM with no dependencies, so `node --test` can test it and the vite
 * configs can import it.
 */

/** `'on'` or `'off'` for the `VITE_ANALYTICS` value `value`; throws on anything else. */
export function analyticsSwitch(value = process.env.VITE_ANALYTICS) {
  if (value === undefined || value === '') return 'on'
  if (value === 'on' || value === 'off') return value
  throw new Error(`VITE_ANALYTICS must be "on" or "off" (or unset, which means on), not ${JSON.stringify(value)}`)
}
