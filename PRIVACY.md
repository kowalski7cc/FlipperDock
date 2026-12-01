# Privacy

FlipperDock processes Flipper Zero device data locally in the browser. Pairing grants are stored by Chromium, not copied by the extension.

- Device properties, transfer metadata, and opt-in synchronized files are stored in extension-local IndexedDB and `chrome.storage.local`.
- Clearing FlipperDock site data removes cached files and metadata.
- Files are shared only when the user explicitly invokes the system Web Share dialog.
- Network permissions are optional and limited to official Flipper firmware, catalog, and infrared remote endpoints.
- NFC dumps, Flipper captures, and synchronization data are never uploaded by FlipperDock.

The extension displays errors locally and does not include analytics or crash telemetry.
