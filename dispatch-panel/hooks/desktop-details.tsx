import type { RenderElement } from 'claude-code'

import type { DetailsSection, Dispatch, FileTouch } from '../types'
import {
  chipsOf,
  doingNow,
  hasFailed,
  isShell,
  newestFirst,
  pathOf,
  plural,
  shortPath,
  stepCount,
  titleOf,
  tokensInside,
} from './desktop-model'
import { dot, stepLine } from './desktop-parts'
import type { Handlers } from './desktop-parts'
import { TOKEN_CHART, tokenChartSvg, tokenChartWidth } from './desktop-svg'
import { BORDER, COLOR, COLUMNS, SPACE, chevronOf } from './desktop-theme'
import type { Kit } from './desktop-theme'
import { formatCount } from './format'
import type { Descendant } from './tree'

/** The details pane of the graphical layout: everything the panel keeps about one row. Pure. */

export type DetailsModel = {
  row: Dispatch
  /** Every tracked row, to name the rows that led to this one. */
  rows: readonly Dispatch[]
  at: number
  /** True for a top-level row, which answers for everything started under it. */
  isMaster: boolean
  /** Everything the row started, at any depth. */
  inside: readonly Descendant[]
  sections: Readonly<Record<DetailsSection, boolean>>
  /** `Close` beside the list; `Back` when the details took the list's place. */
  closeLabel: string
}

type Section = {
  key: DetailsSection
  title: string
  count: string
  /** Built only while the section is open. */
  body: () => RenderElement
}

const NO_FILES = 'No files read or changed'
const NO_STEPS = 'Nothing logged yet'
const NO_BRIEF = 'No brief was recorded'
const NO_TOKENS = 'No request has finished yet'
const TOKEN_CHART_ALT = 'Tokens used in each minute that had a request, oldest first'

const mutedLine = ({ Text }: Kit, text: string) => (
  <Text size="footnote" color={COLOR.muted}>
    {text}
  </Text>
)

const briefBody = ({ Text }: Kit, row: Dispatch) => () =>
  isShell(row) ? (
    <Text mono size="footnote" color={COLOR.text}>
      {row.command ?? row.purpose}
    </Text>
  ) : (
    <Text color={COLOR.text}>{row.brief ?? NO_BRIEF}</Text>
  )

const startedRow = (kit: Kit, handlers: Handlers, row: Dispatch) => {
  const { Box, Button } = kit
  return (
    <Box key={row.id} flexDirection="row" alignItems="center" gap={SPACE[8]} padding={SPACE[8]} backgroundColor={COLOR.fill}>
      {dot(kit, row)}
      <Box flexGrow={1} flexShrink={1}>
        <Button key={`started-${row.id}`} plain label={titleOf(row)} onPress={handlers.openDetails(row.id)} />
      </Box>
      <Box flexShrink={0}>{mutedLine(kit, doingNow(row))}</Box>
    </Box>
  )
}

const startedBody = (kit: Kit, model: DetailsModel, handlers: Handlers) => () => {
  const { Box } = kit
  if (model.inside.length === 0) return mutedLine(kit, 'Nothing yet')
  return (
    <Box flexDirection="column" gap={SPACE[4]}>
      {model.inside.map(({ row }) => startedRow(kit, handlers, row))}
    </Box>
  )
}

const activityBody = (kit: Kit, row: Dispatch) => () => {
  const { Box } = kit
  const dropped = row.droppedSteps ?? 0
  const steps = newestFirst(row.steps)
  return (
    <Box flexDirection="column" gap={SPACE[4]}>
      {steps.length === 0 && mutedLine(kit, NO_STEPS)}
      {steps.map(step => stepLine(kit, row, step))}
      {dropped > 0 && mutedLine(kit, `${plural(dropped, 'earlier step')} not kept`)}
    </Box>
  )
}

const fileLine = ({ Box, Text }: Kit, file: FileTouch) => (
  <Box flexDirection="row" gap={SPACE[8]}>
    <Box minWidth={COLUMNS.fileKind} flexShrink={0}>
      <Text mono size="footnote" color={COLOR.muted}>
        {file.kind}
      </Text>
    </Box>
    <Box flexShrink={1}>
      <Text mono size="footnote" color={COLOR.text}>
        {shortPath(file.path)}
      </Text>
    </Box>
  </Box>
)

const filesBody = (kit: Kit, row: Dispatch) => () => {
  const { Box } = kit
  const files = row.files ?? []
  const dropped = row.droppedFiles ?? 0
  return (
    <Box flexDirection="column" gap={SPACE[4]}>
      {files.length === 0 && mutedLine(kit, NO_FILES)}
      {files.map(file => fileLine(kit, file))}
      {dropped > 0 && mutedLine(kit, `${plural(dropped, 'earlier file')} not kept`)}
    </Box>
  )
}

const tokenLine = ({ Box, Text }: Kit, name: string, tokens: number) => (
  <Box flexDirection="row" justifyContent="space-between" gap={SPACE[8]}>
    <Text size="footnote" color={COLOR.muted}>
      {name}
    </Text>
    <Text size="footnote" tabular color={COLOR.text}>
      {formatCount(tokens)}
    </Text>
  </Box>
)

const tokenChart = (kit: Kit, row: Dispatch) => {
  const { Svg } = kit
  const values = (row.tokenSamples ?? []).map(sample => sample.tokens)
  if (values.length === 0) return mutedLine(kit, NO_TOKENS)
  return <Svg source={tokenChartSvg(values)} alt={TOKEN_CHART_ALT} width={tokenChartWidth(values.length)} height={TOKEN_CHART.height} />
}

