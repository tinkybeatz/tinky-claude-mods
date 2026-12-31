import type { Dispatch, DispatchStep, FileTouchKind } from '../types'
import { formatCount, formatDuration } from './format'
import { activityTag } from './kinds'
import { isRunning } from './state'
import { buildTree, liveRootIds } from './tree'
import type { Descendant, Tree } from './tree'

/** What the graphical layout says about a row, worked out from the row alone. Pure. */

export const STATUS_WORD = { running: 'Running', waiting: 'Waiting', finished: 'Finished', failed: 'Failed', stopped: 'Stopped' } as const

const WAITING: ReadonlySet<string> = new Set(['idle', 'waiting'])
const SHELL_TAG = 'shell'
const PATH_ROOT = 'Main thread'
const PATH_JOIN = '  ›  '
const META_JOIN = ' · '
/** How many of a path's last segments name a file well enough to tell it from its namesakes. */
const SHOWN_PATH_SEGMENTS = 3
/** A drawer is a glance: the full log is one press away, in the details. */
const DRAWER_STEPS = 2
/** A row opened in the details is a glance too, one step longer: it has the pane's width. */
const GLANCE_STEPS = 3
/** A brief longer than this opens cut short: it can run to 2,000 characters, and the sections under it matter as much. */
export const BRIEF_PREVIEW = 320
const CUT_MARK = ' …'
const MODEL_PREFIX = 'claude-'

export const titleOf = (row: Dispatch) => row.purpose || row.label

export const isShell = (row: Dispatch) => row.kind === 'shell'

export const statusWord = (row: Dispatch) => {
  if (row.status === 'failed') return STATUS_WORD.failed
  if (row.status === 'killed') return STATUS_WORD.stopped
  if (!isRunning(row)) return STATUS_WORD.finished
  return WAITING.has(row.status) ? STATUS_WORD.waiting : STATUS_WORD.running
}

/** A running agent's current action; for anything else, the status it is in. */
export const doingNow = (row: Dispatch) => (isRunning(row) && row.action !== undefined ? row.action : statusWord(row))

export const hasFailed = (row: Dispatch) => row.status === 'failed'

export const tagOf = (row: Dispatch) => (isShell(row) ? SHELL_TAG : activityTag(row))

export const durationOf = (row: Dispatch, at: number) =>
  formatDuration((row.endedAt ?? Math.max(at, row.startedAt)) - row.startedAt)

/** A version part of a model id is one or two digits; a longer run of digits is its release date. */
const VERSION_PART = /^\d{1,2}$/

/**
 * A model's name as people say it, family then version: `claude-opus-5-6` reads
 * `Opus 5.6`, wherever the id puts its version, and a release date is left out. An id that
 * is not one of the vendor's own is shown as it is.
 */
export const modelName = (model: string | undefined) => {
  if (model === undefined || !model.startsWith(MODEL_PREFIX)) return model
  const parts = model.slice(MODEL_PREFIX.length).split('-')
  const family = parts.find(part => /^[a-z]+$/i.test(part))
  if (family === undefined) return model
  const version = parts.filter(part => VERSION_PART.test(part)).join('.')
  const name = `${family.charAt(0).toUpperCase()}${family.slice(1)}`
  return version === '' ? name : `${name} ${version}`
}

const tokenParts = (row: Dispatch) => [
  row.inputTokens === undefined ? undefined : `${formatCount(row.inputTokens)} in`,
  row.outputTokens === undefined ? undefined : `${formatCount(row.outputTokens)} out`,
]

const known = (parts: readonly (string | undefined)[]) =>
  parts.filter((part): part is string => part !== undefined && part !== '')

/** A card's third line; a part the row does not know (a shell's model, its tokens) is left out. */
export const metaOf = (row: Dispatch, at: number, insideCount: number) =>
  known([durationOf(row, at), modelName(row.model), ...tokenParts(row), `${insideCount} inside`]).join(META_JOIN)

/** A started row's short line beside its title; an agent not classified yet has no tag. */
export const shortOf = (row: Dispatch, at: number) => known([tagOf(row), durationOf(row, at)]).join(META_JOIN)

const NOW_LABEL = { running: 'Doing now', ended: 'Ended' } as const

export const nowLabel = (row: Dispatch) => (isRunning(row) ? NOW_LABEL.running : NOW_LABEL.ended)

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/**
 * What a row is doing, or how it ended. Every end is logged as the row's last step
 * ("handed back its result", "was stopped"), which says more than the status word does.
 */
export const nowOf = (row: Dispatch) => {
  if (isRunning(row)) return doingNow(row)
  const end = row.steps?.at(-1)?.text
  return end === undefined ? statusWord(row) : sentence(end)
}

