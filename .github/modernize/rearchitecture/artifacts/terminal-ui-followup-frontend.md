# Terminal and UI Follow-up

## Upstream Artifacts Consumed
- `.github/modernize/rearchitecture/artifacts/approved-frontend-modernization-followup-frontend.md` — prior React/controller boundary, package and preference verification.
- `.github/modernize/rearchitecture/learnings/frontend/vite-mv3-output-and-react-shells.md` — existing MV3 packaging and controller ownership.

## Evidence Mapping
- Prior follow-up's Console/Remote components and compact-title requirement → scoped sizing and title rules in `styles/app.css`; packaged browser checks below.
- Prior MV3 package and system-preference requirements → `npm run package`, real extension window checks, and `dark-mode`/`motion` evidence below.

## Root Cause and Changes
- The popup's `.console-terminal` had `flex: 1` but its immediate `.console-panel` was not a flex container. Its auto-sized height therefore followed xterm's rendered rows. ResizeObserver called `fit()`, which increased rows, changing the same height and repeating. Before the fix, at 850×650 the terminal height at six 500ms intervals was **1608, 2568, 3528, 4520, 5480, 6472px**.
- The generic `.terminal` CSS also unintentionally matched xterm's own `terminal` class, imposing `min-height: 480px`; `FitAddon` subtracts padding on the xterm element, not padding on its parent. In the main view this clipped/overfilled small terminal boxes even when the outer box was fixed.
- `styles/app.css`: scope the NFC text rule to `pre.terminal`, put padding on xterm, bound the popup flex chain, unify small orange headings, remove the remote popup's outer frame/shadow and extend its background to the edge, and add an opt-in short decorative animation.
- `src/ui/console.ts`: initialize and update xterm cursor blinking when reduced-motion preference changes.
- `src/ui/components/app-shell.tsx`: original inline decorative dolphin SVG, hidden from accessibility APIs; no external artwork or attribution required.
- `test/frontend-scaffold.test.ts`: regression assertions for sizing rules, scoped selector and cursor preference updates. Browser regression in `followup-ui-validation.mjs` measures the real packaged extension, checks cursor changes, accessibility, headings, and popup edges.

## Test Results
- `npm test` — 72 passed, 0 failed, 0 skipped. The logged mount/window errors are expected negative-path test output.
- `npm run lint` and `npm run typecheck` — exit 0.
- `npm run build` — exit 0; `npm run package` / production build — exit 0, 79 modules transformed.
- `unzip -tq flipperdock.zip` — “No errors detected in compressed data”; manifest v3, Chrome minimum 116, declared background/icons and four page/worker assets present (missing `[]`).
- `node .github/modernize/rearchitecture/artifacts/followup-ui-validation.mjs` — exit 0, real packaged MV3 extension in Chromium/Playwright; fresh browser profile, no physical device. Six samples at 500ms per viewport below all matched exactly. Values are terminal width×height / xterm screen width×height in CSS pixels.

| Viewport | Main terminal / screen | Popup terminal / screen |
|---|---|---|
| 850×650 | 795×423 / 742×374 | 818×449 / 767×408 |
| 650×500 | 607×360 / 548×323 | 618×299 / 565×255 |
| 1000×800 | 665×520 / 607×476 | 968×595 / 910×544 |
| 850×650 again | 795×423 / 742×374 | 818×449 / 767×408 |

- Each of Overview, Files, Console, Remote, NFC tools, Pulse plotter, Infrared, Apps, console popup and remote popup had exactly **one visible h1**, at **19px**, in both color schemes. Main/console popup title color: light `rgb(168, 73, 11)`, dark `rgb(255, 180, 125)`; remote popup: `rgb(255, 173, 88)` in both.
- Requested Remote popup outer size 800×720; in this Chrome/window-manager environment measured outer **800×714**, actual viewport **768×651**. In both themes the stage extended from x=0 to x=768, bottom y=651.33, main padding `0px`, stage border `0px`, shadow `none`. Keyboard-focused stage yielded a solid screen outline. Native OS title bar is not removed.
- axe WCAG 2 A/AA, 2.1 A/AA and 2.2 AA: **20 scans, 0 violations, 26 incomplete rule results** (color contrast, empty table headers, and xterm ARIA require manual review). Automated checks are not a complete accessibility audit. Scans wait for navigation color transitions to settle; immediate intermediate-color scans had transient contrast findings.

## Modern Web Guidance — Final Package
Retrieved cached CLI guides `dark-mode` and `motion`; no dependency installed.

| Guide | Rule and direct Chromium evidence | Result |
|---|---|---|
| `dark-mode` | Root `color-scheme: light dark`, matching meta tag; light body `rgb(243, 246, 247)`, dark `rgb(17, 23, 25)` | Pass |
| `motion` | Hovered dolphin animation `dolphin-greeting` → `none`, spinner `spin` → `none`, overview hover transition `0.3s` → `0s` with reduced motion | Pass |
| `motion` | Focused xterm cursor class/animation `xterm-cursor-blink` / `blink_block_1` → no blink class / `none` → blinking restored after changing the system preference back | Pass |

Screenshots: [Remote light](followup-ui-evidence/remote-light.png), [Remote dark](followup-ui-evidence/remote-dark.png), [Console](followup-ui-evidence/console.png), [Overview light](followup-ui-evidence/overview-light.png), [Overview dark](followup-ui-evidence/overview-dark.png).
Motion recordings: [default](followup-ui-evidence/dolphin-default.webm), [reduced](followup-ui-evidence/dolphin-reduced.webm), generated by `node .github/modernize/rearchitecture/artifacts/followup-ui-recordings.mjs`.

## Limitations
- No physical Flipper, USB/Bluetooth permission interaction, live output stream, real connected device, or ChromeOS storage integration was exercised.
- Browser verification uses installed Playwright/Chromium, because Chrome DevTools MCP could not find Google Chrome stable and `agent-browser` was not installed. No dependencies were installed.
- The production extension's actual popup viewport depends on browser/window-manager decoration; values above are the measured local environment, not a universal OS guarantee.
