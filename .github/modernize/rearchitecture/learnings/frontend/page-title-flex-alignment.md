# Page Title Flex Alignment

Page titles sharing coordinates must not be vertically centered against taller sibling controls.

## What Happened
FlipperDock/title-alignment-followup: the Apps heading row centered its title beside taller buttons, placing the title approximately two pixels below the other page titles.

## Takeaway
Align heading-row items at flex-start, and compare actual title bounding rectangles after resetting scroll in the packaged UI.

## History
- 2026-12-01 (FlipperDock/title-alignment-followup): initial.
