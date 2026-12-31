import type { ElementTable, Space } from 'claude-code'

import { STEPS, SURFACE_METRICS } from './surface-metrics'
import type { Step } from './surface-metrics'

/**
 * The measures and colours of the layout drawn with pixels. A graphical surface takes no
 * pixel spacing: a step name is sized by the surface's own scale, and a number is a share
 * of a text line. The desktop sizes a step differently as a gap and as a padding (`lg` is
 * 28px between children and 16px inside a Box), so the design's pixel values are looked up
 * in the measured table, once for each use.
 */
const { desktop } = SURFACE_METRICS

/**
 * The step the desktop draws at exactly `px`. A value with no step (the scale's smallest
 * gap is 8px) is a number: a share of the row unit, exact down a column and a pixel or so
 * short across a row.
 */
export const spaceFor = (scale: Readonly<Record<Step, number>>, px: number): Space =>
  STEPS.find(step => scale[step] === px) ?? px / desktop.rowPx

/** Space between children, by the design's pixel value. */
export const GAP = {
  4: spaceFor(desktop.gap, 4),
  8: spaceFor(desktop.gap, 8),
  12: spaceFor(desktop.gap, 12),
  16: spaceFor(desktop.gap, 16),
} as const

/** Space inside a Box, by the design's pixel value. */
export const PAD = {
  4: spaceFor(desktop.pad, 4),
  8: spaceFor(desktop.pad, 8),
  12: spaceFor(desktop.pad, 12),
  16: spaceFor(desktop.pad, 16),
} as const

/**
 * A plain Button insets its label by this much on each side and nothing can remove it, so
 * text meant to start under a Button's label is inset by the same step.
 */
export const BUTTON_INSET = spaceFor(desktop.pad, desktop.button.plainPaddingX)

/**
 * Text and accent colours are theme keys, so they follow the person's theme, and a card's
 * line is the surface's own border colour, drawn when a border names none. A tinted fill
 * has no theme key and no call says whether the theme is light or dark, so it is one
 * translucent mid-grey that reads on both.
 */
export const COLOR = {
  text: 'text',
  muted: 'inactive',
  accent: 'claude',
  error: 'error',
  fill: '#8C8A821F',
  clear: '#00000000',
} as const

/** A theme key means nothing inside an SVG document, so drawings carry these values. */
export const SVG_COLOR = { accent: '#D97757', neutral: '#8C8A82', error: '#D4483B' } as const

/**
 * A card: the one Box kind with a visible line. A Box with a border and no padding of its
 * own is given one by the desktop, so a card always states its padding, and nothing
 * inside it adds another around the same content.
 */
export const CARD = { flexDirection: 'column', borderStyle: 'round', padding: PAD[12] } as const

/**
 * A rounded shape with no line: a selected tab or row, a chip. Only a border rounds a
 * Box's corners, so the shape has one in a colour that does not show, in every state, and
 * a state changes the fill alone: the corners and the size cannot differ between states.
 */
export const SHAPE = { borderStyle: 'single', borderColor: COLOR.clear } as const

/** Takes the room its siblings leave, and gives room back before pushing them out of the row. */
export const FLEXES = { flexGrow: 1, flexShrink: 1, minWidth: 0 } as const

/** The mark of a header that opens and closes: a glyph every face draws at the text's own size. */
export const MARKER = { open: '−', closed: '+' } as const
export const markerOf = (isOpen: boolean) => (isOpen ? MARKER.open : MARKER.closed)

/** Widths in character cells, for columns that must line up down a list. */
export const COLUMNS = { duration: 6, clock: 5, limitName: 10, limitFigure: 10, fileKind: 4, marker: 2 } as const

/** The elements the layout draws with: the ones every engine version this mod meets has on each graphical surface. */
export type Kit = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg' | 'Markdown'>
