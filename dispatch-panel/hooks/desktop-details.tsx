import type { RenderElement } from 'claude-code'

import type { DetailsSection, Dispatch, FileTouch } from '../types'
import {
  briefPreview,
  chipsOf,
  doingNow,
  glanceSteps,
  isLongBrief,
  isShell,
  newestFirst,
  nowLabel,
  nowOf,
  pathOf,
  plural,
  shortOf,
  shortPath,
  stepCount,
  summaryOf,
  titleOf,
  tokensInside,
} from './desktop-model'
import { OPEN_DETAILS, detailsLabel, dot, indented, inset, marked, marker, nowColor, stepLine, textButton } from './desktop-parts'
import type { Handlers } from './desktop-parts'
import { TOKEN_CHART, tokenChartSvg } from './desktop-svg'
import { MAX_TOKEN_SAMPLES } from './record'
import { CARD, COLOR, COLUMNS, FLEXES, GAP, PAD, SHAPE } from './desktop-theme'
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
  /** True once the person asked for the whole of this row's brief; a long one opens cut short. */
  isBriefWhole: boolean
  /** The rows of what it started that the person opened in place, by row id. */
  startedOpen: Readonly<Record<string, boolean>>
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
const LAST_STEPS = 'Last steps'
const NO_TOKENS = 'No request has finished yet'
const TOKEN_CHART_ALT = 'Tokens used in each minute that had a request, oldest first'
const BRIEF_TOGGLE = { whole: 'Show less', cut: 'Show all' } as const

const mutedLine = ({ Text }: Kit, text: string) => (
  <Text size="footnote" color={COLOR.muted}>
    {text}
  </Text>
)

/**
 * A brief is written as markdown, so it is drawn as markdown. A long one opens as its
 * first lines with the way to the rest: it can fill the pane, and the sections under it
 * would start below the fold.
 */
const briefBody = (kit: Kit, model: DetailsModel, handlers: Handlers) => () => {
  const { Box, Text, Markdown } = kit
  const { row } = model
  if (isShell(row)) {
    return inset(
      kit,
      <Text mono size="footnote" color={COLOR.text}>
        {row.command ?? row.purpose}
      </Text>,
    )
  }
  const brief = row.brief ?? NO_BRIEF
  if (!isLongBrief(brief)) return inset(kit, <Markdown text={brief} />)
  const toggle = model.isBriefWhole ? BRIEF_TOGGLE.whole : BRIEF_TOGGLE.cut
  return (
    <Box flexDirection="column" gap={GAP[8]}>
      {inset(kit, <Markdown text={model.isBriefWhole ? brief : briefPreview(brief)} />)}
      <Box flexDirection="row">{textButton(kit, 'brief-whole', `${toggle} of the brief`, toggle, handlers.toggleBrief(row.id))}</Box>
    </Box>
  )
}

/** A label and, 4px under it, what it names: the pair reads as one block. */
const labelled = (kit: Kit, label: string, lines: RenderElement[]) => {
  const { Box } = kit
  return (
    <Box flexDirection="column" gap={GAP[4]}>
      {mutedLine(kit, label)}
      {lines}
    </Box>
  )
}

/**
 * What a started row shows once opened in place: enough to tell whether it needs a look,
 * without leaving the details of the row that started it. Everything else it keeps is one
 * press away, in its own details.
 */
const startedGlance = (kit: Kit, model: DetailsModel, handlers: Handlers, row: Dispatch): RenderElement[] => {
  const { Box, Text } = kit
  const steps = glanceSteps(row)
  const summary = summaryOf(
    row,
    model.inside.flatMap(inside => (inside.row.parentId === row.id ? [inside.row] : [])),
  )
  return [
    inset(
      kit,
      <Box flexDirection="column" gap={GAP[8]}>
        {labelled(kit, nowLabel(row), [<Text color={nowColor(row)}>{nowOf(row)}</Text>])}
        {labelled(kit, LAST_STEPS, steps.length === 0 ? [mutedLine(kit, NO_STEPS)] : steps.map(step => stepLine(kit, row, step)))}
        {summary !== '' && mutedLine(kit, summary)}
      </Box>,
    ),
    <Box flexDirection="row">
      {textButton(kit, `started-details-${row.id}`, detailsLabel(row), OPEN_DETAILS, handlers.openDetails(row.id))}
    </Box>,
  ]
}