const tokensBody = (kit: Kit, model: DetailsModel) => () => {
  const { Box } = kit
  const { row } = model
  return (
    <Box flexDirection="column" gap={SPACE[8]}>
      <Box flexDirection="row">{tokenChart(kit, row)}</Box>
      <Box flexDirection="column" gap={SPACE[4]}>
        {tokenLine(kit, 'Input, all requests added up', row.inputTokens ?? 0)}
        {tokenLine(kit, 'Output', row.outputTokens ?? 0)}
        {model.isMaster && tokenLine(kit, 'Used by everything it started', tokensInside(model.inside))}
      </Box>
    </Box>
  )
}

/**
 * The sections a row has. A shell was given a command, not a brief, and has no files or
 * tokens of its own; what a row started is listed for a top-level row always, and for any
 * other agent once it started something.
 */
const sectionsOf = (kit: Kit, model: DetailsModel, handlers: Handlers): Section[] => {
  const { row, inside } = model
  const activity: Section = { key: 'activity', title: 'Activity', count: plural(stepCount(row), 'step'), body: activityBody(kit, row) }
  if (isShell(row)) return [{ key: 'brief', title: 'The command it runs', count: '', body: briefBody(kit, row) }, activity]
  const started: Section = {
    key: 'started',
    title: 'Agents and shells it started',
    count: `${inside.length}`,
    body: startedBody(kit, model, handlers),
  }
  return [
    { key: 'brief', title: 'The brief it was given', count: '', body: briefBody(kit, row) },
    ...(model.isMaster || inside.length > 0 ? [started] : []),
    activity,
    { key: 'files', title: 'Files touched', count: `${(row.files?.length ?? 0) + (row.droppedFiles ?? 0)}`, body: filesBody(kit, row) },
    { key: 'tokens', title: 'Tokens', count: `${formatCount(row.inputTokens ?? 0)} in`, body: tokensBody(kit, model) },
  ]
}

const sectionCard = (kit: Kit, model: DetailsModel, handlers: Handlers, section: Section) => {
  const { Box, Text, Button } = kit
  const isOpen = model.sections[section.key]
  return (
    <Box flexDirection="column" borderStyle={BORDER} borderColor={COLOR.line}>
      <Box flexDirection="row" alignItems="center" gap={SPACE[8]} padding={SPACE[12]}>
        <Box flexGrow={1} flexShrink={1}>
          <Button key={`section-${section.key}`} plain label={section.title} onPress={handlers.toggleSection(section.key)}>
            <Text weight="medium">{section.title}</Text>
          </Button>
        </Box>
        {section.count !== '' && mutedLine(kit, section.count)}
        {mutedLine(kit, chevronOf(isOpen))}
      </Box>
      {isOpen && (
        <Box flexDirection="column" gap={SPACE[8]} padding={SPACE[12]}>
          {section.body()}
        </Box>
      )}
    </Box>
  )
}

const chip = ({ Box, Text }: Kit, text: string) => (
  <Box backgroundColor={COLOR.fill} paddingY={SPACE[4]} paddingX={SPACE[8]}>
    <Text size="footnote" color={COLOR.text}>
      {text}
    </Text>
  </Box>
)

const detailsHeader = (kit: Kit, model: DetailsModel, handlers: Handlers) => {
  const { Box, Text, Button } = kit
  const { row } = model
  return (
    <Box flexDirection="column" gap={SPACE[12]}>
      <Box flexDirection="row" alignItems="center" gap={SPACE[8]}>
        <Box flexGrow={1} flexShrink={1}>{mutedLine(kit, pathOf(row, model.rows))}</Box>
        <Box flexShrink={0}>
          <Button key="close-details" label={model.closeLabel} onPress={handlers.closeDetails}>
            <Text size="footnote">{model.closeLabel}</Text>
          </Button>
        </Box>
      </Box>
      <Box flexDirection="row" alignItems="center" gap={SPACE[8]}>
        {dot(kit, row)}
        <Box flexGrow={1} flexShrink={1}>
          <Text size="heading" weight="medium">
            {titleOf(row)}
          </Text>
        </Box>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" gap={SPACE[8]}>
        {chipsOf(row, model.at).map(text => chip(kit, text))}
      </Box>
    </Box>
  )
}

const doingNowCard = ({ Box, Text }: Kit, row: Dispatch) => (
  <Box flexDirection="column" gap={SPACE[4]} padding={SPACE[12]} borderStyle={BORDER} borderColor={COLOR.line}>
    <Text size="footnote" color={COLOR.muted}>
      Doing now
    </Text>
    <Text color={hasFailed(row) ? COLOR.error : COLOR.text}>{doingNow(row)}</Text>
  </Box>
)

/** The details of one row, as one region with a 16px edge. */
export const drawDetails = (kit: Kit, model: DetailsModel, handlers: Handlers) => {
  const { Box } = kit
  return (
    <Box
      flexDirection="column"
      flexGrow={1}
      flexShrink={1}
      gap={SPACE[16]}
      padding={SPACE[16]}
    >
      {detailsHeader(kit, model, handlers)}
      <Box flexDirection="column" gap={SPACE[8]}>
        {doingNowCard(kit, model.row)}
        {sectionsOf(kit, model, handlers).map(section => sectionCard(kit, model, handlers, section))}
      </Box>
    </Box>
  )
}
