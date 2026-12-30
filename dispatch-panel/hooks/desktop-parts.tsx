import type { Dispatch, DetailsSection, DispatchStep, DispatchTab } from '../types'
import { DOT_SIZE, dotSvg } from './desktop-svg'
import { COLOR, COLUMNS, SPACE } from './desktop-theme'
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
}

/** The mark says nothing the row's own text does not, so a reader that cannot see it loses nothing. */
const DECORATIVE = ''

export const dot = ({ Svg }: Kit, row: Dispatch) => (
  <Svg source={dotSvg(activityTone(row), isShell(row), !isRunning(row))} alt={DECORATIVE} width={DOT_SIZE} height={DOT_SIZE} />
)

/** One step of a row's log: when it began, counted from the row's start, then what it was. */
export const stepLine = ({ Box, Text }: Kit, row: Dispatch, step: DispatchStep) => (
  <Box flexDirection="row" gap={SPACE[8]}>
    <Box minWidth={COLUMNS.clock} flexShrink={0}>
      <Text mono tabular size="footnote" color={COLOR.muted}>
        {formatClock(step.at - row.startedAt)}
      </Text>
    </Box>
    <Box flexShrink={1}>
      <Text mono size="footnote" color={COLOR.text}>
        {step.text}
      </Text>
    </Box>
  </Box>
)
