import type { RenderElement } from 'claude-code'

import type { Dispatch, DispatchTab, UsageLimit } from '../types'
import { doingNow, drawerSteps, durationOf, glanceOf, hasFailed, metaOf, tagOf, titleOf } from './desktop-model'
import type { Masters } from './desktop-model'
import { dot, stepLine } from './desktop-parts'
import type { Handlers } from './desktop-parts'
import { LIMIT_BAR, limitBarSvg } from './desktop-svg'
import { BORDER, COLOR, COLUMNS, DETAILS_INSET, SPACE, chevronOf } from './desktop-theme'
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
}

const EMPTY_TEXT: Readonly<Record<DispatchTab, string>> = { active: 'Nothing running.', finished: 'Nothing finished yet.' }
const TAB_LABEL: Readonly<Record<DispatchTab, string>> = { active: 'Active', finished: 'Finished' }
const TABS = ['active', 'finished'] as const
const NOTHING_INSIDE = 'It started no agents or shells.'
const OPEN_DETAILS = 'Open full details'

const nowColor = (row: Dispatch) => (hasFailed(row) ? COLOR.error : COLOR.text)

const drawer = (kit: Kit, handlers: Handlers, row: Dispatch) => {
  const { Box, Text, Button } = kit
  const steps = drawerSteps(row)
  return (
    // The drawer's text sits 24px in, under the row's title rather than under its mark.
    <Box flexDirection="column" gap={SPACE[8]} paddingLeft={SPACE[24]} paddingRight={SPACE[8]} paddingBottom={SPACE[8]}>
      <Text color={nowColor(row)}>{doingNow(row)}</Text>
      {steps.length > 0 && (
        <Box flexDirection="column" gap={SPACE[4]}>
          {steps.map(step => stepLine(kit, row, step))}
        </Box>
      )}
      <Box flexDirection="row">
        <Button key={`details-${row.id}`} label={`${OPEN_DETAILS} of ${titleOf(row)}`} onPress={handlers.openDetails(row.id)}>
          <Text size="footnote">{OPEN_DETAILS}</Text>
        </Button>
      </Box>
    </Box>
  )
}