const CHANGING: ReadonlySet<FileTouchKind> = new Set(['edit', 'new'])

/** A count in words, left out at zero: a row that read nothing does not say "read 0 files". */
const some = (count: number, word: string) => (count === 0 ? undefined : plural(count, word))

const withVerb = (verb: string, what: string | undefined) => (what === undefined ? undefined : `${verb} ${what}`)

/** The files a row touched, as how many it changed and how many it only read. */
const fileParts = (row: Dispatch) => {
  const files = row.files ?? []
  const changed = files.filter(file => CHANGING.has(file.kind)).length
  return [withVerb('changed', some(changed, 'file')), withVerb('read', some(files.length - changed, 'file'))]
}

/** What a row started itself, agents then shells, in one part: "started 1 agent and 2 shells". */
const startedPart = (started: readonly Dispatch[]) => {
  const shells = started.filter(isShell).length
  const kinds = known([some(started.length - shells, 'agent'), some(shells, 'shell')])
  return kinds.length === 0 ? undefined : `started ${kinds.join(' and ')}`
}

/**
 * The one line that sums up a row opened in the details. A shell is its command; an agent
 * is its model, its tokens, its files and what it started, each left out when not known.
 */
export const summaryOf = (row: Dispatch, started: readonly Dispatch[]) => {
  if (isShell(row)) return row.command ?? row.purpose
  return known([modelName(row.model), ...tokenParts(row), ...fileParts(row), startedPart(started)]).join(META_JOIN)
}

export const chipsOf = (row: Dispatch, at: number) =>
  known([statusWord(row), durationOf(row, at), modelName(row.model), tagOf(row), ...tokenParts(row)])

/** The titles of the rows that led to a row, outermost first, behind the main thread. */
export const pathOf = (row: Dispatch, rows: readonly Dispatch[]) => {
  const byId = new Map(rows.map(one => [one.id, one]))
  const titles: string[] = []
  const seen = new Set<string>([row.id])
  let parent = row.parentId === undefined ? undefined : byId.get(row.parentId)
  while (parent !== undefined && !seen.has(parent.id)) {
    seen.add(parent.id)
    titles.unshift(titleOf(parent))
    parent = parent.parentId === undefined ? undefined : byId.get(parent.parentId)
  }
  return [PATH_ROOT, ...titles].join(PATH_JOIN)
}

export const isLongBrief = (brief: string) => brief.length > BRIEF_PREVIEW

/** The start of a long brief, cut at the end of a line or a word so no word or code span is left half shown. */
export const briefPreview = (brief: string) => {
  if (!isLongBrief(brief)) return brief
  const head = brief.slice(0, BRIEF_PREVIEW)
  const lineEnd = head.lastIndexOf('\n')
  const wordEnd = head.lastIndexOf(' ')
  const cut = lineEnd > BRIEF_PREVIEW / 2 ? lineEnd : wordEnd
  return `${(cut > 0 ? head.slice(0, cut) : head).trimEnd()}${CUT_MARK}`
}

export const newestFirst = (steps: readonly DispatchStep[] | undefined) => [...(steps ?? [])].reverse()

export const drawerSteps = (row: Dispatch) => newestFirst(row.steps).slice(0, DRAWER_STEPS)

export const glanceSteps = (row: Dispatch) => newestFirst(row.steps).slice(0, GLANCE_STEPS)

export const stepCount = (row: Dispatch) => (row.steps?.length ?? 0) + (row.droppedSteps ?? 0)

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

export const shortPath = (path: string) => path.split('/').filter(Boolean).slice(-SHOWN_PATH_SEGMENTS).join('/')

/** The input and output tokens of everything a row started, added up. */
export const tokensInside = (inside: readonly Descendant[]) =>
  inside.reduce((sum, { row }) => sum + (row.inputTokens ?? 0) + (row.outputTokens ?? 0), 0)

export type Masters = {
  tree: Tree
  /** Top-level rows whose tree still has something running. */
  active: Dispatch[]
  /** Top-level rows whose tree is over, the latest first. */
  finished: Dispatch[]
}

/** One card per top-level row, split as the terminal layout splits its two tabs. */
export const mastersOf = (rows: readonly Dispatch[]): Masters => {
  const tree = buildTree(rows)
  const live = liveRootIds(rows, isRunning)
  const roots = rows.filter(row => tree.rootIdOf(row) === row.id)
  return {
    tree,
    active: roots.filter(row => live.has(row.id)),
    finished: roots.filter(row => !live.has(row.id)).reverse(),
  }
}

export const glanceOf = (masters: Masters) => `${masters.active.length} active · ${masters.finished.length} finished`
