# Physical-device verification

Run this matrix on a real Flipper Zero before a Chrome Web Store/enterprise
release:

1. Chrome desktop and ChromeOS with Web Serial authorization, disconnect,
   reconnect, and an unplug during each major transfer.
   Verify auto-reconnect on browser startup, unplug/replug and firmware reboot
   with authorized USB and Bluetooth devices; settings persist across app launches.
   Disable and re-enable it, cancel a retry, manually disconnect, connect
   manually while retrying, and open multiple app tabs. Verify cancellation
   remains paused across browser restart and re-enabling reconnect clears it.
   Close all app and popup windows and verify background reconnection and idle
   operation with the setting enabled; disable it and verify an existing session
   remains connected but retries stop while windows are closed. Confirm no chooser
   opens automatically. Test multiple authorized USB and remembered Bluetooth
   devices, transport preference and fallback, and revoked permissions.
   On ChromeOS verify automatic mounting after every connection, no duplicate
   mounts, unmount on disconnect, and that disabling auto-mount retains an
   existing mount but prevents later automatic mounts.
2. Current firmware with `/ext` storage and an older firmware exposing `/int`.
   Confirm only available roots are shown and mounted.
3. Web Bluetooth pairing, remembered-device reconnect after browser restart,
   GATT MTU fragmentation, RPC timeout, battery metadata, and disconnect
   recovery. Test system sleep and extension reload; note that continuity and
   retained browser permissions are not guaranteed.
4. USB CLI: open while connected and verify the device's splash, colors,
   native `help` and `storage list /ext` output, editing/history keys, paste,
   Ctrl+C and copy. Verify a command with spaces is passed unchanged and `ls`
   displays the device's native response. Navigate away, close the tab, unplug,
   reconnect, and confirm RPC and mounted Files access recover; test multiple
   tabs and multiple authorized devices. Verify an active transfer finishes
   before CLI starts and an active screen stream blocks CLI with an explanation.
   Verify Bluetooth shows the USB-only CLI message without disrupting RPC.
   On USB and Bluetooth, verify automatic stream start/stop, real-time frames,
   all screen orientations, screenshot PNG, unlock including a PIN-locked
   device, all six short and long inputs, pointer cancellation, reconnect,
   switching to CLI, and multiple Remote tabs. Confirm errors and retry on
   transport loss and that leaving a tab does not stop another tab's stream.
   Enter and exit Remote fullscreen using the button and Chrome's escape
   gesture; verify frames, screenshots, unlock, all orientations, short and
   long inputs, pointer cancellation, and stream ownership remain correct.
   Check Escape with keyboard lock granted, Backspace for long Back, and the
   visible fallback when keyboard lock is unavailable or denied. Test narrow
   layouts, keyboard focus, and navigation away during fullscreen.
5. Upload/download of 0-byte, 512-byte, multi-chunk, and large files; cancel
   and close the extension tab during transfer state; verify the final file
   with MD5.
6. ChromeOS provider list/stat/read/range-read/write/create/rename/delete/move/
   recursive-copy, duplicate-name errors, service-worker suspension, and
   unmount/reboot restoration.
7. NFC `.mfkey32.log` recovery with network access disabled and user dictionary upload, text dump edit/save,
   invalid dump rejection, and NFC emulation start/stop.
8. At least one IR, NFC, Sub-GHz, and iButton payload load/emulation.
   For infrared, browse a category, brand, and remote; send multiple buttons
   over USB and Bluetooth on current and older supported firmware. Confirm
   actual transmission, app exit, temporary-file cleanup, and that existing
   remotes are unchanged. Test disconnects during write, send, and cleanup;
   verify errors and any remaining temporary file are reported. Import a raw
   remote, rename/reorder/delete buttons, download and save it, and verify
   raw duty cycle and other fields survive. Confirm replacement prompts.
9. Pulse plot import using Flipper RAW files from multiple firmware versions.
10. Official firmware update, local `.tgz` update, corrupted checksum/archive
    rejection, target mismatch, reboot/reconnect, and no open-stream conflicts.
    Check the Overview firmware controls, default Stable and Advanced channel
    ordering, missing Stable, permission denied/granted, offline status, and
    update/reinstall states. Verify the Overview preview on USB and Bluetooth,
    its Remote shortcut, all orientations, disconnect/reconnect, Console and
    update transitions, stream retry, and multiple tabs. Confirm an update is
    blocked while another tab owns a live stream, and an unsuccessful update
    restores the Overview preview.
11. Apps: check first-use permission grant/denial, previously granted automatic
    loading, offline/retry, search, categories, sorting, pagination, responsive
    layouts, and disconnected browsing. Install a compatible catalog app on
    matching target/API and reject incompatible builds. Check category paths and
    manifests against Flipper Lab. List existing Lab-installed apps (manifest-only; apps without a `.fim` are
    intentionally hidden) and check the loading spinner progress; open each and verify
    Remote Control streams its screen. Uninstall and verify app data
    remains. Check individual updates and Update all with multiple eligible
    apps, one failed update, missing metadata, and no available updates. Unplug
    during a transfer and verify any recovery errors are visible and original
    files or recoverable backups remain. Repeat on USB and Bluetooth; verify
    reconnect, device switching, missing SD card, and multiple tabs.
    Verify revisiting Apps and switching tabs does not rescan installed manifests,
    including an empty list; installed Refresh rescans once. Install, update,
    and uninstall without a rescan and verify the list changes; after a partial
    failure, verify the error requests a refresh. Revisit catalog searches and
    pages and confirm cached results are reused; catalog Refresh reloads them
    without scanning the device. Reconnect and verify both caches reload.
12. Toolbar right-click menu: verify left-click still opens the app; the Remote
    and Console actions open distinct windows and repeated clicks focus the
    existing window, including after service-worker suspension. Verify
    popup toolbar USB/Bluetooth pairing, disconnect, cancel auto-reconnect,
    manual selection, connection changes, live resizing in wide, narrow and
    small windows, both screen orientations, console fitting, fullscreen,
    visible keyboard focus and controls,
    screen/CLI ownership release on close, and visible USB-only and live-screen
    conflicts. On ChromeOS, mount `/ext` or fall back to `/int`, verify Files
    access and notifications, and check disconnected, unavailable storage,
    duplicate mount, and disconnect cases. Verify the mount entry is absent on
    non-ChromeOS.

Record Chrome/ChromeOS, Flipper firmware, transport, and results for each item.
