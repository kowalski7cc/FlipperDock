# Privacy

FlipperDock processes Flipper Zero device data locally in the browser. Pairing grants are stored by Chromium, not copied by the extension.

- Device properties, transfer metadata, and opt-in synchronized files are stored in extension-local IndexedDB and `chrome.storage.local`.
- Clearing FlipperDock site data removes cached files and metadata.
- Files are shared only when the user explicitly invokes the system Web Share dialog.
- The extension declares access to the GitHub API, official Flipper app
  catalog, firmware-update server, infrared catalog, and Flipper CDN. Raw
  GitHub access is an optional host permission. Requests to these services
  disclose network information, such as the user's IP address, to their
  operators.
- MFKey recovery runs using WebAssembly bundled with the extension; it does
  not download executable code from the Flipper CDN.
- NFC dumps, Flipper captures, and synchronization data are never uploaded by FlipperDock.

The extension displays errors locally and does not include analytics or crash telemetry.
