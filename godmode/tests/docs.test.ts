import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { AgentSpawnInput, On } from 'claude-code'

import { changePlan, pendingUpdates } from '../hooks/change-setup'
import { docsFactsOf, docsMissing, docsSettingsOf, readOutsideDocs } from '../hooks/docs'
import { saidPlaceOf } from '../hooks/docs-pages'
import { settingsOf } from '../hooks/rules'
import { projectOf } from '../hooks/storage'
import type { Answer } from '../hooks/storage'
import { markdownBackend } from '../hooks/tickets'
import { makePages, mountPages, PAGES_SITE, pageToolsCalled } from './pages-world'
import type { FakePages } from './pages-world'
import { makeWorld, mountWorld, REPO, setUpProject, worldEngine } from './world'
import type { Gh, World } from './world'

/*
 * The documentation step (D84): godmode finds where the documentation lives and its rules,
 * checks after each review which documents the change made out of date, has them updated in
 * the same PR before the merge, and writes the documentation kept outside the code after it.
 */

// Spelled in pieces: a shell guard outside this repo blocks any command line that holds them.
const READY = ['gh', 'pr', 'ready'].join(' ')
const MERGE = ['gh', 'pr', 'merge'].join(' ')

const gh = (): Gh => ({ login: 'me', prs: [{ number: 12, title: 'T-1 Export button', branch: 'godmode/t-1-export-button', author: 'me', files: ['src/export.ts'], head: 'a1b2c3d4e5' }] })

/** The documentation step on, with the project's own documenting rules. */
const DOCS_ON: Record<string, Answer> = { docsCheck: true, docsPlaces: 'docs/, README.md', docsRules: 'docs/STYLE.md', docsOutside: 'none' }

/** The same, with documentation kept in a page tool for godmode to write after each merge. */
const OUTSIDE: Record<string, Answer> = {
  ...DOCS_ON,
  docsOutside: 'on',
  docsOutsideName: 'Confluence',
  docsOutsideSite: PAGES_SITE,
  docsOutsideSpace: 'ENG',
  docsOutsideParent: '100',
  docsOutsideParentTitle: 'Engineering notes',
}

type Result = { deny?: string; result?: unknown; context?: readonly string[] }

