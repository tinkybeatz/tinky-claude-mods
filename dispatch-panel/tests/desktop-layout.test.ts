import { expect, test } from 'claude-code/testing'

import { BRIEF_PREVIEW, modelName } from '../hooks/desktop-model'
import { BUTTON_INSET, CARD, GAP, PAD, spaceFor } from '../hooks/desktop-theme'
import { SURFACE_METRICS } from '../hooks/surface-metrics'
import { LONG_BRIEF, SCENES, cardWithLimits, detailsAlone, detailsBesideList, detailsWithOpenRow, emptyList, openCard, rootOf } from './desktop-scenes'
import { BODY_ROWS, CHILD, LIST_COLUMNS, LONER, MASTER, SHELL_ID, openStartedDetails, paneProps, spawn, world } from './desktop-world'
import { SPACING_PROPS, boxes, changedProps, childNodes, everyNode, hasBorder, nodeOf, padsSides, textLefts } from './tree-walk'
import type { Node } from './tree-walk'

/**
 * The rules of the graphical layout that hold whatever the pixels: they are read off the
 * tree each scene draws, so they fail here before anyone has to see the app.
 */

const { desktop } = SURFACE_METRICS
const SCALE: readonly unknown[] = [0, BUTTON_INSET, ...Object.values(GAP), ...Object.values(PAD)]
/** Props an engine older than the newest refuses, and with them the whole tree. */
const NEWER_PROPS = ['overflowY', 'overflowX', 'maxLines', 'blur', 'anchor']

const keyed = (root: Node, key: string) => boxes(root).find(box => box.props.key === key)
const cards = (root: Node) => boxes(root).filter(box => box.props.borderStyle === CARD.borderStyle)
const uniq = (values: readonly number[]) => [...new Set(values)]

test('the spacing scale maps each design value to the step the desktop draws at that size', () => {
  expect(GAP[8]).toBe('xs')
  expect(GAP[12]).toBe('sm')
  expect(GAP[16]).toBe('md')
  expect(PAD[8]).toBe('sm')
  expect(PAD[12]).toBe('md')
  expect(PAD[16]).toBe('lg')
  // No step is 4px: the value is a share of the row unit.
  expect(GAP[4]).toBe(4 / desktop.rowPx)
  expect([desktop.gap.xs, desktop.gap.sm, desktop.gap.md]).toEqual([8, 12, 16])
  expect([desktop.pad.sm, desktop.pad.md, desktop.pad.lg]).toEqual([8, 12, 16])
  expect(spaceFor(desktop.pad, desktop.button.plainPaddingX)).toBe(BUTTON_INSET)
})

for (const scene of SCENES) {
  test(`${scene.name}: every spacing value is on the scale, and no prop is one an older engine refuses`, async ($, on) => {
    const root = await rootOf(await scene.build($, on))
    for (const { node } of everyNode(root)) {
      for (const name of SPACING_PROPS) {
        if (node.props[name] !== undefined) expect(SCALE, `${node.type} ${name}=${String(node.props[name])}`).toContain(node.props[name])
      }
      for (const name of NEWER_PROPS) expect(node.props[name], `${node.type} ${name}`).toBeUndefined()
    }
  })

  test(`${scene.name}: a Box with a border states its padding, and nothing pads the same content twice`, async ($, on) => {
    const root = await rootOf(await scene.build($, on))
    for (const { node } of everyNode(root)) {
      if (node.type !== 'Box') continue
      const statesPadding = node.props.padding !== undefined || (node.props.paddingX !== undefined && node.props.paddingY !== undefined)
      if (hasBorder(node)) expect(statesPadding, `a bordered Box with props ${JSON.stringify(node.props)}`).toBe(true)
      if (!padsSides(node) || node.props.padding === undefined) continue
      // A padded Box holds its content directly; a child that pads again must be a shape of its own.
      for (const child of childNodes(node)) {
        const padsAgain = child.type === 'Box' && padsSides(child) && !hasBorder(child) && child.props.padding !== undefined
        expect(padsAgain, `padding nested in padding under ${JSON.stringify(node.props)}`).toBe(false)
      }
    }
  })

  test(`${scene.name}: every card has one padding, and every control is one text line tall`, async ($, on) => {
    const root = await rootOf(await scene.build($, on))
    for (const card of cards(root)) expect(card.props.padding).toBe(CARD.padding)
    for (const { node } of everyNode(root)) {
      if (node.type === 'Button') expect(node.props.plain, `Button ${String(node.props.key)}`).toBe(true)
    }
  })
}