/**
 * A row of what the shown row started. Its Box is the same closed and open, so opening it
 * changes what it holds and nothing of its shape.
 */
const startedRow = (kit: Kit, model: DetailsModel, handlers: Handlers, { row, depth }: Descendant) => {
  const { Box, Text, Button } = kit
  const title = titleOf(row)
  const isOpen = model.startedOpen[row.id] === true
  const toggle = handlers.toggleStarted(row.id)
  const header = (
    <Box flexDirection="row" alignItems="center" gap={GAP[8]}>
      <Box flexDirection="row" {...FLEXES}>
        <Button key={`started-${row.id}`} plain label={title} onPress={toggle} />
      </Box>
      <Box flexShrink={0}>
        <Text size="footnote" tabular color={COLOR.muted}>
          {shortOf(row, model.at)}
        </Text>
      </Box>
      {marker(kit, `started-mark-${row.id}`, `${isOpen ? 'Collapse' : 'Expand'} ${title}`, isOpen, toggle)}
    </Box>
  )
  return indented(
    kit,
    depth,
    <Box key={row.id} flexDirection="column" padding={PAD[8]} {...SHAPE} backgroundColor={COLOR.fill}>
      {marked(kit, row, [header, ...(isOpen ? startedGlance(kit, model, handlers, row) : [])], GAP[8])}
    </Box>,
  )
}

const startedBody = (kit: Kit, model: DetailsModel, handlers: Handlers) => () => {
  const { Box } = kit
  if (model.inside.length === 0) return inset(kit, mutedLine(kit, 'Nothing yet'))
  return (
    <Box flexDirection="column" gap={GAP[4]}>
      {model.inside.map(inside => startedRow(kit, model, handlers, inside))}
    </Box>
  )
}

const activityBody = (kit: Kit, row: Dispatch) => () => {
  const { Box } = kit
  const dropped = row.droppedSteps ?? 0
  const steps = newestFirst(row.steps)
  return inset(
    kit,
    <Box flexDirection="column" gap={GAP[4]}>
      {steps.length === 0 && mutedLine(kit, NO_STEPS)}
      {steps.map(step => stepLine(kit, row, step))}
      {dropped > 0 && mutedLine(kit, `${plural(dropped, 'earlier step')} not kept`)}
    </Box>,
  )
}

const fileLine = ({ Box, Text }: Kit, file: FileTouch) => (
  <Box flexDirection="row" gap={GAP[8]}>
    <Box minWidth={COLUMNS.fileKind} flexShrink={0}>
      <Text mono size="footnote" color={COLOR.muted}>
        {file.kind}
      </Text>
    </Box>
    <Box flexShrink={1} minWidth={0}>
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
  return inset(
    kit,
    <Box flexDirection="column" gap={GAP[4]}>
      {files.length === 0 && mutedLine(kit, NO_FILES)}
      {files.map(file => fileLine(kit, file))}
      {dropped > 0 && mutedLine(kit, `${plural(dropped, 'earlier file')} not kept`)}
    </Box>,
  )
}

const tokenLine = ({ Box, Text }: Kit, name: string, tokens: number) => (
  <Box flexDirection="row" justifyContent="space-between" gap={GAP[8]}>
    <Text size="footnote" color={COLOR.muted}>
      {name}
    </Text>
    <Text size="footnote" tabular color={COLOR.text}>
      {formatCount(tokens)}
    </Text>
  </Box>
)

/** The chart's box is reserved at one height, so nothing under it moves while its picture is redrawn. */
const tokenChart = (kit: Kit, row: Dispatch) => {
  const { Svg } = kit
  const values = (row.tokenSamples ?? []).map(sample => sample.tokens)
  if (values.length === 0) return mutedLine(kit, NO_TOKENS)
  return <Svg source={tokenChartSvg(values, MAX_TOKEN_SAMPLES)} alt={TOKEN_CHART_ALT} height={TOKEN_CHART.height} />
}

