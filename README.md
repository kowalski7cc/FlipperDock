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

### Localization

Extension-authored interface text, accessibility labels, notifications and
user-facing errors use Chrome's `_locales/en/messages.json` catalog. English
is the default locale, with translations in the requested locale directories
under `_locales/`. Each locale uses Chrome's locale name, translates the
messages, and sets `documentLanguage` to the translation's BCP 47 language
tag and `documentDirection` to `ltr` or `rtl`. Chrome falls back to English
for missing translations; a missing key in the default catalog is an error.
Keep named placeholders and their positional definitions intact, but reorder
them as needed. Review the singular and plural variants for each language;
languages requiring additional plural forms need corresponding selection
logic. Test translated layouts and accessibility, particularly for RTL.

Device and catalog content, filenames, commands, protocol identifiers, and
developer diagnostics are not translated. See
[CHROME_WEB_STORE.md](CHROME_WEB_STORE.md) for release prerequisites.

Web Serial, Web Bluetooth, and WebUSB prompts require a user gesture and a supported Chromium-based browser. ChromeOS storage mounting uses the `fileSystemProvider` extension API.

Right-click the FlipperDock toolbar icon to connect or disconnect, or open Remote
Control or Console in a separate window. The connection action uses the last
connected transport (USB by default). Previously authorized devices connect
without opening the app; if authorization is needed, a browser window opens and
you must click Connect to choose a device. Repeating a window action focuses
its existing window. On ChromeOS,
the same menu can mount the connected Flipper in Files, preferring the SD card
and falling back to internal storage. Remote Control and Console use the
shared connection managed from the toolbar menu or the main page.
Mount results and errors appear as notifications.

## Features

- USB serial and Bluetooth discovery, device properties, battery/storage details, and a locate alert.
- Overview includes a live screen preview that opens Remote Control, a device
  information dialog, and firmware update controls.
- The sidebar's Activity dialog shows the current session's activity and errors.
- Settings for automatic reconnection of authorized USB and Bluetooth devices,
  background reconnect, and automatic ChromeOS Files mounting (all enabled by
  default for new settings).
- Interactive USB Flipper CLI with ANSI/VT colors, keyboard input, and device splash.
- Live Remote Control over USB or Bluetooth, with short/long button presses,
  PNG screenshots, and a desktop unlock request.
- File browser, upload/download, rename/delete, local IndexedDB synchronization, Web Share, and ChromeOS Files mounting.
- Live screen stream and keyboard/device controls.
- MFKey32 nonce recovery, user dictionary updates, NFC dump validation/editing, and emulation.
- Sub-GHz raw pulse plotting and infrared remote browsing through Flipper's official category/brand catalog, button editing, saving, and transmission.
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
Installed apps are cached for the current connection; installs, updates, and
uninstalls update that list without another scan. Catalog searches and pages
are cached as they are requested. Use **Refresh** to reload the selected list;
reconnecting or restarting the app clears both caches. If an app operation
reports an uncertain failure, refresh the installed list to reconcile it.

Firmware checks run automatically when update-server permission is available;
if Chrome has withheld it, use **Check for updates** to request it. Stable
is selected by default. RC and Development are available under **Advanced
options**, and are never selected automatically when Stable is unavailable.
Local archives remain available without update-server access.

GitHub API, app-catalog, firmware-update, infrared-catalog, and Flipper CDN
hosts are declared as required permissions; raw GitHub access is optional.
If Chrome withholds access, relevant features request it when used.
Hardware operations require a physical Flipper Zero and cannot be simulated by
the unit tests.

## Current platform notes

- Web Serial is the fully exercised browser transport path.
- Open **Settings** at the bottom of the navigation sidebar to control automatic
  reconnection, background reconnect, and ChromeOS auto-mounting. Existing USB
  auto-reconnect preferences are preserved and now apply to both transports.
- Reconnection tries available previously authorized USB devices and remembered
  Bluetooth devices, preferring the most recently connected transport. Only one
  device connects at a time; USB ports may be indistinguishable and a different
  authorized Flipper may be selected. Pairing still requires a user gesture.
  **Cancel** or manual disconnect pauses automatic retries across restarts until
  a successful manual connection or re-enabling automatic reconnection.
- Background reconnect can maintain and retry a connection with all FlipperDock
  windows closed. When disabled, the existing connection is left intact but
  retries stop after the last window closes. Device and worker heartbeats and
  periodic recovery are best-effort: Chrome shutdown, sleep, revoked permission,
  or device/OS limitations can interrupt the connection or require pairing again.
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
- Disconnecting unmounts Flipper volumes from ChromeOS Files. By default the
  preferred available root is mounted on each successful connection. Disabling
  auto-mount leaves current mounts in place and stops future automatic mounts.

## Privacy

FlipperDock stores settings, transfer state, and opt-in synchronized files locally in `chrome.storage` and IndexedDB. It does not upload synchronized files. Network permissions cover the GitHub API, raw GitHub, official Flipper catalog, infrared catalog, firmware-update, and CDN hosts as specified in the extension manifest. See [PRIVACY.md](PRIVACY.md) for details.
