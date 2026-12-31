import type { RenderElement } from 'claude-code'

import type { Dispatch, DispatchTab, UsageLimit } from '../types'
import { doingNow, drawerSteps, durationOf, glanceOf, hasFailed, metaOf, tagOf, titleOf } from './desktop-model'
import type { Masters } from './desktop-model'
import { inset, marked, marker, stepLine, textButton } from './desktop-parts'
import type { Handlers } from './desktop-parts'
import { LIMIT_BAR, limitBarSvg } from './desktop-svg'
import { CARD, COLOR, COLUMNS, FLEXES, GAP, PAD, SHAPE } from './desktop-theme'
import type { Kit } from './desktop-theme'
import { formatUntil } from './format'
import { limitName } from './state'
import { descendantsOf } from './tree'
import type { Descendant } from './tree'

/** The list of the graphical layout: its header, one card per top-level row, and the usage footer. Pure. */

export type ListView = {
  masters: Masters
  at: number
  tab: DispatchTab
  limits: readonly UsageLimit[]
  /** The cards and rows the person opened, by row id. */
  expanded: Readonly<Record<string, boolean>>
  /** The row whose details are open; empty when none is. */
  detailsId: string
  /** The list's width in cells when it shares the pane with the details; absent, it takes the pane. */
  columns?: number
  /** The pane's height in text lines when the list has it to itself; absent, the list is as tall as what it holds. */
  rows?: number
}

const EMPTY_TEXT: Readonly<Record<DispatchTab, string>> = { active: 'Nothing running.', finished: 'Nothing finished yet.' }
const TAB_LABEL: Readonly<Record<DispatchTab, string>> = { active: 'Active', finished: 'Finished' }
const TABS = ['active', 'finished'] as const
const NOTHING_INSIDE = 'It started no agents or shells.'
const OPEN_DETAILS = 'Open full details'
const DETAILS = 'Details'

const nowColor = (row: Dispatch) => (hasFailed(row) ? COLOR.error : COLOR.text)

const detailsLabel = (row: Dispatch) => `${OPEN_DETAILS} of ${titleOf(row)}`

/** What a row of the tree shows once opened: what it is doing, its last steps, and the way to its details. */
const drawer = (kit: Kit, handlers: Handlers, row: Dispatch): RenderElement[] => {
  const { Box, Text } = kit
  const steps = drawerSteps(row)
  return [
    inset(
      kit,
      <Box flexDirection="column" gap={GAP[8]}>
        <Text color={nowColor(row)}>{doingNow(row)}</Text>
        {steps.length > 0 && (
          <Box flexDirection="column" gap={GAP[4]}>
            {steps.map(step => stepLine(kit, row, step))}
          </Box>
        )}
      </Box>,
    ),
    <Box flexDirection="row">{textButton(kit, `details-${row.id}`, detailsLabel(row), OPEN_DETAILS, handlers.openDetails(row.id))}</Box>,
  ]
}

const treeLine = (kit: Kit, view: ListView, handlers: Handlers, row: Dispatch) => {
  const { Box, Text, Button } = kit
  const tag = tagOf(row)
  return (
    <Box flexDirection="row" alignItems="center" gap={GAP[8]}>
      <Box flexDirection="row" {...FLEXES}>
        <Button key={`toggle-${row.id}`} plain label={titleOf(row)} onPress={handlers.toggle(row.id)} />
      </Box>
      {tag !== undefined && (
        <Box flexShrink={0}>
          <Text size="footnote" color={COLOR.muted}>
            {tag}
          </Text>
        </Box>
      )}
      <Box minWidth={COLUMNS.duration} flexShrink={0} justifyContent="flex-end">
        <Text size="footnote" tabular color={COLOR.muted}>
          {durationOf(row, view.at)}
        </Text>
      </Box>
    </Box>
  )
}

