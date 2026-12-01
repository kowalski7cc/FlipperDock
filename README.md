# FlipperDock

FlipperDock is a Manifest V3 Chrome and ChromeOS companion extension for Flipper Zero. It provides Web Serial/Web Bluetooth device access, protobuf RPC tools, storage synchronization and ChromeOS Files integration, screen control, NFC and pulse utilities, infrared remotes, firmware updates, and Flipper application catalog access.

## Development

```bash
npm install
npm run build
npm run typecheck
npm test
```

The Vite build writes the loadable extension pages and scripts to `dist/` while
keeping the Manifest V3 worker, offscreen document, and popup entry names stable.
Load the repository folder as an unpacked extension from `chrome://extensions`
after building, or create the distributable archive with `npm run package`.

Web Serial, Web Bluetooth, and WebUSB prompts require a user gesture and a supported Chromium-based browser. ChromeOS storage mounting uses the `fileSystemProvider` extension API.

Right-click the FlipperDock toolbar icon to open Remote Control or Console in a
separate window. Repeating an action focuses its existing window. On ChromeOS,
the same menu can mount the connected Flipper in Files, preferring the SD card
and falling back to internal storage. The popup toolbar can connect or
disconnect a device; all windows use the same shared connection.
Mount results and errors appear as notifications.

## Features

- USB serial and Bluetooth discovery, device properties, battery/storage details, and a locate alert.
- Overview includes a live screen preview that opens Remote Control, a device
  information dialog, and firmware update controls.
- Automatic reconnection of previously authorized USB devices, controlled by a
  persistent setting on the Overview page (enabled by default).
- Interactive USB Flipper CLI with ANSI/VT colors, keyboard input, and device splash.
- Live Remote Control over USB or Bluetooth, with short/long button presses,
  PNG screenshots, and a desktop unlock request.
- File browser, upload/download, rename/delete, local IndexedDB synchronization, Web Share, and ChromeOS Files mounting.
- Live screen stream and keyboard/device controls.
- MFKey32 nonce recovery, user dictionary updates, NFC dump validation/editing, and emulation.
- Sub-GHz raw pulse plotting and IRDB remote browsing, editing, saving, and transmission.
- Official firmware catalog installation from server or local `.tgz`, plus the official Flipper application catalog.

The Apps page supports catalog search, categories, sorting, and installed-app
management. Catalog access is a required host permission, normally granted
during installation; if Chrome withholds it, the catalog flow can request it
when needed. Subsequent visits load it automatically. Connect a Flipper with
an SD card to install apps, open them in Remote Control, uninstall them, or
update compatible catalog apps individually or with **Update all**. Uninstall
keeps app data. Only apps with an installation manifest (`.fim`) are listed;
apps copied to the SD card without a manifest are not shown. Updates require
known firmware target and API metadata; unavailable compatibility information
is reported rather than treated as up to date. Update all continues after an
individual failure and reports the results.

Firmware checks run automatically when update-server permission is available;
if Chrome has withheld it, use **Check for updates** to request it. Stable
is selected by default. RC and Development are available under **Advanced
options**, and are never selected automatically when Stable is unavailable.
Local archives remain available without update-server access.

GitHub API, raw GitHub, app-catalog, and firmware-update hosts are required
permissions; if Chrome withholds access, the related feature requests it when
used. IRDB and CDN hosts remain optional and are requested only when needed.
Hardware operations require a physical Flipper Zero and cannot be simulated by
the unit tests.

## Current platform notes

- Web Serial is the fully exercised browser transport path.
- When the app opens, USB auto-reconnect tries the first authorized matching
  Flipper and retries after unexpected disconnects or firmware reboots while
  the connection host remains active. With multiple authorized Flippers, this
  may select a different device. Choose **Choose device** to select a device
  or **Cancel** to stop retries. A manual disconnect pauses retries until a
  manual connection, re-enabling the setting, or a fresh host session.
  Bluetooth connections are not automatically reconnected.
- The Console uses the Flipper's native CLI over USB. Commands such as
  `storage list /ext` are passed through unchanged; `ls` is not a standard
  Flipper command. While the console is open, RPC features, including mounted
  Files access, are temporarily unavailable. Leave the console to restore RPC;
  stop any active screen stream before entering it.
  The Console window follows the same rules: close active Overview or Remote
  screens in other windows before opening it. If entry fails, close and reopen
  the Console window after resolving the conflict.
- Web Bluetooth uses Flipper's serial GATT service and is gated by browser/device availability.
- The official Bluetooth serial service is bound to RPC and does not expose the
  interactive CLI. Use USB for the console.
- Overview and Remote Control stream the screen while visible and connected;
  the last preview or remote owner stops the stream. The overview preview
  releases its stream before Console and firmware installation. Close live
  screens in other tabs before installing firmware. Unlock depends on firmware support and
  does not bypass a device PIN. Fullscreen keeps the remote controls and stream
  active. Escape and Backspace send the device Back key; in fullscreen Escape
  requires keyboard-lock support and permission, otherwise use Backspace or the
  on-screen Back button. Chrome may reserve a long Escape hold to exit fullscreen,
  so use Backspace for a long Back press. The fullscreen button also exits.
- Web Bluetooth follows the Android sequence: select the Flipper, establish GATT, access the protected Flipper service, and confirm the numeric code displayed by ChromeOS and the Flipper. If Chromium/ChromeOS does not show the pairing UI, the browser build lacks a secure-bond UI and the hardware path is not available on that system.
- DFU recovery remains a browser-specific capability path: normal firmware updates work through Flipper RPC; WebUSB recovery should be hardware-smoke-tested before release on each ChromeOS version.
- ChromeOS Files mounting is unavailable on non-ChromeOS Chrome distributions and degrades to the in-extension file browser.
- Disconnecting unmounts Flipper volumes from ChromeOS Files; mount them again
  manually after reconnecting.

## Privacy

FlipperDock stores settings, transfer state, and opt-in synchronized files locally in `chrome.storage` and IndexedDB. It does not upload synchronized files. Required network permissions cover the GitHub API, raw GitHub, official Flipper catalog, and firmware-update hosts. IRDB and CDN access remain optional.
