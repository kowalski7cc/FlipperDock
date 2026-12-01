# Chrome Web Store release preparation

This is a draft for owner review, not a declaration of Store compliance.
MFKey uses locally bundled WebAssembly built from GPL-licensed source; review
the complete package and its data flows before submission.

## Draft listing

**Name:** FlipperDock for Flipper Zero

**Short description:** Manage, explore, update, and control your Flipper Zero
from Chrome and ChromeOS.

**Description:**

FlipperDock connects a Flipper Zero to Chrome and ChromeOS for device
management and everyday workflows. Connect over USB or Bluetooth to view
device information and control its screen, browse and transfer files, use
infrared remotes and NFC tools, and explore compatible applications and
firmware updates.

ChromeOS users can mount device storage in Files. A USB connection supports
the interactive device console. Some features require an SD card, compatible
firmware, network access, or a supported browser and operating system.

The extension stores settings and locally synchronized files in the browser.
See the privacy policy for details.

**Single purpose:** Help users manage and interact with a connected Flipper
Zero device from Chrome and ChromeOS.

Verify trademark and artwork rights and whether an affiliation disclaimer is
needed before publishing. Do not imply endorsement without authorization.

## Permissions for owner review

Check these explanations against the final package and dashboard prompts:

| Permission | Intended use |
| --- | --- |
| `offscreen` | Hosts the serial or Bluetooth session outside the service worker. |
| `storage` | Saves preferences, connection state and provider metadata. |
| `unlimitedStorage` | Allows locally synchronized device files and metadata to use extension storage without the ordinary quota. |
| `fileSystemProvider` | Exposes device storage in ChromeOS Files. |
| `contextMenus` | Adds toolbar actions for remote control, console and ChromeOS mounting. |
| `notifications` | Reports menu and automatic mounting results and errors. |
| `alarms` | Schedules best-effort background reconnect checks. |
| `catalog.flipperzero.one` | Retrieves application catalog data and builds. |
| `update.flipperzero.one` | Retrieves firmware catalog data and update files. |
| `infrared.flipperzero.one` | Retrieves infrared catalog data. |
| `cdn.flipper.net` | Declared host access; MFKey no longer uses it. Confirm its current necessity before submission. |
| `api.github.com` | Declared host access; confirm its current necessity before submission. |
| `raw.githubusercontent.com` | Optional host access; confirm its current necessity before submission. |

Firmware URLs supplied by the update catalog and other runtime requests must
also be audited against the final manifest and privacy disclosures. Review
all packaged code before making a remote-code declaration.

## Before upload

1. Review the English localization, including accessibility names,
   notifications and errors; add and verify other locales separately.
2. Review all bundled code, licenses and third-party notices, and verify
   MFKey with representative input and a real device.
3. Audit actual data flows and permissions, correct privacy disclosures, and
   publish the reviewed privacy policy at a publicly accessible URL.
4. Review [the 1280×800 overview screenshot](store-assets/overview.png),
   captured from the packaged extension without a connected device. Capture
   additional real-device screenshots if needed. Review the existing 128×128
   icon against Store image guidance and verify artwork permissions.
5. Run the tests and `npm run package`, inspect the ZIP, load the packaged
   extension in Chromium, and complete the physical-device matrix in
   [HARDWARE_TESTS.md](HARDWARE_TESTS.md).
6. In the developer dashboard, supply listing text and assets, privacy and
   permission declarations, distribution settings, and reviewer instructions
   explaining that a physical device may be needed. Upload and submit only
   after owner review.

References: [image requirements](https://developer.chrome.com/docs/webstore/images),
[privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy),
and [remote hosted code](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code).
