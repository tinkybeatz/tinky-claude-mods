import { SURFACE_METRICS, STEPS } from '../hooks/surface-metrics'
import type { Step } from '../hooks/surface-metrics'

/**
 * Reads a mounted drawing as a tree, to check the rules of a layout that need no pixels:
 * which Box pads what, which props change between two states, where each text starts.
 * Nothing here knows the panel: any mod's tests can use it on what `find` returns.
 */

export type Node = { type: string; props: Record<string, unknown>; children: readonly unknown[] }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** An element of a drawing; a string child, or anything else, is not one. */
export const nodeOf = (value: unknown): Node | undefined => {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined
  return {
    type: value.type,
    props: isRecord(value.props) ? value.props : {},
    children: Array.isArray(value.children) ? value.children : [],
  }
}

export const childNodes = (node: Node) => node.children.flatMap(child => nodeOf(child) ?? [])

/** Every element of a tree, the root first, each with the elements around it, outermost first. */
export const everyNode = (root: Node, around: readonly Node[] = []): { node: Node; around: readonly Node[] }[] => [
  { node: root, around },
  ...childNodes(root).flatMap(child => everyNode(child, [...around, root])),
]

export const boxes = (root: Node) => everyNode(root).flatMap(({ node }) => (node.type === 'Box' ? [node] : []))

/** What an element says, in reading order: each Text's words, and the label of a Button that holds no Text. */
export const wordsOf = (root: Node): string[] =>
  everyNode(root).flatMap(({ node }) => {
    if (node.type === 'Text') return [node.children.filter(child => typeof child === 'string').join('')]
    if (node.type === 'Button' && childNodes(node).length === 0) return typeof node.props.label === 'string' ? [node.props.label] : []
    return []
  })

export const hasBorder = (node: Node) => typeof node.props.borderStyle === 'string' && node.props.borderStyle !== ''

export const SPACING_PROPS = [
  'gap',
  'rowGap',
  'columnGap',
  'padding',
  'paddingX',
  'paddingY',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'margin',
  'marginX',
  'marginY',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
] as const

const AROUND_PROPS = ['padding', 'paddingX', 'paddingLeft', 'paddingRight'] as const

/** True when the Box pads its sides: what must not happen twice around the same content. */
export const padsSides = (node: Node) => AROUND_PROPS.some(name => node.props[name] !== undefined && node.props[name] !== 0)

/** The props of an element that differ from another's, by name: what a change of state changed. */
export const changedProps = (one: Node, other: Node) =>
  [...new Set([...Object.keys(one.props), ...Object.keys(other.props)])]
    .filter(name => JSON.stringify(one.props[name]) !== JSON.stringify(other.props[name]))
    .sort()

const { desktop } = SURFACE_METRICS

const isStep = (value: unknown): value is Step => STEPS.some(step => step === value)

/** A spacing value across a row, in the desktop's pixels: a step by its scale, a number as cells. */
const acrossPx = (value: unknown, scale: Readonly<Record<Step, number>>) => {
  if (isStep(value)) return scale[value]
  return typeof value === 'number' ? value * desktop.columnPx : 0
}

const leftInsetPx = (node: Node) =>
  acrossPx(node.props.paddingLeft ?? node.props.paddingX ?? node.props.padding, desktop.pad) + (hasBorder(node) ? desktop.borderPx : 0)

/** The width of an element that is as wide as the picture it holds, and of nothing else. */
const fixedWidthPx = (node: Node): number | undefined => {
  if (node.type === 'Svg') return typeof node.props.width === 'number' ? node.props.width : undefined
  const children = childNodes(node)
  const [only] = children
  if (node.type !== 'Box' || children.length !== 1 || only === undefined || padsSides(node)) return undefined
  return fixedWidthPx(only)
}

/**
 * Where each text of a block starts, in the desktop's pixels from the block's left edge.
 * A Box with a border inside the block is a block of its own and is left out; in a row,
 * what follows an element of unknown width is left out too, since its place is not known.
 */
export const textLefts = (node: Node, left = 0, isRoot = true): number[] => {
  if (node.type === 'Text' || node.type === 'Markdown') return [left]
  if (node.type === 'Button') return [left + (node.props.plain === true ? desktop.button.plainPaddingX : desktop.button.paddingX)]
  if (node.type !== 'Box' || (hasBorder(node) && !isRoot)) return []
  const inner = left + leftInsetPx(node)
  const children = childNodes(node)
  if (node.props.flexDirection === 'column') return children.flatMap(child => textLefts(child, inner, false))
  const lefts: number[] = []
  let at = inner
  for (const child of children) {
    lefts.push(...textLefts(child, at, false))
    const width = fixedWidthPx(child)
    if (width === undefined) break
    at += width + acrossPx(node.props.columnGap ?? node.props.gap, desktop.gap)
  }
  return lefts
}
