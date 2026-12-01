# Title alignment and artwork follow-up

## Upstream Artifacts Consumed
- `artifacts/title-dedupe-evidence/report.json` — previous title coordinates, styles and identified Apps discrepancy.
- `artifacts/title-dedupe-validation.mjs` — earlier screenshot set, title and duplicate checks.
- `artifacts/terminal-ui-followup-frontend.md` — original Overview ornament and existing device-art context.

## Evidence Mapping
- Previous report `views` → all eight packaged views measured at x=284, y=104 after resetting scroll; Apps was previously rounded to y=106.
- Previous report `popups` → both packaged popup headings measured at x=16, y=88; title font properties checked in both themes.
- Terminal follow-up `Root Cause and Changes` → removed ornament remains absent while existing device screen artwork remains displayed and unchanged.

## Findings and Changes
- `.apps-heading` centered a 33.75px-high title including its margin within a taller controls row. Aligning items to flex-start removes the approximately 2px displacement without changing the controls or title markup.
- All eight page headings have font size 19px, weight 650, line height 23.75px and margin `0 0 10px`; light color is `rgb(168, 73, 11)` and dark color is `rgb(255, 180, 125)`.
- Popup titles share 19px, weight 650, line height 23.75px and x=16/y=88 in the observed Chrome windows. The remote popup intentionally retains its different margin (`16px 16px 0`) and light-theme color `rgb(255, 180, 125)` for its dark background; the console popup uses page theme colors and `0 0 10px`.
- The existing Flipper device image and `flipper-screen-default.svg` show a dolphin on the device screen in the Overview, away from the title; these SVG files have no worktree diff. No new or copied artwork was necessary. The removed `.dolphin-ornament` has zero instances. The retained artwork is static, including under reduced motion.
- Chromium inspection covered every one of the 14 prior images and 14 corresponding current images, including both popup themes. See `title-alignment-followup-evidence/previous-contact-*.png` and `current-contact-*.png`; individual captures and `report.json` are in the same directory.
- Exactly one visible page-title heading and one matching text node were verified in each active content region; legitimate navigation labels can repeat the title outside that region. Distinct section headings remain, including Device Info, Firmware Update, Activity, both NFC headings, Library and Remote buttons.

## Test Results
- `npx tsx --test test/frontend-scaffold.test.ts` — 4 passed, 0 failed, 0 skipped.
- `npm run package && unzip -tq flipperdock.zip` — production build and archive integrity passed; no test cases.
- `node .github/modernize/rearchitecture/artifacts/title-alignment-followup-browser.mjs` — 16 page/theme and 4 popup/theme checks passed; 28 prior/current screenshots loaded in Chromium and inspected; 0 failed.

## Limitations
- Coordinates are CSS pixels at the tested 1280×900 app viewport and local popup window sizes, with scroll reset; other viewports were not measured in this follow-up.
- Disconnected packaged extension only; no physical hardware or credentials used. This is not a full accessibility audit. Earlier automated axe results included incomplete checks.
