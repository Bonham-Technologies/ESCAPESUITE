<!-- Moved verbatim from apps/artist/CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# Responsive Inspector (`src/app/InspectorSidebar.tsx`, `src/app/MobileInspectorToggle.tsx`, `src/App.module.css`)
The inspector panel (ClipEditor) adapts to different screen sizes. `App.tsx` owns the
`inspectorCollapsed` flag and hands it to both components; the markup lives in
`src/app/InspectorSidebar.tsx` (the sidebar and its collapse button) and
`src/app/MobileInspectorToggle.tsx` (the floating toggle), and the breakpoints in
`src/App.module.css`:
- **Collapsible**: Toggle button to collapse/expand inspector on any screen size
- **Media queries**: Responsive breakpoints at 1200px, 1024px, 900px, and 640px
- **Slide-out panel**: On screens < 900px, inspector becomes a fixed slide-out panel
- **Mobile toggle**: Floating action button for mobile inspector access
- **Auto-collapse**: Left sidebar (the media library) starts collapsed on small screens and opens as an overlay (below)

## Initial state (ESCSUITE-345)

`src/app/useInspectorCollapsed.ts` owns the flag `App.tsx` hands both components:
- **Starts collapsed below the breakpoint.** When `window.matchMedia(INSPECTOR_OVERLAY_QUERY)`
  (`(max-width: 900px)`, the same query as the stylesheet's slide-out block, so exactly 900px
  counts as narrow) matches on load, the inspector starts collapsed: slid out past the right
  edge, with the floating toggle reading "Show inspector". Wider viewports, and browsers with
  no `matchMedia`, start expanded as before.
- **Selection never opens it.** Selecting a clip below the breakpoint leaves it shut; only the
  floating toggle (or the sidebar's own collapse button) opens it.
- **Follows the breakpoint until the user toggles.** While the user has not toggled it, a resize
  across the breakpoint re-derives the flag from the media query's `change` event (collapsed when
  narrow, expanded when wide). The first toggle, from either button, records an explicit choice,
  and from then on resizes leave it alone until a reload. Nothing is persisted.

Tests: `src/app/useInspectorCollapsed.test.ts` (a `matchMedia` double), and the e2e specs
`apps/e2e/tests/responsive/artist.spec.ts` and `apps/e2e/tests/regressions/ESCSUITE-345.spec.ts`.
The responsive projects' tablet viewports (768px, iPad gen 7 at 810px) are below the breakpoint,
so tablets start collapsed too; specs that need the inspector there open it with
`openMobileInspector` (`apps/e2e/utils/artist.ts`), which `seedTextClip` also calls.

## The media library below the breakpoint (ESCSUITE-630)

The left sidebar (`src/app/MediaLibrarySidebar.tsx`) follows the same rule through
`useMediaLibraryCollapsed` (in `src/app/useInspectorCollapsed.ts`), a flag of its own beside the
inspector's: at `(max-width: 900px)` it starts collapsed to its 40px strip, with the toggle reading
"Expand media library sidebar" and `aria-expanded="false"`; wider viewports start expanded as before.
It follows the breakpoint until the user toggles it, and their choice holds until a reload.

Below the breakpoint the stylesheet keeps the 40px strip in the row and draws the open library as a
fixed panel from the left edge (`top: 48px`, 260px wide, at most the viewport less 40px), over the
preview and timeline and at the inspector's layer, so the uploader, the listing and "Try a sample
project" are usable there. The element after the sidebar keeps a 40px left margin while the panel is
out, so the preview does not shift. Before ESCSUITE-630 the stylesheet hid the uploader and listing
at these widths whatever the flag said, so the toggle reported an open library nobody could see.

The panel's z-index makes it a stacking context, so anything modal inside it would be stacked with
it, under the inspector's slide-out and the floating toggle: `ResolutionPicker` therefore portals its
"Change Resolution" confirm to `document.body`, as `KeyframePanel` does.

Tests: `src/app/useInspectorCollapsed.test.ts` and the "Media library at narrow widths" describe in
`apps/e2e/tests/responsive/artist.spec.ts` (800x800 and 375x667: open it, load the sample project,
close it; and the resolution confirm clickable with both panels open at 375x667).