const tokensBody = (kit: Kit, model: DetailsModel) => () => {
  const { Box } = kit
  const { row } = model
  return inset(
    kit,
    <Box flexDirection="column" gap={GAP[8]}>
      <Box flexDirection="row">{tokenChart(kit, row)}</Box>
      <Box flexDirection="column" gap={GAP[4]}>
        {tokenLine(kit, 'Input, all requests added up', row.inputTokens ?? 0)}
        {tokenLine(kit, 'Output', row.outputTokens ?? 0)}
        {model.isMaster && tokenLine(kit, 'Used by everything it started', tokensInside(model.inside))}
      </Box>
    </Box>,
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
  if (isShell(row)) return [{ key: 'brief', title: 'The command it runs', count: '', body: briefBody(kit, model, handlers) }, activity]
  const started: Section = {
    key: 'started',
    title: 'Agents and shells it started',
    count: `${inside.length}`,
    body: startedBody(kit, model, handlers),
  }
  return [
    { key: 'brief', title: 'The brief it was given', count: '', body: briefBody(kit, model, handlers) },
    ...(model.isMaster || inside.length > 0 ? [started] : []),
    activity,
    { key: 'files', title: 'Files touched', count: `${(row.files?.length ?? 0) + (row.droppedFiles ?? 0)}`, body: filesBody(kit, row) },
    { key: 'tokens', title: 'Tokens', count: `${formatCount(row.inputTokens ?? 0)} in`, body: tokensBody(kit, model) },
  ]
}

/**
 * A section's header and, while it is open, its body, the card's own padding apart: no
 * line can be drawn between them, so the space that surrounds the card also divides it.
 */
const sectionCard = (kit: Kit, model: DetailsModel, handlers: Handlers, section: Section) => {
  const { Box, Text, Button } = kit
  const isOpen = model.sections[section.key]
  return (
    <Box {...CARD} gap={GAP[12]}>
      <Box flexDirection="row" alignItems="center" gap={GAP[8]}>
        <Box flexDirection="row" {...FLEXES}>
          <Button key={`section-${section.key}`} plain label={section.title} onPress={handlers.toggleSection(section.key)}>
            <Text weight="medium">{section.title}</Text>
          </Button>
        </Box>
        {section.count !== '' && mutedLine(kit, section.count)}
        {marker(kit, `mark-${section.key}`, `${isOpen ? 'Collapse' : 'Expand'} ${section.title}`, isOpen, handlers.toggleSection(section.key))}
      </Box>
      {isOpen && section.body()}
    </Box>
  )
}

const chip = ({ Box, Text }: Kit, text: string) => (
  <Box {...SHAPE} backgroundColor={COLOR.fill} paddingY={PAD[4]} paddingX={PAD[8]}>
    <Text size="footnote" color={COLOR.text}>
      {text}
    </Text>
  </Box>
)

const detailsHeader = (kit: Kit, model: DetailsModel, handlers: Handlers) => {
  const { Box, Text } = kit
  const { row } = model
  return (
    <Box flexDirection="column" gap={GAP[12]} flexShrink={0}>
      <Box flexDirection="row" alignItems="center" gap={GAP[8]}>
        <Box flexDirection="row" {...FLEXES}>
          {mutedLine(kit, pathOf(row, model.rows))}
        </Box>
        {textButton(kit, 'close-details', model.closeLabel, model.closeLabel, handlers.closeDetails)}
      </Box>
      <Box flexDirection="row" alignItems="center" gap={GAP[8]}>
        {dot(kit, row)}
        <Box flexDirection="row" {...FLEXES}>
          <Text size="title" weight="medium">
            {titleOf(row)}
          </Text>
        </Box>
      </Box>
      <Box flexDirection="row" flexWrap="wrap" gap={GAP[8]}>
        {chipsOf(row, model.at).map(text => chip(kit, text))}
      </Box>
    </Box>
  )
}

const doingNowCard = (kit: Kit, row: Dispatch) => {
  const { Box, Text } = kit
  return (
    <Box {...CARD}>
      {inset(
        kit,
        <Box flexDirection="column" gap={GAP[4]}>
          <Text size="footnote" color={COLOR.muted}>
            Doing now
          </Text>
          <Text color={nowColor(row)}>{doingNow(row)}</Text>
        </Box>,
      )}
    </Box>
  )
}

/** The details of one row, as one region with a 16px edge. */
export const drawDetails = (kit: Kit, model: DetailsModel, handlers: Handlers) => {
  const { Box } = kit
  return (
    <Box flexDirection="column" gap={GAP[16]} padding={PAD[16]} {...FLEXES}>
      {detailsHeader(kit, model, handlers)}
      <Box flexDirection="column" gap={GAP[8]}>
        {doingNowCard(kit, model.row)}
        {sectionsOf(kit, model, handlers).map(section => sectionCard(kit, model, handlers, section))}
      </Box>
    </Box>
  )
}
