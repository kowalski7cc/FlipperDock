# Loading MV3 Packages in Playwright

Playwright's default Chromium arguments disable extensions, so MV3 package testing needs an explicit persistent context configuration.

## What Happened
During FlipperDock `final-ui-validation`, the Chrome DevTools MCP browser could not find its expected stable Chrome binary, but the workspace already had Playwright and a cached Chromium executable. Loading the final ZIP's extracted contents worked after removing Playwright's `--disable-extensions` default and passing `--disable-extensions-except` and `--load-extension`. The extension background service worker and package app page then loaded in Chromium.

## Takeaway
When a cached Playwright Chromium is available, load a packaged MV3 extension from its extracted ZIP with a persistent context, `ignoreDefaultArgs: ['--disable-extensions']`, and explicit extension flags. Verify the service worker URL and the `chrome-extension://<id>/dist/app.html` response before claiming extension runtime coverage. This does not replace hardware/permission testing.

## History
- 2026-12-01 (FlipperDock/final-ui-validation): initial
