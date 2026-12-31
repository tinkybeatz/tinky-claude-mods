import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import {
  BODY_ROWS,
  CHILD,
  LIST_COLUMNS,
  LONER,
  MASTER,
  MODEL,
  WIDE_COLUMNS,
  checkoutFix,
  mountDesktop,
  openStartedDetails,
  paneProps,
  request,
  spawn,
  stop,
  world,
  worldWithLimits,
} from './desktop-world'
import { nodeOf } from './tree-walk'
import type { Node } from './tree-walk'

/**
 * The states of the graphical layout worth looking at, each built through the plugin's own
 * hooks. The layout tests check their rules, and the preview draws them as pages.
 */

export const LONG_BRIEF = [
  'Totals on the checkout page are off by one cent for some carts.',
  '',
  'Find where amounts are rounded: start with `cart/totals.ts` and every call of `toFixed(`.',
  'Prove the bug with a failing test in `cart/__tests__/totals.test.ts`, then fix it by doing the arithmetic in minor units.',
  '',
  '- Keep the public signature of `totalOf`.',
  '- Do not touch the tax tables.',
  '',
  'Stop at a draft pull request and report the call sites you changed.',
].join('\n')

type Mounted = Awaited<ReturnType<typeof mountDesktop>>

export const rootOf = async (pane: Mounted): Promise<Node> => {
  const root = nodeOf(await pane.find({ type: 'Box' }))
  if (root === undefined) throw new Error('the pane drew no Box')
  return root
}

const LIMITS = [
  { kind: 'five_hour', percentUsed: 38, resetsAt: '2026-10-14T15:12:00Z' },
  { kind: 'seven_day', percentUsed: 74, resetsAt: '2026-10-16T16:00:00Z' },
]

/** No agent yet, and the account's two usage windows. */
export const emptyList = async ($: Engine, on: On) => {
  await worldWithLimits($, on, LIMITS)
  return mountDesktop($)
}

/** One running card, with the usage windows under it. */
export const cardWithLimits = async ($: Engine, on: On) => {
  await worldWithLimits($, on, LIMITS)
  await spawn($, MASTER, LONG_BRIEF)
  return mountDesktop($)
}

/** A card opened onto its tree, one row of the tree opened onto its drawer. */
export const openCard = async ($: Engine, on: On) => {
  world(on)
  await checkoutFix($, LONG_BRIEF)
  const pane = await mountDesktop($)
  await pane.press({ key: `toggle-${MASTER}` })
  await pane.press({ key: `toggle-${CHILD}` })
  return pane
}

/** The details of a card in the list's place, every section open. */
export const detailsAlone = async ($: Engine, on: On) => {
  world(on)
  await checkoutFix($, LONG_BRIEF)
  const stream = $.turn.step({ turnId: 'turn-1', index: 0, model: MODEL, messageCount: 3, agentId: MASTER })
  for await (const _chunk of stream) {
    // drain the step
  }
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })
  await pane.press({ key: 'section-files' })
  await pane.press({ key: 'section-tokens' })
  return pane
}

/** The details of a row of the tree beside the list, the row marked in its card. */
export const detailsBesideList = async ($: Engine, on: On) => {
  world(on)
  await checkoutFix($, LONG_BRIEF)
  const pane = await mountDesktop($)
  await pane.press({ key: `toggle-${MASTER}` })
  await pane.press({ key: `details-${MASTER}` })
  await pane.redraw(paneProps(WIDE_COLUMNS))
  await openStartedDetails(pane, LONER)
  return pane
}

/** The details of a card with one of the rows it started opened in place, beside a row that has ended. */
export const detailsWithOpenRow = async ($: Engine, on: On) => {
  world(on)
  await checkoutFix($, LONG_BRIEF)
  await request($, CHILD)
  await stop($, LONER)
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })
  // The brief is closed, so the rows are drawn inside the pane's first screen.
  await pane.press({ key: 'section-brief' })
  await pane.press({ key: `started-${CHILD}` })
  return pane
}

/** The picture's height for the scene with an open row: in the app the pane scrolls, a picture has to hold the row to its last line. */
const OPEN_ROW_LINES = 44

export const SCENES = [
  { name: 'empty-list', columns: LIST_COLUMNS, rows: BODY_ROWS, build: emptyList },
  { name: 'card-with-limits', columns: LIST_COLUMNS, rows: BODY_ROWS, build: cardWithLimits },
  { name: 'open-card', columns: LIST_COLUMNS, rows: BODY_ROWS, build: openCard },
  { name: 'details-alone', columns: LIST_COLUMNS, rows: BODY_ROWS, build: detailsAlone },
  { name: 'details-open-row', columns: LIST_COLUMNS, rows: OPEN_ROW_LINES, build: detailsWithOpenRow },
  { name: 'details-beside-list', columns: WIDE_COLUMNS, rows: BODY_ROWS, build: detailsBesideList },
] as const
