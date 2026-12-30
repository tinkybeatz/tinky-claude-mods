import type { ElementTable, Space } from 'claude-code'

/**
 * The measures and colours of the layout drawn with pixels. A graphical surface takes no
 * pixel spacing: a number is character cells, and a step name is sized by the surface's
 * own scale. Every gap, padding and margin of the layout goes through `SPACE`, keyed by
 * the design's pixel value, so the two can be checked against each other in one place.
 */
export const SPACE = { 4: 'xs', 8: 'sm', 12: 'md', 16: 'lg', 24: 'xl' } as const satisfies Record<number, Space>

/** The design insets the Details control 14px from the card's top; the scale's nearest step is 12. */
export const DETAILS_INSET = SPACE[12]

/**
 * Text colours are theme keys, so they follow the person's theme. Lines and tinted fills
 * have no theme key and no call says whether the theme is light or dark, so they are one
 * translucent mid-grey that reads on both.
 */
export const COLOR = {
  text: 'text',
  muted: 'inactive',
  accent: 'claude',
  error: 'error',
  line: '#8C8A8233',
  lineStrong: '#8C8A8266',
  fill: '#8C8A821F',
} as const

/** A theme key means nothing inside an SVG document, so drawings carry these values. */
export const SVG_COLOR = { accent: '#D97757', neutral: '#8C8A82', error: '#D4483B' } as const

export const BORDER = 'round'

export const CHEVRON = { open: '▾', closed: '▸' } as const
export const chevronOf = (isOpen: boolean) => (isOpen ? CHEVRON.open : CHEVRON.closed)

/** Widths in character cells, for columns of figures that must line up down a list. */
export const COLUMNS = { duration: 6, clock: 5, limitName: 12, fileKind: 4 } as const

/** The elements the layout draws with: the ones every engine version this mod meets has on each graphical surface. */
export type Kit = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg'>