/** One level of the tree is 16px; a spacing step takes no multiple, so a deeper row is nested once per level. */
const indented = (kit: Kit, depth: number, child: RenderElement): RenderElement => {
  if (depth <= 0) return child
  const { Box } = kit
  return (
    <Box flexDirection="column" paddingLeft={PAD[16]}>
      {indented(kit, depth - 1, child)}
    </Box>
  )
}

const treeRow = (kit: Kit, view: ListView, handlers: Handlers, { row, depth }: Descendant) => {
  const { Box } = kit
  const isOpen = view.expanded[row.id] === true
  return indented(
    kit,
    depth,
    <Box key={row.id} flexDirection="column" padding={PAD[8]} {...SHAPE} {...(view.detailsId === row.id ? { backgroundColor: COLOR.fill } : {})}>
      {marked(kit, row, [treeLine(kit, view, handlers, row), ...(isOpen ? drawer(kit, handlers, row) : [])])}
    </Box>,
  )
}

const cardInside = (kit: Kit, view: ListView, handlers: Handlers, inside: readonly Descendant[]) => {
  const { Box, Text } = kit
  if (inside.length === 0) {
    return (
      <Text size="footnote" color={COLOR.muted}>
        {NOTHING_INSIDE}
      </Text>
    )
  }
  return (
    <Box flexDirection="column" gap={GAP[4]}>
      {inside.map(descendant => treeRow(kit, view, handlers, descendant))}
    </Box>
  )
}

const cardHeader = (kit: Kit, view: ListView, handlers: Handlers, row: Dispatch, insideCount: number) => {
  const { Box, Text, Button } = kit
  const title = titleOf(row)
  return marked(kit, row, [
    <Box flexDirection="row" alignItems="center" gap={GAP[8]}>
      <Box flexDirection="row" {...FLEXES}>
        <Button key={`toggle-${row.id}`} plain label={title} onPress={handlers.toggle(row.id)}>
          <Text weight="medium">{title}</Text>
        </Button>
      </Box>
      {textButton(kit, `details-${row.id}`, detailsLabel(row), DETAILS, handlers.openDetails(row.id))}
      {marker(kit, `mark-${row.id}`, `${view.expanded[row.id] === true ? 'Collapse' : 'Expand'} ${title}`, view.expanded[row.id] === true, handlers.toggle(row.id))}
    </Box>,
    inset(
      kit,
      <Text size="footnote" color={nowColor(row)}>
        {doingNow(row)}
      </Text>,
    ),
    inset(
      kit,
      <Text size="footnote" color={COLOR.muted}>
        {metaOf(row, view.at, insideCount)}
      </Text>,
    ),
  ])
}

const masterCard = (kit: Kit, view: ListView, handlers: Handlers, row: Dispatch) => {
  const { Box } = kit
  const inside = descendantsOf(view.masters.tree, row.id)
  return (
    <Box key={row.id} {...CARD} gap={GAP[12]} {...(view.detailsId === row.id ? { borderColor: COLOR.accent } : {})}>
      {cardHeader(kit, view, handlers, row, inside.length)}
      {view.expanded[row.id] === true && cardInside(kit, view, handlers, inside)}
    </Box>
  )
}

/**
 * A tab is a plain Button in a shape of its own. The Button rounds its own corners under
 * the pointer and the focus; the shape around it carries the selected fill, rounded the
 * same way, and is there in both states so the two tabs are one size.
 */
const tabButton = (kit: Kit, view: ListView, handlers: Handlers, tab: DispatchTab) => {
  const { Box, Text, Button } = kit
  const isShown = view.tab === tab
  return (
    <Box {...SHAPE} padding={0} {...(isShown ? { backgroundColor: COLOR.fill } : {})}>
      <Button key={`tab-${tab}`} plain label={TAB_LABEL[tab]} onPress={handlers.showTab(tab)}>
        <Text weight={isShown ? 'medium' : 'regular'} color={isShown ? COLOR.text : COLOR.muted}>
          {TAB_LABEL[tab]}
        </Text>
      </Button>
    </Box>
  )
}

