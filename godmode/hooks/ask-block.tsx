import { atom, read, update } from 'claude-code'
import type { AskOptions, EngineInterface, On } from 'claude-code'

import type { PendingAsk, SummaryBlock, SummaryRow } from '../types'
import { isSidePaneShown } from './pane'
import { logLines, questionText } from './ui-text'

/*
 * The summaries godmode shows before its questions (D81): the setup summary, the ticket rules,
 * the changes a setup change saves, what a reset wipes. One `$.ui.log` row per line made a wall
 * of "godmode:" rows above the prompt. Now the whole summary is drawn in godmode's side pane
 * while the question is open, and the dialog carries a short head of it: a dialog takes at most
 * 12 rows on the terminal (48 elsewhere), counted a row per line and one more per 40 columns,
 * so it shows the most important lines and says where the rest is. With no side pane up, the
 * transcript lines stay as the full summary.
 */

const askBlock = atom({ plugin: 'godmode', key: 'askBlock' } as const, null as SummaryBlock | null)
const askPending = atom({ plugin: 'godmode', key: 'askPending' } as const, null as PendingAsk | null)

/** The rows a dialog takes around the engine's own, per surface. */
export const DIALOG_ROWS = { terminal: 12, other: 48 } as const
/** The width the engine counts a dialog's text in: one more row per this many columns. */
const COUNT_COLUMNS = 40
/** An area's name is padded to the longest, up to this. */
const AREA_COLUMNS = 12
const RED = '#e5484d'
const OPEN_COLOR = '#facc15'

/** The rows a text takes in the dialog, as the engine counts them. */
export const rowsOf = (text: string) => 1 + Math.floor(text.length / COUNT_COLUMNS)

const cut = (text: string, columns: number) => (text.length <= columns ? text : `${text.slice(0, Math.max(1, columns - 1))}…`)

/** A row as one line: the area padded, the value, the source in brackets. */
export const rowLine = (row: SummaryRow, areaColumns: number) => {
  const area = areaColumns === 0 ? '' : `${row.area.slice(0, areaColumns).padEnd(areaColumns)} `
  return `${area}${row.text}${row.source === undefined ? '' : `  (${row.source})`}`
}

const areaColumnsOf = (rows: readonly SummaryRow[]) => Math.min(AREA_COLUMNS, Math.max(0, ...rows.map(row => row.area.length)))

/** One line of the dialog's head: the title, a summary row, or where the rest is. */
export type DialogLine = { kind: 'title'; text: string } | { kind: 'row'; text: string; isOpen: boolean } | { kind: 'more'; text: string }

const whereRest = (block: SummaryBlock) =>
  block.shownIn === 'pane' ? 'all of it in the godmode side pane' : block.detail !== undefined ? `all of it in ${block.detail}` : 'all of it in the lines above'

/**
 * The dialog's head for a summary, within `budget` rows: the title, then the open lines ("?",
 * asked next) first and the rest after, whole when they all fit, else each cut to one row and
 * as many as fit, then a line saying where the rest is. With the side pane showing it all, the
 * head keeps to the title and the open lines.
 */
export const dialogLines = (block: SummaryBlock, budget: number): DialogLine[] => {
  const all = block.sections.flatMap(section => section.rows)
  const areaColumns = areaColumnsOf(all)
  const rows = [...all.filter(row => row.isOpen === true), ...all.filter(row => row.isOpen !== true)]
  const listed = block.shownIn === 'pane' ? rows.filter(row => row.isOpen === true) : rows
  const title: DialogLine = { kind: 'title', text: `GODMODE  ${block.title}` }
  const whole = listed.map(row => ({ kind: 'row', text: rowLine(row, areaColumns), isOpen: row.isOpen === true }) as const)
  const isAll = listed.length === rows.length
  const used = [title, ...whole].reduce((sum, line) => sum + rowsOf(line.text), 0)
  if (isAll && used <= budget) return [title, ...whole]
  const shortTitle = { ...title, text: cut(title.text, COUNT_COLUMNS - 1) }
  const moreOf = (left: number): DialogLine => ({ kind: 'more', text: cut(`${left > 0 ? `+${left} more · ` : ''}${whereRest(block)}`, 2 * COUNT_COLUMNS - 1) })
  const room = Math.max(0, budget - rowsOf(shortTitle.text) - rowsOf(moreOf(rows.length).text))
  const shown = whole.slice(0, room).map(line => ({ ...line, text: cut(line.text, COUNT_COLUMNS - 1) }))
  return [shortTitle, ...shown, moreOf(rows.length - shown.length)]
}

