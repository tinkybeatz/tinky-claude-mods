import type { RenderElement } from 'claude-code'

import type { Dispatch, DetailsSection, DispatchStep, DispatchTab } from '../types'
import { DOT_SIZE, dotSvg } from './desktop-svg'
import { BUTTON_INSET, COLOR, COLUMNS, FLEXES, GAP, markerOf } from './desktop-theme'
import type { Kit } from './desktop-theme'
import { formatClock } from './format'
import { activityTone } from './kinds'
import { isShell } from './desktop-model'
import { isRunning } from './state'

/** The pieces the list and the details pane both draw, and what a press on either can do. */

/** Each makes the handler of one control; the state and the host stay with the module that owns them. */
export type Handlers = {
  showTab: (tab: DispatchTab) => () => unknown
  clear: () => unknown
  toggle: (id: string) => () => unknown
  openDetails: (id: string) => () => unknown
  closeDetails: () => unknown
  toggleSection: (section: DetailsSection) => () => unknown
  toggleBrief: (id: string) => () => unknown
}

/** The mark says nothing the row's own text does not, so a reader that cannot see it loses nothing. */
const DECORATIVE = ''

export const dot = ({ Svg }: Kit, row: Dispatch) => (
  <Svg source={dotSvg(activityTone(row), isShell(row), !isRunning(row))} alt={DECORATIVE} width={DOT_SIZE} height={DOT_SIZE} />
)

/**
 * A row's mark and, beside it, everything the row says, in one column. The mark sits in a
 * Box one text line tall, so it is centred on the title's line however many lines follow,
 * and every line of the column starts at one edge.
 */
export const marked = (kit: Kit, row: Dispatch, lines: RenderElement[]) => {
  const { Box } = kit
  return (
    <Box flexDirection="row" alignItems="flex-start" gap={GAP[8]}>
      <Box height={1} alignItems="center" flexShrink={0}>
        {dot(kit, row)}
      </Box>
      <Box flexDirection="column" gap={GAP[4]} {...FLEXES}>
        {lines}
      </Box>
    </Box>
  )
}

/** Text that starts where a plain Button's label starts, for a line set under one. */
export const inset = ({ Box }: Kit, child: RenderElement) => (
  <Box flexDirection="column" paddingLeft={BUTTON_INSET}>
    {child}
  </Box>
)

/**
 * A control that reads as text. Every control of the layout is a plain Button: one text
 * line tall, where any other Button is a taller control that breaks the line it sits on.
 */
export const textButton = ({ Button, Text }: Kit, key: string, label: string, text: string, onPress: () => unknown) => (
  <Button key={key} plain dimColor label={label} onPress={onPress}>
    <Text size="footnote">{text}</Text>
  </Button>
)

/**
 * The mark of a header that opens and closes, in a slot of one width so nothing beside it
 * moves when it flips. It is a control of its own, doing what the header's title does: a
 * person presses the mark at least as readily as the title.
 */
export const marker = ({ Box, Text, Button }: Kit, key: string, label: string, isOpen: boolean, onPress: () => unknown) => (
  <Box minWidth={COLUMNS.marker} justifyContent="center" flexShrink={0}>
    <Button key={key} plain label={label} onPress={onPress}>
      <Text color={COLOR.muted}>{markerOf(isOpen)}</Text>
    </Button>
  </Box>
)

/** One step of a row's log: when it began, counted from the row's start, then what it was. */
export const stepLine = ({ Box, Text }: Kit, row: Dispatch, step: DispatchStep) => (
  <Box flexDirection="row" gap={GAP[8]}>
    <Box minWidth={COLUMNS.clock} flexShrink={0}>
      <Text mono tabular size="footnote" color={COLOR.muted}>
        {formatClock(step.at - row.startedAt)}
      </Text>
    </Box>
    <Box flexShrink={1} minWidth={0}>
      <Text mono size="footnote" color={COLOR.text}>
        {step.text}
      </Text>
    </Box>
  </Box>
)
