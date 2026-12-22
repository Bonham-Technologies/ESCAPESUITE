<!-- Moved verbatim from apps/craft/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Capability Detection (`src/core/permissions.ts`)
Enhanced capability detection with detailed unavailability reasons:
- **CapabilityUnavailableReason**: `'api_not_supported'`, `'permission_denied'`, `'permission_dismissed'`, `'no_device'`, `'not_secure_context'`, `'browser_not_supported'`, `'policy_blocked'`
- **DetailedCapabilities**: Returns both boolean availability and reason/message for each capability
- **UI Integration**: Unavailable options are greyed out with explanatory tooltips
- Checks Permissions API where available for pre-emptive status detection

## Share-picker audio hint (ESCSUITE-658)

`requestScreenCapture(true)` adds `audioSelection: 'preferred'` to the `getDisplayMedia()` options, so
the browser may steer the user towards sharing audio. With System Audio off the member is left out: the
[spec's](https://w3c.github.io/mediacapture-screen-share/) `AudioSelectionPreferenceEnum` has that one
value and no default.

- **Chrome 152 and later, desktop only.** Other browsers ignore a member they don't know, so their
  picker is unchanged. A value outside the enum would make Chrome reject the request with a
  `TypeError`, which is why the type allows only `'preferred'`.
- **The name is `audioSelection`.** Chrome's 152 release notes call it `audioPreference`, the name in
  the first draft of the spec change. Checked on 2026-12-22 in Chromium 159 with an options object whose
  getters record what is read: it reads `audioSelection`, never `audioPreference`, and rejects a bad
  value of the first only.
- **What the picker shows was not seen.** That check ran headless, where no picker is drawn. The spec
  says the browser MAY ignore the hint, so the "no system audio" hint in the level meters stays.
