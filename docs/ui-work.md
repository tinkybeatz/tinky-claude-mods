# Working on a mod's interface without seeing it

A mod describes its interface as a tree of elements, and each surface (the terminal, the
desktop app, the editor, the phones) draws that tree its own way. Nothing in the API says
how many pixels a spacing step is, how tall a button is, or which Box gets rounded corners.
The first desktop layout of `dispatch-panel` was written from the types alone and came out
with doubled paddings, uneven gaps and square fills. This page is what was put in place so
that does not happen again. It applies to every mod in this repository.

## What has been checked, and how

| Way of checking | State | What it gives |
| --- | --- | --- |
| Reading the desktop app's own renderer and stylesheet | Done once, for app 20.10192.1 | The exact CSS each element becomes. This is where the table below comes from. |
| Structural tests on the mounted tree | Run on every `claude plugin test` | Rules that need no pixels: padding, nesting, shared left edges, same shape across states. |
| A local preview page and picture | Run with one command | The tree drawn in a browser with the app's rules, in a dark and a light pane. |
| The ruler pane, measured on a screenshot | Built, not yet measured | A real measurement, to confirm or correct the table. |
| A screenshot of the real app taken by an agent | Blocked by a macOS permission | Nothing yet. See "Seeing the real app". |

Only the first three were run. The table is marked `read-from-source` until someone
measures the ruler pane.

## What a mod controls on the desktop

Read in the web bundle of the desktop app, version 20.10192.1 (the file that turns a tree
into DOM, and the stylesheet with the `--cds-*` tokens). Base size, 16px root, a mouse as the pointer.

**Spacing.** A step name is a different size as a gap and as a padding.

| Step | `padding*` | `gap`, `rowGap`, `columnGap`, `margin*` |
| --- | --- | --- |
| `xs` | 6px | 8px |
| `sm` | 8px | 12px |
| `md` | 12px | 16px |
| `lg` | 16px | 28px |
| `xl` | 24px | 40px |

A number is not pixels either. Across it is that many `ch` (the width of a `0`, about 8px);
down it is that many half lines (10px with the body text's 20px line). `width` and
`minWidth` are `ch`, `height` and `minHeight` are whole lines (`lh`). A fraction is
accepted by every engine tried (2.1.323 to 2.1.358), so `0.4` is 4px down a column: the
only way to get a gap under 8px.

**A Box.** It is a flex container, `box-sizing: border-box`, in a row unless it says
`flexDirection="column"`.

- A Box with a `borderStyle` gets a 1px line in the app's border colour (when it names no
  `borderColor`), rounded corners, and **a padding of 12px by 16px unless it sets its own**.
  A card that leaves its padding out and pads a child instead is padded twice. Always set
  `padding` on a Box with a border, `0` included.
- Corners: `borderStyle="round"` is 12px, any other border style is 8px. A Box with no
  border has square corners, so a `backgroundColor` alone is a square fill. For a rounded
  fill with no line, give the Box a border in a colour that does not show (`#00000000`).
- There is one border on all four sides: no divider line inside a card.
- `overflow` is `visible` or `hidden`. `overflowY="scroll"` is in the newest types but the
  desktop app does not read it, and engines before 2.1.357 refuse the whole tree for it
  (the pane then draws nothing). The same goes for `Text`'s `maxLines`.
- A percentage height does nothing in a pane: the pane's body is as tall as its tree, up to
  a maximum, so there is no height to take a share of. `minHeight={e.props.scroll.bodyRows}`
  is the height that works: the body's room in lines, at most one line short of the pane.

**Text.** Sizes are `caption` 12/17, `footnote` 13/17, `body` 14/20, `heading` 15/20 and
`title` 22/28 (font size / line height). Text wraps anywhere unless `wrap` truncates it.
Inside a Button it never wraps: it stays on one line and is cut with an ellipsis.

**A Button.** A `plain` Button is one text line tall (20px), with 6px on each side of its
label and 6px corners, and a faint fill under the pointer. Any other Button is a 28px
control (32px where the pointer is a finger) with 12px sides and 8px corners. A Button
that is not `plain` on a line of text makes that line 28px tall. Nothing removes the 6px inset of a plain Button, so text meant
to line up under its label is inset by `xs` as a padding.

**An Svg.** `width` and `height` are CSS pixels, the only pixels a mod can state. With
neither, the picture takes its drawing's own size and is narrowed to its slot
(`max-width: 100%`).

**Colours.** A theme key follows the person's theme: `text`, `inactive` and `subtle` (both
the secondary text colour), `claude` (the brand fill), `error`, `success`, `warning`. A raw
colour is `#rgb`, `#rrggbb`, `#rrggbbaa`, or `rgb()`/`hsl()`. No call says whether the theme
is light or dark.

**Scrolling.** The pane's body scrolls as a whole. A header or a footer cannot be kept in
place while a list scrolls under it on the desktop: the one prop that says so
(`overflowY`) is not drawn there. What can be done is fill the pane (see `minHeight`
above) so a footer sits at the bottom while the content is shorter than the pane.

## The other surfaces

The editor and the terminal draw a step as character cells: across, `xs` and `sm` 1, `md`
2, `lg` 3, `xl` 4; down, `xs` and `sm` 0, `md` and `lg` 1, `xl` 2 (stated in the API's
types). The phones use their own scale, which nothing here states. Neither was looked at
in an app. Their columns in the table are marked `unmeasured`.

