## [approved-frontend-modernization] Vite/React UI modernization execution
- Codebase/domain discoveries: The Chrome extension relies on its existing imperative device/view controllers; Vite emits shared chunks, so the MV3 service worker and MFKey worker must load as modules. Manifest page references and packaging now use `dist/`.
- Wrong assumptions and corrections: The manifest intentionally has no `action.default_popup`; popup windows are opened by the existing extension flow. Package validation must check only paths that are actually declared or referenced.
- Debugging dead-ends and what worked: A first archive check assumed `default_popup` existed and failed; checking the manifest showed this was a validator assumption, and the corrected local-reference scan passed. A final axe run on production output verified all ten views/popups.
- Techniques/patterns worth reusing: Validate the generated ZIP's actual manifest and relative HTML/JS references; use mocked Chrome APIs for browser UI checks, and keep hardware/permission behavior explicitly out of the claims.
- Learnings consumed: none — the expected rearchitecture context tree was absent at task start.
- Remaining scope: React currently mounts the existing shell markup while existing imperative controllers still implement the views; this is not a full per-view React component migration.

## [approved-frontend-modernization-followup] Completing React view components and verification
- Codebase/domain discoveries: The page shell now owns view templates in React, while the existing controller remains the owner of device/session lifecycle and per-view initialization. Files first visited while disconnected need a fresh listing whenever Files becomes active again.
- Wrong assumptions and corrections: A Files smoke check that visited Files only after connecting missed the first-visit-while-disconnected case; testing the full navigation sequence exposed that revisiting an initialized Files view did not refresh its contents.
- Debugging dead-ends and what actually worked: Moved the Files refresh to the navigation activation path after initialization, then verified with a production browser run that visited Files disconnected, connected a mocked device elsewhere, and revisited Files; the directory and file rows appeared.
- Techniques/patterns worth reusing: Verify navigation with real route changes and lifecycle timing, not only initial page loads; rerun data fetches on view activation when the first initialization may have occurred without required device state.
- Learnings consumed: [frontend/vite-mv3-output-and-react-shells]

## [title-alignment-followup] Unified Apps title and checked all screenshots
- The Apps flex row centered a title whose height including margin was shorter than the adjacent controls; flex-start restored the shared title origin.
- Reset page scroll before comparing bounding rectangles; the earlier first Overview sample was taken at a different scroll position.
- Existing static dolphin screen art remains in the device illustration, although the separate Overview title ornament was removed.
- Learnings consumed: []

## [terminal-ui-followup] Stabilized xterm and polished popup presentation
- The popup's auto-sized ConsolePanel fed xterm's row height back into its ResizeObserver; the generic `.terminal` rule also matched xterm's own class and imposed a 480px minimum.
- FitAddon subtracts xterm-element padding, not the parent padding. Scope the text terminal rule to `pre`, bound the popup flex chain, and place padding on xterm itself.
- A production browser check revealed the accidental 480px minimum that the initial mocked development check missed. Loading the packaged extension and sampling the rendered screen exposed it.
- Chrome-created popup windows had a 768×651 viewport for the requested 800×720 outer size in this environment; context-wide viewport overrides would have masked that fact.
- Learnings consumed: [frontend/vite-mv3-output-and-react-shells]