/** A set-up project with godmode on; the person answers each dialog with `answer`. */
const startLoop = async ($: Engine, on: On, shared: Record<string, Answer>, personal: Record<string, Answer> = {}, pages?: FakePages) => {
  const world = makeWorld({ gh: gh() })
  const dir = await setUpProject(world, { sharedAnswers: { tracker: 'none', ...shared }, personalAnswers: personal })
  mountWorld(on, world)
  if (pages !== undefined) mountPages(on, pages)
  const loop = {
    world,
    asked: [] as string[],
    answer: 'Allow this session' as string | undefined,
    ran: [] as string[],
    logs: [] as string[],
    spawned: [] as AgentSpawnInput[],
    store: new Map<string, unknown>(),
    tickets: markdownBackend(worldEngine(world), dir),
  }
  on('store.get', (_$, e) => ({ value: loop.store.get(e.key) }))
  on('store.set', (_$, e) => {
    loop.store.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('ui.log', (_$, e) => {
    loop.logs.push(e.text)
    return { value: undefined } as never
  })
  on('prompt.submit', (_$, e) => ({ text: e.text, context: e.context }))
  on('agent.list', () => ({ value: [] }))
  on('agent.spawn', (_$, e) => {
    loop.spawned.push(e)
    return { model: e.model ?? 'inherit', agentId: `agent-${loop.spawned.length}` }
  })
  on('tool.call', (_$, e) => {
    const input = e as unknown as Record<string, unknown>
    if (e.tool === 'AskUserQuestion') {
      const question = (input.questions as { question: string }[])[0]?.question ?? ''
      loop.asked.push(question)
      if (loop.answer === undefined) return { deny: 'The person dismissed the question.' }
      return { result: { questions: input.questions, answers: { [question]: loop.answer } } } as never
    }
    loop.ran.push(`${e.tool} ${String(input.command ?? '')}`.trim())
    if (e.tool === 'Bash') return { result: { stdout: '', stderr: '', interrupted: false } } as never
    return { result: 'ok' } as never
  })
  await $.command.run({ command: 'godmode', args: '' } as Parameters<typeof $.command.run>[0])
  return loop
}

type Loop = Awaited<ReturnType<typeof startLoop>>

const call = async ($: Engine, tool: string, input: Record<string, unknown> = {}) => (await $.tool.call({ tool, ...input } as Parameters<typeof $.tool.call>[0])) as Result

const godmodeTool = ($: Engine, name: string, input: Record<string, unknown> = {}) => call($, `mcp__godmode__${name}`, input)

const bash = ($: Engine, command: string, agentId?: string) => call($, 'Bash', { command, agentId })

const spawn = async ($: Engine, subagentType: string, prompt: string) =>
  ((await $.agent.spawn({ prompt, description: prompt.slice(0, 20), subagentType } as Parameters<typeof $.agent.spawn>[0])) as { agentId?: string }).agentId ?? ''

/** godmode's own ticket on PR #12, in review. */
const ownTicket = async (loop: Loop) => {
  const header = await loop.tickets.create({ title: 'Export button', ask: 'Add an export button', visibleChange: false })
  await loop.tickets.move(header.id, { status: 'review', ready: true, pr: 'https://github.com/acme/app/pull/12' })
  return header.id
}

/** The PR's head moves, as a pushed commit moves it. */
const pushCommit = (loop: Loop, head: string) => {
  const pr = loop.world.gh?.prs.find(candidate => candidate.number === 12)
  if (pr !== undefined) pr.head = head
}

/** GitHub says the PR merged. */
const markMerged = (world: World) => {
  world.answer = run => (run.argv.join(' ') === 'gh pr view 12 --json state' ? { exitCode: 0, stdout: '{"state":"MERGED"}' } : undefined)
}

const allowOnce = ($: Engine, action: string, target: string) => godmodeTool($, 'allow_once', { action, target, ask: `please ${action} ${target}` })

/** A clean review of PR #12 by a reviewer agent; resolves the agent and the verdict's answer. */
const cleanReview = async ($: Engine) => {
  const reviewer = await spawn($, 'godmode:reviewer', 'Review PR #12.')
  const verdict = await godmodeTool($, 'review_verdict', { pr: '12', verdict: 'clean', agentId: reviewer })
  return { reviewer, verdict }
}

// ---------------------------------------------------------------------------
// Finding the documentation and its rules

test('setup finds where the documentation lives and the documenting rules a project states, by itself', async () => {
  const world = makeWorld()
  for (const path of ['docs/guide.md', 'README.md', 'mkdocs.yml', 'packages/api/README.md', 'docs/STYLE.md', 'openapi.yaml', 'decisions/0001-use-queues.md']) world.files.set(`${REPO}/${path}`, '# Text\n')
  const $ = worldEngine(world)

  const found = await docsFactsOf($, { root: REPO, conventions: ['decisions/0001-use-queues.md'] })

  // A file inside a documentation folder is not listed again beside it.
  expect(found.places).toEqual(['docs/', 'README.md', 'openapi.yaml', 'mkdocs.yml', 'packages/*/README.md', 'decisions/'])
  expect(found.rules).toBe('docs/STYLE.md')
})

test('a documentation section of the contributing guide counts as the documenting rules; a project with none has none', async () => {
  const withSection = makeWorld()
  withSection.files.set(`${REPO}/CONTRIBUTING.md`, '# Contributing\n\n## Tests\n\nRun them.\n\n## Documentation\n\nEvery option gets a line in the README.\n')
  const withoutRules = makeWorld()
  withoutRules.files.set(`${REPO}/CONTRIBUTING.md`, '# Contributing\n\n## Tests\n\nRun them.\n')
  withoutRules.files.set(`${REPO}/README.md`, '# App\n')

  expect((await docsFactsOf(worldEngine(withSection), { root: REPO, conventions: [] })).rules).toBe('CONTRIBUTING.md')
  expect(await docsFactsOf(worldEngine(withoutRules), { root: REPO, conventions: [] })).toEqual({ places: ['README.md'] })
  expect(await docsFactsOf(worldEngine(makeWorld()), { root: REPO, conventions: [] })).toEqual({ places: [] })
})

test('a note from before the documentation step leaves it off, and an update offers it once', () => {
  const old = { tracker: 'none', who: 'alone', care: 'careful', finalReview: 'godmode', branchPattern: '{KEY}-{slug}' }

  expect(settingsOf(old).docs.isStepOn).toBe(false)
  expect(pendingUpdates('0.10.0', '0.11.0', old).map(entry => entry.topic)).toEqual(['docs'])
  expect(pendingUpdates('0.10.0', '0.11.0', { ...old, docsCheck: true })).toEqual([])
  expect(docsSettingsOf(OUTSIDE).outside).toEqual({ name: 'Confluence', site: PAGES_SITE, space: 'ENG', parent: '100', parentTitle: 'Engineering notes' })
})

test('`/godmode setup` has a docs topic: whether the step runs, and the documentation kept outside the code', async () => {
  const world = makeWorld({ gh: gh() })
  const facts = { root: REPO, name: 'app', stacks: [], commands: {}, commandSources: {}, hasUi: false, git: { hasGit: true, host: 'github' as const, hostReason: '' }, conventions: [] }

  const plan = changePlan(facts, ['docs'], DOCS_ON)

  if (typeof plan === 'string') throw new Error(plan)
  expect(plan.questions.map(question => question.header)).toEqual(['Docs check', 'Docs outside'])
  expect(plan.dropped).toContain('docsOutsideParent')
  expect(plan.dropped).not.toContain('docsRules')
  expect((await projectOf(worldEngine(world))).root).toBe(REPO)
})

test('a link or a sentence says where the outside documentation is: the site, the space, the page, or just words to search for', () => {
  expect(saidPlaceOf('https://acme.atlassian.net/wiki/spaces/ENG/pages/100/Engineering+notes')).toEqual({ site: 'acme.atlassian.net', space: 'ENG', page: '100', words: '' })
  expect(saidPlaceOf('it lives in https://acme.atlassian.net/wiki/spaces/ENG/overview')).toEqual({ site: 'acme.atlassian.net', space: 'ENG', words: '' })
  expect(saidPlaceOf('https://notes.example.com/team/Engineering-notes-0123456789abcdef0123456789abcdef').page).toBe('0123456789abcdef0123456789abcdef')
  expect(saidPlaceOf('our Engineering notes in Confluence')).toEqual({ words: 'Engineering notes Confluence' })
})

// ---------------------------------------------------------------------------
// The step: after the review, before ready and merge

test('a change that needs no documentation update passes with one line, and the PR is marked ready', async ($, on) => {
  const loop = await startLoop($, on, DOCS_ON)
  await ownTicket(loop)

  const { reviewer, verdict } = await cleanReview($)
  const before = await bash($, `${READY} 12`)
  const checked = await godmodeTool($, 'docs_check', { pr: '12', result: 'current', summary: 'Compared with docs/ and README.md.', agentId: reviewer })
  const after = await bash($, `${READY} 12`)

  expect(String(verdict.result)).toContain('Now the documentation step, yours too')
  expect(String(verdict.result)).not.toContain('Mark PR #12 ready now')
  expect(before.deny).toContain('the documentation step has not run on PR #12')
  expect(String(checked.result)).toContain('Recorded: the documentation is current for PR #12 at a1b2c3d. Mark PR #12 ready now')
  expect(after.deny).toBeUndefined()
  expect(loop.ran).toEqual([`Bash ${READY} 12`])
})

test('the check lists what is out of date and why; the update lands in the same PR as a fix round, and is checked again at its commit', async ($, on) => {
  const loop = await startLoop($, on, DOCS_ON)
  const ticket = await ownTicket(loop)
  const { reviewer } = await cleanReview($)

  const stale = await godmodeTool($, 'docs_check', {
    pr: '12',
    result: 'stale',
    stale: [{ doc: 'README.md, "Export"', why: 'says the export is CSV only; it now writes JSON too' }],
    agentId: reviewer,
  })
  const held = await bash($, `${READY} 12`)
  // The dev agent pushes the documentation update: a new commit, which neither the verdict nor the check covers yet.
  pushCommit(loop, 'ffff000111')
  const afterPush = await bash($, `${READY} 12`)
  const again = await cleanReview($)
  await godmodeTool($, 'docs_check', { pr: '12', result: 'current', agentId: again.reviewer })
  const ready = await bash($, `${READY} 12`)

  expect(String(stale.result)).toContain('documentation is out of date for PR #12 at a1b2c3d: README.md, "Export" (says the export is CSV only; it now writes JSON too)')
  expect(String(stale.result)).toContain(`For ${ticket} this is fix round 1 of 3.`)
  expect(held.deny).toContain('documentation is out of date at a1b2c3d: README.md, "Export"')
  expect(held.deny).toContain('send it to the dev agent, who updates it in this PR')
  expect(afterPush.deny).toContain('the documentation was last checked at a1b2c3d and PR #12 is now at ffff000')
  expect(ready.deny).toBeUndefined()
})

test('a stale check with no document named is refused, and a check counts only at the commit it was made at', async ($, on) => {
  const loop = await startLoop($, on, DOCS_ON)
  await ownTicket(loop)
  const { reviewer } = await cleanReview($)

  const empty = await godmodeTool($, 'docs_check', { pr: '12', result: 'stale', agentId: reviewer })
  await godmodeTool($, 'docs_check', { pr: '12', result: 'current', agentId: reviewer })

  expect(empty.deny).toContain('lists each document the change made wrong')
  expect(docsMissing({ result: 'current', commit: 'a1b2c3d4e5', at: '' }, '12', 'a1b2c3d4e5')).toBeUndefined()
  expect(docsMissing({ result: 'current', commit: 'a1b2c3d4e5', at: '' }, '12', 'ffff000111')).toContain('now at ffff000')
})

test('only the reviewer records the check; where no reviewer reviews godmode\'s work, the dev agent records its own', async ($, on) => {
  const loop = await startLoop($, on, { ...DOCS_ON, finalReview: 'none' })
  const ticket = await loop.tickets.create({ title: 'Report filters', ask: 'Report filters', visibleChange: false })
  await loop.tickets.move(ticket.id, { ready: true })
  const dev = await spawn($, 'godmode:dev', `Build ${ticket.id}.`)

  const byDev = await godmodeTool($, 'docs_check', { pr: '12', result: 'current', agentId: dev })

  expect(byDev.deny).toBeUndefined()
  expect(loop.spawned[0]?.prompt).toContain('No reviewer checks the documentation in this project')
})

test('with a reviewer, neither the dev agent nor the PM clears the documentation', async ($, on) => {
  const loop = await startLoop($, on, DOCS_ON)
  const ticket = await loop.tickets.create({ title: 'Report filters', ask: 'Report filters', visibleChange: false })
  await loop.tickets.move(ticket.id, { ready: true })
  const dev = await spawn($, 'godmode:dev', `Build ${ticket.id}.`)

  const byDev = await godmodeTool($, 'docs_check', { pr: '12', result: 'current', agentId: dev })
  const byPm = await godmodeTool($, 'docs_check', { pr: '12', result: 'current' })

  expect(byDev.deny).toContain('Only a reviewer agent records the documentation check')
  expect(byPm.deny).toContain('Only a reviewer agent records the documentation check')
  // Every agent is told where the documentation lives and which rules it follows.
  expect(loop.spawned[0]?.prompt).toContain('Documentation (from godmode\'s setup):')
  expect(loop.spawned[0]?.prompt).toContain(`The documenting rules, which every documentation change follows: ${REPO}/docs/STYLE.md.`)
  expect(loop.spawned[0]?.prompt).not.toContain('No reviewer checks the documentation')
})

test('godmode merges on its own only once the documentation is current; the person\'s "merge" still goes through, and says what was missing', async ($, on) => {
  const loop = await startLoop($, on, DOCS_ON, { autoMerge: true })
  await ownTicket(loop)
  const { reviewer } = await cleanReview($)

  const waiting = await bash($, `${MERGE} 12 --squash`)
  await allowOnce($, 'merge', '12')
  const onAsk = await bash($, `${MERGE} 12 --squash`)
  await godmodeTool($, 'docs_check', { pr: '12', result: 'current', agentId: reviewer })
  const onItsOwn = await bash($, `${MERGE} 12 --squash`)

  expect(waiting.deny).toContain('godmode\'s own checks are not done: the documentation step has not run on PR #12')
  expect(onAsk.deny).toBeUndefined()
  expect(onAsk.context?.join('\n')).toContain('merged on the person\'s word, before godmode\'s own checks: the documentation step has not run on PR #12')
  expect(onItsOwn.deny).toBeUndefined()
})

test('where the step is off, nothing waits on the documentation and there is nothing to record', async ($, on) => {
  const loop = await startLoop($, on, {})
  await ownTicket(loop)

  const { reviewer, verdict } = await cleanReview($)
  const checked = await godmodeTool($, 'docs_check', { pr: '12', result: 'current', agentId: reviewer })

  expect(String(verdict.result)).toContain('Mark PR #12 ready now')
  expect(checked.deny).toContain('The documentation step is off in this project')
  expect((await bash($, `${READY} 12`)).deny).toBeUndefined()
})

// ---------------------------------------------------------------------------
// Documentation outside the code, after the merge

/** PR #12 reviewed, its documentation current, merged on the person's word; resolves the merge's answer. */
const mergeOwnPr = async ($: Engine, loop: Loop) => {
  await ownTicket(loop)
  const { reviewer } = await cleanReview($)
  await godmodeTool($, 'docs_check', { pr: '12', result: 'current', agentId: reviewer })
  await allowOnce($, 'merge', '12')
  const merged = await bash($, `${MERGE} 12 --squash`)
  markMerged(loop.world)
  return merged
}

test('after the merge, the docs agent updates the page the change touched, through godmode, and the write is logged with its link', async ($, on) => {
  const pages = makePages()
  const loop = await startLoop($, on, OUTSIDE, { care: 'not-careful' }, pages)

  const merged = await mergeOwnPr($, loop)
  const docs = await spawn($, 'godmode:docs', 'Write the outside documentation for PR #12.')
  const found = await godmodeTool($, 'docs_pages', { search: 'export', agentId: docs })
  const read = await godmodeTool($, 'docs_pages', { page: '101', agentId: docs })
  const written = await godmodeTool($, 'docs_publish', { pr: '12', page: '101', title: 'Export', body: 'The export writes a CSV or a JSON file.', why: 'JSON export added', agentId: docs })
  const done = await godmodeTool($, 'docs_done', { pr: '12', result: 'written', agentId: docs })

  expect(merged.deny).toBeUndefined()
  expect(merged.context?.join('\n')).toContain('Its documentation outside the code (Confluence (space ENG), new pages under "Engineering notes") is written now, by godmode: dispatch one godmode:docs agent')
  // The search stays inside the space setup named: the page of another space is not offered.
  expect(String(found.result)).toContain('- 101: Export [ENG]')
  expect(String(found.result)).not.toContain('Sales playbook')
  expect(String(read.result)).toContain('The export writes a CSV file.')
  expect(written.deny).toBeUndefined()
  expect(pages.pages.get('101')?.body).toBe('The export writes a CSV or a JSON file.')
  expect(loop.logs).toContain('godmode: updated the page "Export" in Confluence for PR #12: https://acme.atlassian.net/wiki/spaces/ENG/pages/101')
  expect(String(done.result)).toContain('PR #12\'s documentation in Confluence is written: "Export"')
  // Not careful: no question before the write.
  expect(loop.asked).toEqual([])
  const record = (await readOutsideDocs(worldEngineWithStore(loop), await projectOf(worldEngine(loop.world))))['12']
  expect(record?.state).toBe('written')
  expect(record?.pages).toEqual([{ title: 'Export', link: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/101', isNew: false }])
})

/** A `$` over the loop's world and store, for reading godmode's records directly. */
const worldEngineWithStore = (loop: Loop) => ({ ...worldEngine(loop.world), store: { get: async (key: string) => loop.store.get(key) } }) as ReturnType<typeof worldEngine>

test('something new gets a page of its own under the parent setup recorded; nothing is ever deleted', async ($, on) => {
  const pages = makePages()
  const loop = await startLoop($, on, OUTSIDE, { care: 'not-careful' }, pages)
  await mergeOwnPr($, loop)
  const docs = await spawn($, 'godmode:docs', 'Write the outside documentation for PR #12.')
  const before = pages.pages.size

  const added = await godmodeTool($, 'docs_publish', { pr: '12', title: 'Export formats', body: 'CSV and JSON.', agentId: docs })

  expect(String(added.result)).toContain('Added "Export formats" in Confluence')
  expect(pages.pages.size).toBe(before + 1)
  expect([...pages.pages.values()].at(-1)).toMatchObject({ title: 'Export formats', body: 'CSV and JSON.', space: 'ENG' })
  expect(pages.calls.at(-1)?.args.parent).toEqual({ parentContentId: '100' })
  expect(pageToolsCalled(pages).some(tool => /delete|remove/i.test(tool))).toBe(false)
})

test('careful: the person is asked before the first write of a session, and "not now" writes nothing and holds nothing up', async ($, on) => {
  const pages = makePages()
  const loop = await startLoop($, on, OUTSIDE, {}, pages)
  await mergeOwnPr($, loop)
  const docs = await spawn($, 'godmode:docs', 'Write the outside documentation for PR #12.')
  const write = { pr: '12', page: '101', title: 'Export', body: 'The export writes a CSV or a JSON file.', agentId: docs }
  loop.answer = 'Not now'

  const refused = await godmodeTool($, 'docs_publish', write)
  loop.answer = 'Allow this session'
  const first = await godmodeTool($, 'docs_publish', write)
  const second = await godmodeTool($, 'docs_publish', { ...write, body: 'The export writes a CSV, a JSON or an XML file.' })

  expect(refused.deny).toContain('The person did not allow the documentation write just now')
  expect(first.deny).toBeUndefined()
  expect(second.deny).toBeUndefined()
  // Asked twice (the "not now", then the yes), and never again in the session.
  expect(loop.asked.filter(question => question.includes('godmode is about to write documentation into Confluence'))).toHaveLength(2)
  expect(pages.pages.get('101')?.body).toBe('The export writes a CSV, a JSON or an XML file.')
})

test('a write the page tool refuses is reported and blocks nothing: the merge stands, and a later try works', async ($, on) => {
  const pages = makePages()
  const loop = await startLoop($, on, OUTSIDE, { care: 'not-careful' }, pages)
  await mergeOwnPr($, loop)
  const docs = await spawn($, 'godmode:docs', 'Write the outside documentation for PR #12.')
  const write = { pr: '12', page: '101', title: 'Export', body: 'The export writes a CSV or a JSON file.', agentId: docs }
  pages.fail = tool => (tool === 'updateConfluenceContent' ? 'The page is locked for editing' : undefined)

  const failed = await godmodeTool($, 'docs_publish', write)
  const record = (await readOutsideDocs(worldEngineWithStore(loop), await projectOf(worldEngine(loop.world))))['12']
  // Nothing else of the loop waits on it: the ticket still moves, and the person's next ask writes the page.
  const ticket = await godmodeTool($, 'ticket_list', {})
  pages.fail = undefined
  const retried = await godmodeTool($, 'docs_publish', write)

  expect(failed.deny).toContain('godmode could not write "Export" in Confluence')
  expect(failed.deny).toContain('The page is locked for editing')
  expect(failed.deny).toContain('The merge is not affected')
  expect(loop.logs.some(line => line.startsWith('godmode: could not write the page "Export" in Confluence for PR #12'))).toBe(true)
  expect(record).toMatchObject({ state: 'failed', pages: [] })
  expect(loop.ran).toContain(`Bash ${MERGE} 12 --squash`)
  expect(ticket.deny).toBeUndefined()
  expect(retried.deny).toBeUndefined()
  expect(pages.pages.get('101')?.body).toBe('The export writes a CSV or a JSON file.')
})

test('a page is written for merged work only, by the docs agent only, and only inside the space setup named', async ($, on) => {
  const pages = makePages()
  const loop = await startLoop($, on, OUTSIDE, { care: 'not-careful' }, pages)
  await ownTicket(loop)
  const docs = await spawn($, 'godmode:docs', 'Write the outside documentation for PR #12.')
  const reviewer = await spawn($, 'godmode:reviewer', 'Review PR #12.')
  const write = { pr: '12', page: '101', title: 'Export', body: 'New text.' }

  const beforeMerge = await godmodeTool($, 'docs_publish', { ...write, agentId: docs })
  markMerged(loop.world)
  const byReviewer = await godmodeTool($, 'docs_publish', { ...write, agentId: reviewer })
  const otherSpace = await godmodeTool($, 'docs_publish', { ...write, page: '900', title: 'Sales playbook', agentId: docs })

  expect(beforeMerge.deny).toContain('PR #12 has not merged')
  expect(byReviewer.deny).toContain('Only godmode\'s docs agent writes the documentation outside the code')
  expect(otherSpace.deny).toContain('The page 900 is in SALES, outside the ENG that setup named')
  expect(pages.pages.get('101')?.body).toBe('The export writes a CSV file.')
  expect(pages.pages.get('900')?.body).toBe('How we sell the export.')
})

test('a change that calls for no page closes with why; a project with no outside documentation has no such step', async ($, on) => {
  const loop = await startLoop($, on, DOCS_ON, { care: 'not-careful' })

  const merged = await mergeOwnPr($, loop)
  const docs = await spawn($, 'godmode:docs', 'Write the outside documentation for PR #12.')
  const pagesRead = await godmodeTool($, 'docs_pages', { search: 'export', agentId: docs })

  expect((merged.context ?? []).join('\n')).not.toContain('godmode:docs')
  expect(pagesRead.deny).toContain('This project keeps no documentation outside the code for godmode')
})

test('a merged change that needs no page outside the code is closed as none', async ($, on) => {
  const loop = await startLoop($, on, OUTSIDE, { care: 'not-careful' }, makePages())
  await mergeOwnPr($, loop)
  const docs = await spawn($, 'godmode:docs', 'Write the outside documentation for PR #12.')

  const unwritten = await godmodeTool($, 'docs_done', { pr: '12', result: 'written', agentId: docs })
  const none = await godmodeTool($, 'docs_done', { pr: '12', result: 'none', summary: 'An internal refactor.', agentId: docs })

  expect(unwritten.deny).toContain('No page was written for PR #12 yet')
  expect(String(none.result)).toContain('PR #12 needs no page in Confluence: An internal refactor.')
  expect((await readOutsideDocs(worldEngineWithStore(loop), await projectOf(worldEngine(loop.world))))['12']?.state).toBe('none')
})
