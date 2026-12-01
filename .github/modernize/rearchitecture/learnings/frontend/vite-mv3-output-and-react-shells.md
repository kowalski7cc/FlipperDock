# Vite MV3 Output and React Shells

Vite's split-chunk output and the existing imperative UI controller boundary require explicit handling in Manifest V3 extensions.

## What Happened
During FlipperDock's approved frontend modernization, Vite emitted shared chunks for the app, popup, offscreen page, background service worker, and MFKey worker. Runtime page paths were moved under `dist/`, and module output required the MV3 service worker and MFKey worker to use module loading. Existing device/view controllers were retained behind React-mounted HTML shells to limit behavioral risk.

In the follow-up, page and popup view markup moved into focused React components while the controller retained device/session lifecycle ownership. A browser navigation check found that Files could be initialized while disconnected and then remain empty after reconnecting elsewhere; refreshing the listing whenever the Files view is activated fixed this lifecycle gap.

## Takeaway
When building an MV3 extension with Vite, align manifest and runtime URLs with generated `dist/` entries, declare the background worker as a module when it imports chunks, and inspect worker constructors for the same requirement. Verify the packaged archive's actual local references rather than assuming optional manifest fields such as `action.default_popup`. Treat React-mounted legacy markup as an incremental bridge, not as completion of a component-by-component migration.

Keep device/session behavior in the controller and let React own page/popup templates and dynamic UI. For views whose data depends on connection state, do not rely solely on first-time initialization: refresh on activation so a disconnected first visit cannot leave stale or empty content after a later connection.

## History
- 2026-12-01 (FlipperDock/approved-frontend-modernization): initial
- 2026-12-01 (FlipperDock/approved-frontend-modernization-followup): documented React view ownership and Files activation refresh