const treeLine = (kit: Kit, view: ListView, handlers: Handlers, row: Dispatch) => {
  const { Box, Text, Button } = kit
  const tag = tagOf(row)
  return (
    <Box
      flexDirection="row"
      alignItems="center"
      gap={SPACE[8]}
      padding={SPACE[8]}
      {...(view.detailsId === row.id ? { backgroundColor: COLOR.fill } : {})}
    >
      {dot(kit, row)}
      <Box flexGrow={1} flexShrink={1}>
        <Button key={`toggle-${row.id}`} plain label={titleOf(row)} onPress={handlers.toggle(row.id)} />
      </Box>
      {tag !== undefined && (
        <Text size="footnote" color={COLOR.muted}>
          {tag}
        </Text>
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
    <Box flexDirection="column" paddingLeft={SPACE[16]}>
      {indented(kit, depth - 1, child)}
    </Box>
  )
}

const treeRow = (kit: Kit, view: ListView, handlers: Handlers, { row, depth }: Descendant) => {
  const { Box } = kit
  return indented(
    kit,
    depth,
    <Box key={row.id} flexDirection="column" gap={SPACE[4]}>
      {treeLine(kit, view, handlers, row)}
      {view.expanded[row.id] === true && drawer(kit, handlers, row)}
    </Box>,
  )
}

const cardInside = (kit: Kit, view: ListView, handlers: Handlers, inside: readonly Descendant[]) => {
  const { Box, Text } = kit
  if (inside.length === 0) {
    return (
      <Box paddingX={SPACE[12]} paddingBottom={SPACE[12]}>
        <Text size="footnote" color={COLOR.muted}>
          {NOTHING_INSIDE}
        </Text>
      </Box>
    )
  }
  return (
    <Box flexDirection="column" padding={SPACE[4]} gap={SPACE[4]}>
      {inside.map(descendant => treeRow(kit, view, handlers, descendant))}
    </Box>
  )
}

const cardHeader = (kit: Kit, view: ListView, handlers: Handlers, row: Dispatch, insideCount: number) => {
  const { Box, Text, Button } = kit
  const title = titleOf(row)
  return (
    <Box flexDirection="row" alignItems="flex-start" gap={SPACE[8]} paddingX={SPACE[12]} paddingBottom={SPACE[12]} paddingTop={DETAILS_INSET}>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} gap={SPACE[4]}>
        <Box flexDirection="row" alignItems="center" gap={SPACE[8]}>
          {dot(kit, row)}
          <Box flexGrow={1} flexShrink={1}>
            <Button key={`toggle-${row.id}`} plain label={title} onPress={handlers.toggle(row.id)}>
              <Text weight="medium">{title}</Text>
            </Button>
          </Box>
          <Text size="footnote" color={COLOR.muted}>
            {chevronOf(view.expanded[row.id] === true)}
          </Text>
        </Box>
        {/* Lines two and three start under the title: past the 8px mark and its 8px gap. */}
        <Box paddingLeft={SPACE[16]}>
          <Text size="footnote" color={nowColor(row)}>
            {doingNow(row)}
          </Text>
        </Box>
        <Box paddingLeft={SPACE[16]}>
          <Text size="footnote" color={COLOR.muted}>
            {metaOf(row, view.at, insideCount)}
          </Text>
        </Box>
      </Box>
      <Box flexShrink={0}>
        <Button key={`details-${row.id}`} label={`${OPEN_DETAILS} of ${title}`} onPress={handlers.openDetails(row.id)}>
          <Text size="footnote">Details</Text>
        </Button>
      </Box>
    </Box>
  )
}

const masterCard = (kit: Kit, view: ListView, handlers: Handlers, row: Dispatch) => {
  const { Box } = kit
  const inside = descendantsOf(view.masters.tree, row.id)
  return (
    <Box
      key={row.id}
      flexDirection="column"
      borderStyle={BORDER}
      borderColor={view.detailsId === row.id ? COLOR.accent : COLOR.line}
    >
      {cardHeader(kit, view, handlers, row, inside.length)}
      {view.expanded[row.id] === true && cardInside(kit, view, handlers, inside)}
    </Box>
  )
}

const tabButton = (kit: Kit, view: ListView, handlers: Handlers, tab: DispatchTab) => {
  const { Box, Text, Button } = kit
  const isShown = view.tab === tab
  return (
    <Box {...(isShown ? { backgroundColor: COLOR.fill } : {})}>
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
    <Box flexDirection="column" gap={SPACE[12]}>
      <Box flexDirection="row" alignItems="center" gap={SPACE[8]}>
        <Box flexGrow={1}>
          <Text weight="medium">Dispatches</Text>
        </Box>
        <Text size="footnote" color={COLOR.muted}>
          {glanceOf(view.masters)}
        </Text>
      </Box>
      {/* The two tabs sit 4px apart: they read as one switch, not as two controls. */}
      <Box flexDirection="row" alignItems="center" gap={SPACE[4]}>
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

const limitRow = (kit: Kit, limit: UsageLimit, at: number) => {
  const { Box, Text, Svg } = kit
  const figure = limitFigure(limit, at)
  return (
    <Box key={limit.kind} flexDirection="row" alignItems="center" gap={SPACE[8]}>
      <Box width={COLUMNS.limitName} flexShrink={0}>
        <Text size="footnote" color={COLOR.muted} wrap="truncate-end">
          {limitName(limit.kind)}
        </Text>
      </Box>
      <Svg
        source={limitBarSvg(limit.percentUsed)}
        alt={`${limitName(limit.kind)}: ${figure}`}
        width={LIMIT_BAR.width}
        height={LIMIT_BAR.height}
      />
      <Box flexGrow={1} />
      <Text size="footnote" tabular color={COLOR.text}>
        {figure}
      </Text>
    </Box>
  )
}

/** The whole list, as one region with a 16px edge. */
export const drawList = (kit: Kit, view: ListView, handlers: Handlers) => {
  const { Box, Text } = kit
  const shown = view.masters[view.tab]
  return (
    <Box
      flexDirection="column"
      gap={SPACE[16]}
      padding={SPACE[16]}
      flexShrink={0}
      minHeight="100%"
      {...(view.columns === undefined ? { flexGrow: 1 } : { width: view.columns })}
    >
      {listHeader(kit, view, handlers)}
      <Box flexDirection="column" gap={SPACE[8]}>
        {shown.length === 0 && <Text color={COLOR.muted}>{EMPTY_TEXT[view.tab]}</Text>}
        {shown.map(row => masterCard(kit, view, handlers, row))}
      </Box>
      {view.limits.length > 0 && <Box flexGrow={1} />}
      {view.limits.length > 0 && (
        <Box flexDirection="column" gap={SPACE[8]}>
          {view.limits.map(limit => limitRow(kit, limit, view.at))}
        </Box>
      )}
    </Box>
  )
}

/** A minimized pane: what reads at a glance, since presses may not reach it. */
export const drawGlance = ({ Box, Text }: Kit, masters: Masters) => (
  <Box paddingX={SPACE[8]} paddingY={SPACE[4]}>
    <Text size="footnote">{glanceOf(masters)}</Text>
  </Box>
)
