- [x] Name the Chrome/ChromeOS extension **FlipperDock**
- [x] Connect over USB serial or Bluetooth GATT
- [x] Show information about the connected Flipper Zero
- [x] Provide CLI and protobuf console access
- [x] Crack MFKey nonces, edit NFC dumps, and plot Sub-GHz pulse captures
- [x] Share files through the native Web Share API
- [x] Render infrared remotes and load their signals
- [x] Browse the Flipper IRDB library
- [x] Play a locate alert on the Flipper
- [x] Cache and synchronize selected Flipper files in browser storage
- [x] Install firmware from a local bundle or the Flipper update server
- [x] Stream and remotely control the Flipper display
- [x] Launch IR, NFC, Sub-GHz, and iButton remote workflows
- [x] View available storage roots, preferring `/ext` and hiding missing `/int`
- [x] Register a ChromeOS Files provider for Flipper storage
- [x] Install applications from the Flipper catalog

Automated type, lint, unit, production-build, and package checks are implemented.
Physical-device checks remain platform-dependent; use `HARDWARE_TESTS.md` before a
store or enterprise release.