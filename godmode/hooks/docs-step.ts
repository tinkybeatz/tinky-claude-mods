import { atom, read, update } from 'claude-code'
import type { EngineInterface, ToolSpec } from 'claude-code'

import type { DispatchedAgent } from '../types'
import { askGodmode } from './ask-block'
import { DOCS_RESULTS, docsRoundKey, outsideWords, readDocsChecks, readOutsideDocs, staleLine, writeDocsCheck, writeOutsideDoc } from './docs'
import type { DocsRecord, OutsideDocs, OutsideRecord, StaleDoc, WrittenPage } from './docs'
import { createPage, pagesOn, readPage, searchPages, updatePage } from './docs-pages'
import type { Page } from './docs-pages'
import { prNumberOf } from './host'
import { headOf, loopContextOf, nextAfterReview, readVerdicts, roundLinesOfPr, ticketsOfPr } from './loop'
import type { LoopCache, LoopContext } from './loop'

/*
 * The documentation step's tools (D84). `docs_check` is the reviewer's word on which
 * documentation a change made out of date, recorded at the PR's commit like a verdict; the
 * gates in `loop.ts` wait for it. `docs_pages`, `docs_publish` and `docs_done` are the docs
 * agent's way to the documentation kept outside the code, written after the merge through
 * the rules godmode learned of the page tool (`docs-pages.ts`): the agent never calls that
 * tool itself. Every helper that takes `$` is a function declaration.
 */

// The same state as `register.tsx`'s and `loop.ts`'s atoms: `validate` reads a state source only from this file.
const isOn = atom({ plugin: 'godmode', key: 'isOn' } as const, false)
const agents = atom({ plugin: 'godmode', key: 'agents' } as const, {} as Record<string, DispatchedAgent>)
const docsWritesAllowed = atom({ plugin: 'godmode', key: 'docsWritesAllowed' } as const, false)

type Call = { agentId?: string } & Record<string, unknown>