## The measured table

The figures live in one file per mod, `hooks/surface-metrics.ts`, and the layout reads
them from there: `dispatch-panel/hooks/desktop-theme.ts` looks up the step that the desktop
draws at each of the design's pixel values, so a corrected figure changes the layout in one
place. A mod is installed alone, so it cannot import a file from outside its folder: a new
mod copies the file.

Each surface's entry carries a `status`:

- `read-from-source`: read in the app's code, never seen on screen;
- `measured`: measured on a screenshot of the ruler pane;
- `unmeasured`: nothing known beyond the types.

### Refreshing it with the ruler pane

`tools/ui-ruler/` is a small development mod. It is not in the marketplace.

1. Start a session with it: `claude --plugin-dir tools/ui-ruler`, or add the folder to
   `CLAUDE_CODE_PLUGIN_DIRS` for a session the desktop app starts.
2. Open that session in the desktop app and run `/ui-ruler`.
3. Take a screenshot of the pane at 100% zoom. On a Retina screen one CSS pixel is two
   picture pixels.
4. Measure against what the pane says of itself: every square is 16px and the bar at the
   top is 100px. The space between two squares is a gap; the space around a square on its
   wash is a padding; a bordered Box with "no padding set" shows the padding the app adds.
5. Write the figures in `hooks/surface-metrics.ts`, set `status` to `measured` and name the
   screenshot's date and the app's version in `source`. Run the tests.

### Refreshing it from the app's code

The desktop app's web bundle is `ion-dist.asar` in its `Resources` folder. Extract it with
`npx @electron/asar extract`, search the scripts for `--cds-pad-md` to find the renderer,
and the stylesheet for `.cds-root` to find the tokens. The renderer is minified: search for
the prop names (`borderStyle`, `paddingX`) rather than function names.

## The preview

```
node tools/ui-preview/preview.mjs dispatch-panel tests/desktop-scenes.ts
```

This copies the mod to a temporary folder, adds a test that mounts each scene on the
desktop surface and prints its tree, runs `claude plugin test` on the copy, and writes
`tools/ui-preview/out/<mod>.html`: every scene in a dark and a light pane of the scene's
size. With a Chrome installed it also writes `<mod>.png`, which an agent can read.

A mod takes part by exporting `SCENES` from a file in its `tests/` folder: a list of
`{ name, columns, rows, build }`, where `build($, on)` sets up the world, mounts the pane
and returns it. `dispatch-panel/tests/desktop-scenes.ts` is the example. The layout tests
use the same scenes.

How faithful it is: the trees are the real ones, as the engine validated them, and the
Box, Text, Button and Svg rules are copied by hand from the app's renderer, so paddings,
gaps, nesting, alignment, corner radii and what truncates are close. Fonts are the
system's, colours are approximations of the app's themes, and the Markdown element is a
stand-in with paragraphs, lists and code spans only. Hover, focus and scrolling are not
shown. It is a check before the owner looks, not a replacement for looking.

## Seeing the real app

Tried from an agent's shell on macOS, read-only:

- `screencapture -l <window id>` fails with "could not create image from window", and the
  window list comes back without titles. Both mean the program that hosts the shell has no
  **Screen Recording** permission (System Settings, Privacy & Security, Screen & System
  Audio Recording). Granting it to that program lets `screencapture -x -o -l <id> out.png`
  work; the window ids come from `CGWindowListCopyWindowInfo`, filtered on the owner
  `Claude`. This is the owner's decision: it lets every command in that program see the
  screen.
- The app is an Electron app and was running without a remote debugging port. Starting it
  with `--remote-debugging-port` would allow reading the real DOM and computed styles, but
  it means restarting the owner's app with a flag, so it was not tried.
- A computer-use or browser tool was not available to the agent that wrote this.

Until one of these is in place, the owner's screenshot of the ruler pane is the
measurement.

## The structural rules, and their tests

`dispatch-panel/tests/tree-walk.ts` reads a mounted drawing as a tree; it knows nothing of
the panel and can be copied. `dispatch-panel/tests/desktop-layout.test.ts` holds the rules:

- every spacing value is one of the scale's (no stray number);
- no prop is one an older engine refuses;
- a Box with a border states its padding;
- a padded Box does not directly hold another padded Box, unless that one is a shape of
  its own (it has a border);
- every card has the same padding;
- every control is a plain Button;
- two states of one element (a tab, a card, a row; selected or not) differ in one colour
  prop and nothing else, so their size and corners cannot differ;
- the texts of one block start at one left edge, worked out in pixels from the table;
- the list is at least as tall as the pane, its cards take the room left, the footer is
  last.

## Before calling an interface change done

1. `claude plugin validate`, `claude plugin test` and `tsc -p` for the mod.
2. Run the tests on the oldest engine you have (`~/.local/share/claude/versions/<version>
   plugin test <mod>`): a prop a newer engine added is refused by an older one, tree and
   all.
3. Run the preview and look at the picture, dark and light, beside the design.
4. Check each new Box with a border sets its padding, and each new control is `plain`
   unless it stands on a row of its own.
5. Add the new state to the mod's scenes, so the structural tests and the preview cover it.
6. Say in the hand-over what was seen in the preview and what nobody has seen in the app.