test('the list fills the pane, its cards take the room left, and the usage rows come last', async ($, on) => {
  const root = await rootOf(await emptyList($, on))
  const [header, list, footer] = childNodes(root)

  expect(root.props.minHeight).toBe(BODY_ROWS)
  expect(root.props.flexDirection).toBe('column')
  expect(header?.props.flexGrow).toBeUndefined()
  expect(list?.props.flexGrow).toBe(1)
  expect(footer?.props.flexGrow).toBeUndefined()
  expect(childNodes(root)).toHaveLength(3)
  expect(childNodes(footer ?? root).map(row => nodeOf(childNodes(row)[0])?.children).flat()).toHaveLength(2)
})

test('with no usage reading the list still fills the pane and draws no footer', async ($, on) => {
  world(on)
  const pane = await $.ui.mount({ plugin: 'dispatch-panel', surface: 'desktop', component: 'Pane', requestId: 'dispatches', props: paneProps(LIST_COLUMNS) })
  const root = await rootOf(pane)

  expect(root.props.minHeight).toBe(BODY_ROWS)
  expect(childNodes(root)).toHaveLength(2)
})

test('above the prompt, where a pane is as tall as its tree, the list asks for no height', async ($, on) => {
  world(on)
  const pane = await $.ui.mount({
    plugin: 'dispatch-panel',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'dispatches',
    props: paneProps(LIST_COLUMNS, 'inline'),
  })

  expect((await rootOf(pane)).props.minHeight).toBeUndefined()
})

test('beside the details the list is stretched to the pane, so its usage rows stay at the bottom', async ($, on) => {
  const root = await rootOf(await detailsBesideList($, on))

  expect(root.props.flexDirection).toBe('row')
  expect(root.props.alignItems).toBe('stretch')
  expect(root.props.minHeight).toBe(BODY_ROWS)
  expect(childNodes(root)).toHaveLength(2)
})

test('a usage bar takes the room between a name and a figure of fixed widths', async ($, on) => {
  const root = await rootOf(await cardWithLimits($, on))
  const rows = childNodes(childNodes(root)[2] ?? root)

  expect(rows).toHaveLength(2)
  for (const row of rows) {
    const [name, bar, figure] = childNodes(row)
    expect(name?.props.width).toBeDefined()
    expect(bar?.props.flexGrow).toBe(1)
    expect(bar?.props.minWidth).toBe(0)
    expect(childNodes(bar ?? row)[0]?.props.width).toBeUndefined()
    expect(figure?.props.minWidth).toBeDefined()
    expect(figure?.props.justifyContent).toBe('flex-end')
  }
})

test('a tab is the same shape selected or not: only its fill changes', async ($, on) => {
  const pane = await emptyList($, on)
  const tabBoxes = (root: Node) =>
    boxes(root).filter(box => childNodes(box).some(child => child.type === 'Button' && `${String(child.props.key)}`.startsWith('tab-')))
  const [active, finished] = tabBoxes(await rootOf(pane))

  expect(active && hasBorder(active)).toBe(true)
  expect(active?.props.backgroundColor).toBeDefined()
  expect(active && finished && changedProps(active, finished)).toEqual(['backgroundColor'])

  await pane.press({ key: 'tab-finished' })
  const [activeAfter, finishedAfter] = tabBoxes(await rootOf(pane))
  expect(activeAfter && finished && changedProps(activeAfter, finished)).toEqual([])
  expect(finishedAfter && active && changedProps(finishedAfter, active)).toEqual([])
})