const listHeader = (kit: Kit, view: ListView, handlers: Handlers) => {
  const { Box, Text, Button } = kit
  const canClear = view.tab === 'finished' && view.masters.finished.length > 0
  return (
    <Box flexDirection="column" gap={GAP[12]} flexShrink={0}>
      <Box flexDirection="row" alignItems="center" gap={GAP[8]}>
        <Box flexDirection="row" {...FLEXES}>
          <Text weight="medium">Dispatches</Text>
        </Box>
        <Text size="footnote" color={COLOR.muted}>
          {glanceOf(view.masters)}
        </Text>
      </Box>
      {/* The two tabs sit 4px apart: they read as one switch, not as two controls. */}
      <Box flexDirection="row" alignItems="center" gap={GAP[4]}>
        {TABS.map(tab => tabButton(kit, view, handlers, tab))}
        <Box flexGrow={1} />
        {canClear && (
          <Button key="clear" plain dimColor label="clear" onPress={handlers.clear} />
        )}
      </Box>
    </Box>
  )
}

const limitFigure = (limit: UsageLimit, at: number) => {
  const percent = `${Math.round(limit.percentUsed)}%`
  const resets = formatUntil(limit.resetsAt, at)
  return resets === '' ? percent : `${percent} · ${resets}`
}

/** A name and a figure of fixed widths, so the bars between them start and end on one line down the footer. */
const limitRow = (kit: Kit, limit: UsageLimit, at: number) => {
  const { Box, Text, Svg } = kit
  const figure = limitFigure(limit, at)
  return (
    <Box key={limit.kind} flexDirection="row" alignItems="center" gap={GAP[8]}>
      <Box width={COLUMNS.limitName} flexShrink={0}>
        <Text size="footnote" color={COLOR.muted} wrap="truncate-end">
          {limitName(limit.kind)}
        </Text>
      </Box>
      <Box flexDirection="column" {...FLEXES}>
        <Svg source={limitBarSvg(limit.percentUsed)} alt={`${limitName(limit.kind)}: ${figure}`} height={LIMIT_BAR.height} />
      </Box>
      <Box minWidth={COLUMNS.limitFigure} flexShrink={0} justifyContent="flex-end">
        <Text size="footnote" tabular color={COLOR.text}>
          {figure}
        </Text>
      </Box>
    </Box>
  )
}

/**
 * The whole list, as one region with a 16px edge. Given the pane's height it is at least
 * that tall and its cards take the room the header and the footer leave, so the footer
 * sits at the pane's bottom while the cards fit. A percentage would not do: the pane's
 * body is as tall as what it holds, so there is no height to take a share of.
 */
export const drawList = (kit: Kit, view: ListView, handlers: Handlers) => {
  const { Box, Text } = kit
  const shown = view.masters[view.tab]
  return (
    <Box
      flexDirection="column"
      gap={GAP[16]}
      padding={PAD[16]}
      {...(view.rows === undefined ? {} : { minHeight: view.rows })}
      {...(view.columns === undefined ? FLEXES : { width: view.columns, flexShrink: 0 })}
    >
      {listHeader(kit, view, handlers)}
      <Box flexDirection="column" flexGrow={1} gap={GAP[8]}>
        {shown.length === 0 && <Text color={COLOR.muted}>{EMPTY_TEXT[view.tab]}</Text>}
        {shown.map(row => masterCard(kit, view, handlers, row))}
      </Box>
      {view.limits.length > 0 && (
        <Box flexDirection="column" gap={GAP[8]} flexShrink={0}>
          {view.limits.map(limit => limitRow(kit, limit, view.at))}
        </Box>
      )}
    </Box>
  )
}

/** A minimized pane: what reads at a glance, since presses may not reach it. */
export const drawGlance = ({ Box, Text }: Kit, masters: Masters) => (
  <Box paddingX={PAD[8]} paddingY={PAD[4]}>
    <Text size="footnote">{glanceOf(masters)}</Text>
  </Box>
)
