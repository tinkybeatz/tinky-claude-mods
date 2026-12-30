import type { Dispatch, FileTouch, FileTouchKind } from '../types'

/**
 * What the panel keeps of each agent beyond its latest state: its brief, a log of its
 * steps, the files it touched and its tokens per minute. Every list is capped, since the
 * rows live in `$.state` and are written on each tool call. Pure: each function returns
 * a new row.
 */

export const MAX_BRIEF = 2000
/** How much of the brief the activity classifier reads. */
export const CLASSIFIER_BRIEF = 600
export const MAX_COMMAND = 600
export const MAX_STEPS = 30
export const MAX_FILES = 40
export const MAX_TOKEN_SAMPLES = 30
const MAX_PATH = 160
const MAX_TITLE = 60
const MINUTE = 60_000

const appendStep = (row: Dispatch, at: number, text: string): Dispatch => {
  const all = [...(row.steps ?? []), { at, text }]
  const dropped = Math.max(0, all.length - MAX_STEPS)
  return { ...row, steps: all.slice(dropped), droppedSteps: (row.droppedSteps ?? 0) + dropped }
}

/** Appends a step; a repeat of the latest step's text is one step, not two. */
export const withStep = (row: Dispatch, at: number, text: string): Dispatch =>
  row.steps?.at(-1)?.text === text ? row : appendStep(row, at, text)

const TOUCH_RANK: Readonly<Record<FileTouchKind, number>> = { read: 0, edit: 1, new: 2 }

/** Records a file once per path, keeping the strongest kind: a file created then edited stays `new`. */
export const withFile = (row: Dispatch, touch: FileTouch): Dispatch => {
  const files = row.files ?? []
  const known = files.find(file => file.path === touch.path)
  if (known === undefined) {
    const all = [...files, touch]
    const dropped = Math.max(0, all.length - MAX_FILES)
    return { ...row, files: all.slice(dropped), droppedFiles: (row.droppedFiles ?? 0) + dropped }
  }
  if (TOUCH_RANK[known.kind] >= TOUCH_RANK[touch.kind]) return row
  return { ...row, files: files.map(file => (file === known ? touch : file)) }
}

/** Adds one request's tokens to the minute of the agent's run it ended in. */
export const withTokens = (row: Dispatch, at: number, tokens: number): Dispatch => {
  const minute = Math.max(0, Math.floor((at - row.startedAt) / MINUTE))
  const samples = row.tokenSamples ?? []
  const last = samples.at(-1)
  const next =
    last !== undefined && last.minute === minute
      ? [...samples.slice(0, -1), { minute, tokens: last.tokens + tokens }]
      : [...samples, { minute, tokens }]
  return { ...row, tokenSamples: next.slice(-MAX_TOKEN_SAMPLES) }
}

const END_STEP = { failed: 'failed', killed: 'was stopped', agentDone: 'handed back its result', shellDone: 'finished' } as const
const END_STEPS: ReadonlySet<string> = new Set(Object.values(END_STEP))

/** The step a row's log ends on, by the status it ended with. */
const endStep = (row: Dispatch, status: string) => {
  if (status === 'failed') return END_STEP.failed
  if (status === 'killed') return END_STEP.killed
  return row.kind === 'agent' ? END_STEP.agentDone : END_STEP.shellDone
}

/** A title quoted inside a step, cut so one step never holds a whole prompt line. */
export const clipTitle = (title: string) => (title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title)

/**
 * Marks the step a tool call logged when it began with how the call went wrong (`denied`,
 * `failed`), so the log does not read as if the call was done. Only that step: it is found
 * by its time and text, and left alone once a later step follows it.
 */
export const withOutcome = (row: Dispatch, at: number, text: string, outcome: string): Dispatch => {
  const last = row.steps?.at(-1)
  if (last === undefined || last.at !== at || last.text !== text) return row
  return { ...row, steps: [...(row.steps ?? []).slice(0, -1), { at, text: `${text} (${outcome})` }] }
}

/**
 * Ends a row with a status, at a time, and logs the end as its last step. An end reported
 * again, with the same status or a corrected one, replaces that step; an agent that was
 * woken and ended again at a later time gets a second.
 */
export const withEnd = (row: Dispatch, status: string, at: number): Dispatch => {
  const endedAt = row.endedAt ?? at
  const steps = row.steps ?? []
  const last = steps.at(-1)
  const isSameEnd = last !== undefined && last.at === endedAt && END_STEPS.has(last.text)
  const ended = { ...row, status, endedAt, steps: isSameEnd ? steps.slice(0, -1) : steps }
  return appendStep(ended, endedAt, endStep(row, status))
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** A long path keeps its end, where the file's name is. */
const clipPath = (path: string) => (path.length > MAX_PATH ? `…${path.slice(1 - MAX_PATH)}` : path)

const READ_TOOLS: ReadonlySet<string> = new Set(['Read'])
const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'NotebookEdit'])

/**
 * The file a finished tool call touched, from its input and result; undefined for a tool
 * that names no file. A Write is `new` only when its result says the file was created.
 */
export const fileTouchOf = (tool: string, input: Record<string, unknown>, result: unknown): FileTouch | undefined => {
  const raw = input.file_path ?? input.notebook_path
  if (typeof raw !== 'string' || raw === '') return undefined
  const path = clipPath(raw)
  if (READ_TOOLS.has(tool)) return { path, kind: 'read' }
  if (EDIT_TOOLS.has(tool)) return { path, kind: 'edit' }
  if (tool !== 'Write') return undefined
  return { path, kind: isRecord(result) && result.type === 'create' ? 'new' : 'edit' }
}