test('a card and a row of its tree keep their shape when their details are open', async ($, on) => {
  const pane = await openCard($, on)
  const before = await rootOf(pane)
  const cardBefore = keyed(before, MASTER)
  const rowBefore = keyed(before, LONER)

  await pane.press({ key: `details-${MASTER}` })
  await pane.redraw(paneProps(100))
  const cardAfter = keyed(await rootOf(pane), MASTER)
  expect(cardBefore && cardAfter && changedProps(cardBefore, cardAfter)).toEqual(['borderColor'])

  await openStartedDetails(pane, LONER)
  const rowAfter = keyed(await rootOf(pane), LONER)
  expect(rowBefore && hasBorder(rowBefore)).toBe(true)
  expect(rowBefore && rowAfter && changedProps(rowBefore, rowAfter)).toEqual(['backgroundColor'])
})

test("a card's title, what it is doing and its meta line start at one edge", async ($, on) => {
  const root = await rootOf(await cardWithLimits($, on))
  const card = keyed(root, MASTER)
  const lefts = textLefts(card ?? root)

  expect(lefts).toHaveLength(3)
  expect(uniq(lefts)).toHaveLength(1)
})

test("a row of the tree, and everything in its drawer, start at one edge", async ($, on) => {
  const root = await rootOf(await openCard($, on))
  const lefts = textLefts(keyed(root, CHILD) ?? root)

  // The title, what it is doing, two steps and the way to the details.
  expect(lefts).toHaveLength(5)
  expect(uniq(lefts)).toHaveLength(1)
})

test('in the details every card starts its title and its body at one edge, the same for all cards', async ($, on) => {
  const root = await rootOf(await detailsAlone($, on))
  const lefts = cards(root).map(card => uniq(textLefts(card)))

  // Doing now, the brief, what it started, activity, files, tokens.
  expect(lefts).toHaveLength(6)
  for (const edges of lefts) expect(edges).toHaveLength(1)
  expect(uniq(lefts.flat())).toHaveLength(1)
})

test('every header that opens and closes ends with the same marker, in a slot of one width', async ($, on) => {
  const markers = (root: Node) =>
    everyNode(root).flatMap(({ node, around }) => (node.type === 'Text' && ['+', '−'].includes(`${String(node.children[0])}`) ? [around.at(-2)] : []))
  const list = markers(await rootOf(await openCard($, on)))

  expect(list).toHaveLength(1)
  expect(list[0]?.props.minWidth).toBeDefined()
})

test('a section header and its markers read the same in every card of the details', async ($, on) => {
  const root = await rootOf(await detailsAlone($, on))
  const slots = everyNode(root).flatMap(({ node, around }) =>
    node.type === 'Text' && ['+', '−'].includes(`${String(node.children[0])}`) ? [JSON.stringify(around.at(-2)?.props)] : [],
  )

  // Five sections, and the three rows of what it started.
  expect(slots).toHaveLength(8)
  expect(new Set(slots).size).toBe(1)
})

test('a started row opened in the details starts its title and everything under it at one edge', async ($, on) => {
  const root = await rootOf(await detailsWithOpenRow($, on))
  const lefts = textLefts(keyed(root, CHILD) ?? root)

  // The title, two labels, what it is doing, three steps, the line of figures and the way to its details.
  expect(lefts).toHaveLength(9)
  expect(uniq(lefts)).toHaveLength(1)
})

test('a started row is one shape closed and open, running and ended, agent and shell', async ($, on) => {
  const pane = await detailsWithOpenRow($, on)
  const open = await rootOf(pane)
  const shape = (root: Node, id: string) => JSON.stringify({ ...keyed(root, id)?.props, key: '' })

  await pane.press({ key: `started-${CHILD}` })
  const closed = await rootOf(pane)

  expect(keyed(open, CHILD)?.props.padding).toBe(PAD[8])
  expect(keyed(open, CHILD)?.props.backgroundColor).toBeDefined()
  expect(hasBorder(keyed(open, CHILD) ?? open)).toBe(true)
  expect(shape(closed, CHILD)).toBe(shape(open, CHILD))
  for (const id of [LONER, SHELL_ID]) expect(shape(open, id)).toBe(shape(open, CHILD))
})