type Served = { deny: string } | { result: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const short = (commit: string) => commit.slice(0, 7)

const textIn = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/** A PR named by number, link or `#12`, as the host takes it. */
const prRefOf = (value: unknown) => {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  return text === '' ? undefined : (prNumberOf(text) ?? text.replace(/^#/, ''))
}

export const DOCS_CHECK_TOOL: ToolSpec & { name: 'docs_check' } = {
  name: 'docs_check',
  description:
    'Record the documentation check of a PR, at its current head commit: `current` when the change leaves every document true, or `stale` with each document it made wrong and why. The reviewer records it with each review. A PR is marked ready or merged only once its documentation is current at its current commit, so a new commit needs a new check.',
  inputSchema: {
    type: 'object',
    properties: {
      pr: { type: 'string', description: 'The PR number (or the branch, on a project with no PR host).' },
      result: { type: 'string', enum: [...DOCS_RESULTS] },
      stale: {
        type: 'array',
        description: 'With `stale`: each document the change made wrong.',
        items: {
          type: 'object',
          properties: {
            doc: { type: 'string', description: 'The document: its path in the repo, with the section when one is enough.' },
            why: { type: 'string', description: 'What in it is now wrong or missing, in a line.' },
          },
          required: ['doc', 'why'],
        },
      },
      summary: { type: 'string', description: 'One or two lines: what you compared the change with.' },
    },
    required: ['pr', 'result'],
  },
  isDeferred: false,
}

export const DOCS_PAGES_TOOL: ToolSpec & { name: 'docs_pages' } = {
  name: 'docs_pages',
  description:
    'Read the project\'s documentation kept outside the code (the place setup recorded): `search` finds pages by plain words, `page` reads one page whole by its id. Read a page before you update it.',
  inputSchema: {
    type: 'object',
    properties: {
      search: { type: 'string', description: 'Plain words to look for in the pages.' },
      page: { type: 'string', description: 'A page\'s id, from a search.' },
    },
  },
  isDeferred: false,
}

export const DOCS_PUBLISH_TOOL: ToolSpec & { name: 'docs_publish' } = {
  name: 'docs_publish',
  description:
    'Write one page of the documentation kept outside the code, for a merged PR: with `page`, replace that page\'s text with `body` (its whole new text); without it, add a new page under the parent page setup recorded. godmode makes the write and logs it for the person. Nothing is ever deleted.',
  inputSchema: {
    type: 'object',
    properties: {
      pr: { type: 'string', description: 'The merged PR the page describes.' },
      page: { type: 'string', description: 'The id of the page to update; leave out to add a new page.' },
      title: { type: 'string', description: 'The page\'s title.' },
      body: { type: 'string', description: 'The page\'s whole text, as markdown, following the documenting rules.' },
      why: { type: 'string', description: 'A line saying what changed, kept as the page\'s version note.' },
    },
    required: ['pr', 'title', 'body'],
  },
  isDeferred: false,
}

export const DOCS_DONE_TOOL: ToolSpec & { name: 'docs_done' } = {
  name: 'docs_done',
  description:
    'Close the outside documentation of a merged PR: `written` once every page it needs is written with docs_publish, or `none` when the change calls for no page there, with why.',
  inputSchema: {
    type: 'object',
    properties: {
      pr: { type: 'string', description: 'The merged PR.' },
      result: { type: 'string', enum: ['written', 'none'] },
      summary: { type: 'string', description: 'One or two lines: what was written, or why nothing was needed.' },
    },
    required: ['pr', 'result'],
  },
  isDeferred: false,
}

export const DOCS_TOOLS = [DOCS_CHECK_TOOL, DOCS_PAGES_TOOL, DOCS_PUBLISH_TOOL, DOCS_DONE_TOOL] as const

const OFF = 'godmode is off, so its documentation tools do nothing. The person switches it on with `/godmode`.'

/** The loop's context for a documentation tool, or the refusal that says why there is none. */
async function contextFor($: EngineInterface, cache: LoopCache): Promise<LoopContext | string> {
  if ((await read($, isOn)) !== true) return OFF
  return (await loopContextOf($, cache)) ?? 'godmode is not set up in this project yet, so it has no documentation to check.'
}

const staleIn = (value: unknown): StaleDoc[] =>
  (Array.isArray(value) ? value : []).flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return []
    const { doc, why } = entry as { doc?: unknown; why?: unknown }
    const named = textIn(doc)
    return named === undefined ? [] : [{ doc: named, why: textIn(why) ?? 'out of date' }]
  })

/** Who may record a documentation check: a reviewer; or the dev agent, where no reviewer reviews godmode's work here. */
const mayCheck = (context: LoopContext, caller: DispatchedAgent | undefined) => {
  if (!context.settings.verdictFromReviewerOnly || caller?.role === 'reviewer') return true
  return caller?.role === 'dev' && !context.settings.isMergeGateOn
}

/** What a current check leads to: the review's own next step when the review is clean at this commit, else the review. */
async function afterCurrent($: EngineInterface, context: LoopContext, pr: string, head: string) {
  if (!context.settings.isMergeGateOn) return nextAfterReview($, context, pr)
  const verdict = (await readVerdicts($, context.project))[pr]
  if (verdict?.headCommit !== head) return ' Record your review verdict on this commit next, with review_verdict.'
  if (verdict.verdict !== 'clean') return ` The review at this commit is ${verdict.verdict}: its fix round comes first.`
  return nextAfterReview($, context, pr)
}

/** Serves `docs_check`: checks who calls, reads the PR's head commit, records the check there. */
export async function serveDocsCheck($: EngineInterface, cache: LoopCache, e: Call): Promise<Served> {
  const context = await contextFor($, cache)
  if (typeof context === 'string') return { deny: context }
  if (!context.settings.docs.isStepOn) {
    return { deny: 'The documentation step is off in this project, so there is nothing to record. `/godmode setup` (topic `docs`) turns it on.' }
  }
  const caller = e.agentId === undefined ? undefined : (await read($, agents))[e.agentId]
  if (!mayCheck(context, caller)) {
    return { deny: 'Only a reviewer agent records the documentation check, with its review, so godmode\'s own work is never cleared by the agent that wrote it or by the PM. Dispatch a godmode:reviewer on the PR.' }
  }
  const pr = prRefOf(e.pr)
  if (pr === undefined) return { deny: '`pr` is required: the PR number.' }
  const result = DOCS_RESULTS.find(candidate => candidate === e.result)
  if (result === undefined) return { deny: `\`${String(e.result)}\` is not a result; use one of ${DOCS_RESULTS.join(', ')}.` }
  const stale = staleIn(e.stale)
  if (result === 'stale' && stale.length === 0) return { deny: 'A `stale` check lists each document the change made wrong in `stale`, with why. Nothing was recorded.' }
  const head = await headOf($, context, pr)
  if ('error' in head) return { deny: `${head.error}, so no documentation check was recorded.` }
  const summary = textIn(e.summary)
  const record: DocsRecord = {
    result,
    commit: head.head,
    at: new Date(await $.clock.now()).toISOString(),
    ...(e.agentId === undefined ? {} : { agentId: e.agentId }),
    ...(result === 'stale' ? { stale } : {}),
    ...(summary === undefined ? {} : { summary }),
  }
  await writeDocsCheck($, context.project, pr, record)
  if (result === 'current') {
    return { result: `Recorded: the documentation is current for PR #${pr} at ${short(head.head)}.${await afterCurrent($, context, pr, head.head)}` }
  }
  const rounds = await roundLinesOfPr($, context, pr, docsRoundKey(pr, record))
  return {
    result: `Recorded: documentation is out of date for PR #${pr} at ${short(head.head)}: ${staleLine(stale)}. The PR stays a draft. The PM sends this list to the ticket's dev agent, who updates each document in this PR by the documenting rules; then the new commit is reviewed and the documentation checked again.${rounds}`,
  }
}

// ---------------------------------------------------------------------------
// Documentation outside the code

const NO_OUTSIDE = 'This project keeps no documentation outside the code for godmode: `/godmode setup` (topic `docs`) names the place.'

/** The outside documentation's settings and the agent calling, or the refusal. */
async function outsideFor($: EngineInterface, cache: LoopCache, e: Call): Promise<{ context: LoopContext; outside: OutsideDocs; caller: DispatchedAgent | undefined } | string> {
  const context = await contextFor($, cache)
  if (typeof context === 'string') return context
  const { outside } = context.settings.docs
  if (outside === undefined) return NO_OUTSIDE
  const caller = e.agentId === undefined ? undefined : (await read($, agents))[e.agentId]
  return { context, outside, caller }
}

const pageLine = (page: Page) => `- ${page.id}: ${page.title ?? '(no title)'}${page.space === undefined ? '' : ` [${page.space}]`}${page.link === undefined ? '' : ` ${page.link}`}`

/** The most of a page's text a read hands back. */
const BODY_LIMIT = 30_000

/** Serves `docs_pages`: a search of the outside documentation, or one page read whole. */
export async function serveDocsPages($: EngineInterface, cache: LoopCache, e: Call): Promise<Served> {
  const found = await outsideFor($, cache, e)
  if (typeof found === 'string') return { deny: found }
  const { context, outside } = found
  const id = textIn(e.page)
  const words = textIn(e.search)
  if (id === undefined && words === undefined) return { deny: 'Give `search` (plain words) or `page` (a page\'s id).' }
  try {
    const pages = await pagesOn($, outside, context.project)
    if (id !== undefined) {
      const page = await readPage($, pages, id)
      if (page === undefined) return { deny: `godmode read no page ${id} in ${outside.name}.` }
      const body = page.body ?? ''
      return { result: [`Page ${pageLine(page).slice(2)}`, body === '' ? '(godmode read no text for this page)' : body.length > BODY_LIMIT ? `${body.slice(0, BODY_LIMIT)}\n... (cut at ${BODY_LIMIT} characters)` : body].join('\n') }
    }
    const rows = await searchPages($, pages, words ?? '', outside.space)
    if (rows.length === 0) return { result: `No page of ${outsideWords(outside)} holds "${words ?? ''}".` }
    return { result: [`Pages of ${outside.name} holding "${words ?? ''}":`, ...rows.map(pageLine)].join('\n') }
  } catch (error) {
    return { deny: `godmode could not read ${outside.name}: ${messageOf(error)}` }
  }
}

/** A record with no failure left on it: the last write worked, or the PR is closed. */
const cleared = ({ error: _error, ...record }: OutsideRecord): OutsideRecord => record

/** A merged PR's record, made on the spot when the docs agent was dispatched on the person's ask. */
async function recordFor($: EngineInterface, context: LoopContext, pr: string): Promise<OutsideRecord> {
  const kept = (await readOutsideDocs($, context.project))[pr]
  if (kept !== undefined) return kept
  const found = await ticketsOfPr($, context, pr)
  return { pr, tickets: 'error' in found ? [] : found.tickets.map(ticket => ticket.id), at: new Date(await $.clock.now()).toISOString(), state: 'waiting', pages: [] }
}

/** Whether a PR merged: a page describes merged work only. Undefined when the host cannot say. */
async function isMerged($: EngineInterface, context: LoopContext, pr: string) {
  const result = await $.process.run(['gh', 'pr', 'view', pr, '--json', 'state'], { cwd: context.project.root }).catch(() => undefined)
  if (result?.exitCode !== 0) return undefined
  try {
    const state: unknown = (JSON.parse(result.stdout) as { state?: unknown }).state
    return typeof state === 'string' ? state.toUpperCase() === 'MERGED' : undefined
  } catch {
    return undefined
  }
}

/**
 * The person's yes before the first write outside the code of a session, when they are
 * careful (D84): they opted in at setup, and still see what is about to be written. Resolves
 * whether the write may go on.
 */
async function writeAllowed($: EngineInterface, context: LoopContext, outside: OutsideDocs, what: string) {
  if (context.settings.care !== 'careful' || (await read($, docsWritesAllowed)) === true) return true
  let answer: string
  try {
    answer = await askGodmode($, `godmode is about to write documentation into ${outsideWords(outside)}: ${what}. You asked for this at setup; allow godmode's documentation writes there for this session?`, {
      options: ['Allow this session', 'Not now'],
      header: 'Docs write',
    })
  } catch {
    return false
  }
  if (answer !== 'Allow this session') return false
  await update($, docsWritesAllowed, () => true)
  return true
}

const sameSpace = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Whether two space names are the same kind of name, so they can be compared: both numbers, or both keys. */
const comparable = (a: string, b: string) => /^\d+$/.test(a.trim()) === /^\d+$/.test(b.trim())

/** Serves `docs_publish`: one page written outside the code, for a merged PR, through the learned rules. */
export async function serveDocsPublish($: EngineInterface, cache: LoopCache, e: Call): Promise<Served> {
  const found = await outsideFor($, cache, e)
  if (typeof found === 'string') return { deny: found }
  const { context, outside, caller } = found
  if (caller?.role !== 'docs') return { deny: 'Only godmode\'s docs agent writes the documentation outside the code: dispatch a godmode:docs agent on the merged PR.' }
  const pr = prRefOf(e.pr)
  const title = textIn(e.title)
  const body = typeof e.body === 'string' ? e.body : ''
  if (pr === undefined || title === undefined || body.trim() === '') return { deny: '`pr`, `title` and `body` are all required. Nothing was written.' }
  if ((await isMerged($, context, pr)) === false) {
    return { deny: `PR #${pr} has not merged, and the documentation outside the code describes merged work only. Nothing was written; it is written once the PR merges.` }
  }
  const id = textIn(e.page)
  const isNew = id === undefined
  if (isNew && outside.parent === undefined) {
    return { deny: `Setup names no page for new documentation to go under in ${outside.name}, so godmode adds none: update an existing page (give \`page\`), or tell the PM that \`/godmode setup\` (topic \`docs\`) names the parent page. Nothing was written.` }
  }
  const record = await recordFor($, context, pr)
  const failed = async (why: string): Promise<Served> => {
    await writeOutsideDoc($, context.project, { ...record, state: record.pages.length > 0 ? 'written' : 'failed', error: why })
    $.ui.log(`godmode: could not write the page "${title}" in ${outside.name} for PR #${pr}: ${why}. Nothing else is held up; ask for it again when you want it retried.`)
    return { deny: `godmode could not write "${title}" in ${outside.name}: ${why}. The merge is not affected. Stop and report this to the PM in a line; the person asks for another try when they want one.` }
  }
  try {
    const pages = await pagesOn($, outside, context.project)
    const current = isNew ? undefined : await readPage($, pages, id)
    if (!isNew && current === undefined) return { deny: `godmode read no page ${id} in ${outside.name}, so it updated nothing. Find the page with docs_pages first.` }
    // A page outside the space setup named is not godmode's to change.
    if (current?.space !== undefined && outside.space !== undefined && comparable(current.space, outside.space) && !sameSpace(current.space, outside.space)) {
      return { deny: `The page ${id} is in ${current.space}, outside the ${outside.space} that setup named, so godmode leaves it alone. Nothing was written.` }
    }
    const what = isNew ? `a new page "${title}" for PR #${pr}` : `an update of "${current?.title ?? title}" for PR #${pr}`
    if (!(await writeAllowed($, context, outside, what))) {
      await writeOutsideDoc($, context.project, { ...record, error: 'the person said not now' })
      return { deny: 'The person did not allow the documentation write just now. Nothing was written and nothing is held up: stop and report that in a line.' }
    }
    const why = textIn(e.why) ?? `Updated for PR #${pr}`
    const write = { title, body, message: why }
    const written = current === undefined ? await createPage($, pages, { parent: outside.parent ?? '', ...(outside.space === undefined ? {} : { space: outside.space }) }, write) : await updatePage($, pages, current, write)
    const page: WrittenPage = { title, ...(written?.link === undefined ? {} : { link: written.link }), isNew }
    await writeOutsideDoc($, context.project, { ...cleared(record), state: 'written', pages: [...record.pages, page] })
    $.ui.log(`godmode: ${isNew ? 'added' : 'updated'} the page "${title}" in ${outside.name} for PR #${pr}${page.link === undefined ? '' : `: ${page.link}`}`)
    return { result: `${isNew ? 'Added' : 'Updated'} "${title}" in ${outside.name}${page.link === undefined ? '' : ` (${page.link})`}${written?.id === undefined || !isNew ? '' : `, page ${written.id}`}. Close the PR's documentation with docs_done once every page it needs is written.` }
  } catch (error) {
    return failed(messageOf(error))
  }
}

/** Serves `docs_done`: the outside documentation of a merged PR is written, or needs nothing. */
export async function serveDocsDone($: EngineInterface, cache: LoopCache, e: Call): Promise<Served> {
  const found = await outsideFor($, cache, e)
  if (typeof found === 'string') return { deny: found }
  const { context, outside, caller } = found
  if (caller !== undefined && caller.role !== 'docs') return { deny: 'godmode\'s docs agent closes a PR\'s outside documentation, or the PM on the person\'s word.' }
  const pr = prRefOf(e.pr)
  if (pr === undefined) return { deny: '`pr` is required: the merged PR.' }
  const record = await recordFor($, context, pr)
  const summary = textIn(e.summary)
  if (e.result === 'written') {
    if (record.pages.length === 0) return { deny: `No page was written for PR #${pr} yet: write each with docs_publish, or close it as \`none\` with why.` }
    await writeOutsideDoc($, context.project, { ...cleared(record), state: 'written', ...(summary === undefined ? {} : { summary }) })
    return { result: `PR #${pr}'s documentation in ${outside.name} is written: ${record.pages.map(page => `"${page.title}"`).join(', ')}. Report that in a line.` }
  }
  if (e.result !== 'none') return { deny: `\`${String(e.result)}\` is not a result; use written or none.` }
  await writeOutsideDoc($, context.project, { ...cleared(record), state: record.pages.length > 0 ? 'written' : 'none', ...(summary === undefined ? {} : { summary }) })
  return { result: `PR #${pr} needs no page in ${outside.name}${summary === undefined ? '' : `: ${summary}`}. Report that in a line.` }
}