/**
 * Shows `block` while `run` asks its questions: in the side pane when it is up (the transcript
 * gets one line saying so), else as transcript lines; the dialog of each of godmode's questions
 * in between carries its head. The block is taken down once `run` settles.
 */
export async function showingBlock<T>($: EngineInterface, block: Omit<SummaryBlock, 'shownIn'>, run: () => Promise<T>): Promise<T> {
  const isInPane = await isSidePaneShown($).catch(() => false)
  if (isInPane) $.ui.log(`godmode: ${block.title}: shown in the side pane.`)
  else logLines($, block.lines.join('\n'))
  const shown: SummaryBlock = { ...block, shownIn: isInPane ? 'pane' : 'log' }
  const before = await read($, askBlock)
  await update($, askBlock, () => shown)
  try {
    return await run()
  } finally {
    await update($, askBlock, current => (current === shown || JSON.stringify(current) === JSON.stringify(shown) ? before : current))
  }
}

/** Asks one of godmode's questions, marked as godmode's own so its dialog alone carries the summary. */
export async function askGodmode($: EngineInterface, question: string, options: AskOptions): Promise<string> {
  const pending: PendingAsk = { question: questionText(question), header: options.header ?? '' }
  await update($, askPending, () => pending)
  try {
    return await $.ui.ask(pending.question, options)
  } finally {
    await update($, askPending, current => (current?.question === pending.question && current.header === pending.header ? null : current))
  }
}

/** The first question a dialog draws, as its props carry it. */
const firstQuestion = (questions: readonly unknown[]): PendingAsk | undefined => {
  const first: unknown = questions[0]
  if (typeof first !== 'object' || first === null) return undefined
  const question = 'question' in first && typeof first.question === 'string' ? first.question : undefined
  const header = 'header' in first && typeof first.header === 'string' ? first.header : ''
  return question === undefined ? undefined : { question, header }
}

const isGodmodesAsk = (shown: PendingAsk | undefined, pending: PendingAsk | null) =>
  shown !== undefined && pending !== null && shown.header === pending.header && questionText(shown.question) === pending.question

/** Clears what a reload or an earlier session left. */
export async function clearAskBlock($: EngineInterface) {
  await update($, askBlock, () => null)
  await update($, askPending, () => null)
}

/** Draws the summary's head above godmode's own question, and nowhere else. */
export function registerAskBlock(on: On) {
  on('ui.render', { component: 'AskUserQuestion' }, async ($, e, next) => {
    const block = await read($, askBlock)
    if (block === null || !isGodmodesAsk(firstQuestion(e.props.questions), await read($, askPending))) return next(e)
    const engine = await next(e)
    const { Box, Text } = $.ui.resolve(e)
    const budget = e.surface === 'terminal' ? DIALOG_ROWS.terminal : DIALOG_ROWS.other
    const lines = dialogLines(block, budget)
    return (
      <Box flexDirection="column">
        {lines.map(line =>
          line.kind === 'title' ? (
            <Text bold color={RED}>
              {line.text}
            </Text>
          ) : line.kind === 'more' ? (
            <Text dimColor>{line.text}</Text>
          ) : line.isOpen ? (
            <Text color={OPEN_COLOR}>{line.text}</Text>
          ) : (
            <Text>{line.text}</Text>
          ),
        )}
        {engine}
      </Box>
    )
  })
}