test('the rows of what a row started are 4px apart, and an open one spaces its parts with the 4 and 8 steps only', async ($, on) => {
  const root = await rootOf(await detailsWithOpenRow($, on))
  const row = keyed(root, CHILD)
  const list = everyNode(root).find(({ node }) => node.props.key === CHILD)?.around.at(-1)
  const gaps = boxes(row ?? root).flatMap(box => (box.props.gap === undefined ? [] : [box.props.gap]))

  expect(row).toBeDefined()
  expect(list?.props.gap).toBe(GAP[4])
  expect(gaps).toContain(GAP[4])
  expect(gaps).toContain(GAP[8])
  expect(gaps.filter(gap => gap !== GAP[4] && gap !== GAP[8])).toEqual([])
})

test('a row started by a started row is indented one level, and a row the shown row started itself by none', async ($, on) => {
  const root = await rootOf(await detailsWithOpenRow($, on))
  const holderOf = (id: string) => everyNode(root).find(({ node }) => node.props.key === id)?.around.at(-1)

  expect(holderOf(SHELL_ID)?.props.paddingLeft).toBe(PAD[16])
  expect(holderOf(CHILD)?.props.paddingLeft).toBeUndefined()
  expect(holderOf(LONER)?.props.paddingLeft).toBeUndefined()
})

test('a model shows by its family name and version, and an id that is not a vendor one as it is', async ($, on) => {
  expect(modelName('claude-opus-5-6')).toBe('Opus 5.6')
  expect(modelName('claude-3-5-sonnet-20991231')).toBe('Sonnet 3.5')
  expect(modelName('claude-haiku-5')).toBe('Haiku 5')
  expect(modelName('claude-opus')).toBe('Opus')
  expect(modelName('test-model')).toBe('test-model')
  expect(modelName(undefined)).toBeUndefined()

  const pane = await cardWithLimits($, on)
  expect(await pane.find({ type: 'Text', text: /· Opus 5\.6 ·/ })).toBeDefined()
  expect(await pane.find({ text: /claude-opus/ })).toBeUndefined()
  await pane.press({ key: `details-${MASTER}` })
  expect(await pane.find({ type: 'Text', text: 'Opus 5.6' })).toBeDefined()
  expect(await pane.find({ text: /claude-opus/ })).toBeUndefined()
})

test('a long brief is drawn as markdown, cut short until the person asks for all of it', async ($, on) => {
  const pane = await detailsAlone($, on)
  const cut = await pane.find({ type: 'Markdown' })

  expect(LONG_BRIEF.length).toBeGreaterThan(BRIEF_PREVIEW)
  expect(cut?.text.length).toBeLessThan(BRIEF_PREVIEW + 3)
  expect(cut?.text.endsWith('…')).toBe(true)
  expect((await pane.find({ key: 'brief-whole' }))?.text).toBe('Show all')

  await pane.press({ key: 'brief-whole' })
  expect((await pane.find({ type: 'Markdown' }))?.text).toBe(LONG_BRIEF)
  expect((await pane.find({ key: 'brief-whole' }))?.text).toBe('Show less')

  // Another row's details, then back: the brief opens cut short again.
  await openStartedDetails(pane, LONER)
  expect(await pane.find({ key: 'brief-whole' })).toBeUndefined()
})

test('a short brief is drawn whole, with nothing to press', async ($, on) => {
  world(on)
  await spawn($, MASTER, 'Fix `totalOf`.')
  const pane = await $.ui.mount({ plugin: 'dispatch-panel', surface: 'desktop', component: 'Pane', requestId: 'dispatches', props: paneProps(LIST_COLUMNS) })
  await pane.press({ key: `details-${MASTER}` })

  expect((await pane.find({ type: 'Markdown' }))?.text).toBe('Fix `totalOf`.')
  expect(await pane.find({ key: 'brief-whole' })).toBeUndefined()
})
