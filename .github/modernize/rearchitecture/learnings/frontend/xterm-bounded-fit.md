# Xterm Bounded Fit

Xterm's fit addon and resize observer require a bounded host independent of the terminal's rendered rows.

## What Happened
FlipperDock's console popup grew continuously: xterm's `terminal` class matched the app's unrelated `.terminal` rule, and the popup's auto-sized panel fed rendered rows back into its observed height. The fit addon subtracts padding from xterm itself, not its parent.

## Takeaway
Scope text-output styles to `pre.terminal`; give the popup panel a shrinkable flex height and zero flex basis for the terminal; put fitting padding on xterm. Test repeated real-browser samples across viewport changes. Keep cursor blinking synchronized with reduced-motion changes.

## History
- 2026-12-01 (FlipperDock/terminal-ui-followup): initial
