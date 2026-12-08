import { expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { jiraBackend, jiraRuleChecks } from '../hooks/jira'
import { isReadTool, LearnedError, meet, newCache, placedIn, readRule, render } from '../hooks/learned'
import type { Fault, LearnContext, Rule, Server } from '../hooks/learned'
import type { Answer } from '../hooks/storage'
import { TICKET_CREATE, TICKET_READ, TICKET_SEARCH } from '../hooks/tracker-needs'
import { callJira, makeJira, RUNNER_SERVER, toolsCalled } from './jira-world'
import type { FakeJira } from './jira-world'
import { FIRST_COMMIT, HOME, makeWorld, setUpProject, worldEngine } from './world'
import type { World } from './world'

/*
 * Learned rules (D83): godmode works out how the connected tools meet each need, checks the
 * rule on a real answer, saves it, follows it, and learns it again when the tools change.
 */

const LEARNED = `${HOME}/.claude/godmode/projects/${FIRST_COMMIT}/learned`
const SITE = '0c5e2f7a-1d3b-4e8f-9a6c-2b7d4e1f3a90'

const ruleIn = (world: World, need: string) => JSON.parse(world.files.get(`${LEARNED}/${need}.json`) ?? 'null') as Rule | null

type Reply = Record<string, unknown> | undefined

/** What the pretend session records: the lines godmode logged and each prompt it sent a model. */
type Session = { logs: string[]; prompts: string[] }

/** A `$` over a world whose MCP calls go to `answer`, with a model that gives `replies` in turn. */
const engine = (world: World, tools: readonly string[], answer: (server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>, replies: Reply[] = []) => {
  const session: Session = { logs: [], prompts: [] }
  const $ = {
    ...worldEngine(world),
    tool: { list: async () => tools.map(name => ({ name, description: name.split('__').at(-1) ?? '', mcp: true })) },
    mcp: { call: answer },
    ui: { log: (text: string) => void session.logs.push(text) },
    model: {
      complete: async (request: { prompt: string }) => {
        session.prompts.push(request.prompt)
        const reply = replies.shift()
        return reply === undefined ? { isAnswered: false, reason: 'empty-reply' } : { isAnswered: true, text: JSON.stringify(reply) }
      },
    },
  } as unknown as EngineInterface
  return { $, session }
}

const JIRA_TOOLS = ['getJiraIssue', 'searchJiraIssuesUsingJql', 'createJiraIssue', 'transitionJiraIssue', 'getTransitionsForJiraIssue', 'addCommentToJiraIssue', 'atlassianUserInfo']

/** A Jira project on the pretend board, with a `$` whose MCP calls reach it. */
const onBoard = async (fake: Partial<FakeJira> = {}, replies: Reply[] = [], answers: Record<string, Answer> = {}) => {
  const world = makeWorld()
  const jira = makeJira(fake)
  jira.issues.set('PROJ-12', { key: 'PROJ-12', summary: 'Navigation bar flickers', status: 'In QA', reporter: 'acc-sam' })
  jira.projects = [{ key: 'PROJ', name: 'Project' }]
  await setUpProject(world, { sharedAnswers: { tracker: 'jira', jiraCloudId: SITE, jiraProject: 'PROJ', qaWaitStatus: 'In QA', ...answers }, personalAnswers: { jiraServer: jira.server } })
  const names = (jira.flavour === 'runner' ? ['getJiraIssue', 'searchJiraIssuesUsingJql', 'createJiraIssue', 'transitionJiraIssue', 'addOrEditJiraIssueComment', 'discover', 'executeRead'] : JIRA_TOOLS).map(tool => `mcp__${jira.server}__${tool}`)
  const { $, session } = engine(
    world,
    names,
    async (server, tool, args) => {
      const answered = callJira(jira, server, tool, args)
      if (answered === 'not connected') throw new Error(`MCP server "${server}" is not connected`)
      return answered
    },
    replies,
  )
  return { world, jira, $, session }
}

test('a ticket reads alike from two answer shapes, and each rule records where the ticket sat in the answer that proved it', async () => {
  const bare = await onBoard()
  const wrapped = await onBoard({ flavour: 'runner', isIssueInNodes: true })

  const fromBare = await jiraBackend(bare.$).read?.('PROJ-12')
  const fromWrapped = await jiraBackend(wrapped.$).read?.('PROJ-12')

  expect(fromBare).toMatchObject({ id: 'PROJ-12', title: 'Navigation bar flickers', trackerStatus: 'In QA' })
  expect(fromWrapped).toMatchObject({ id: 'PROJ-12', title: 'Navigation bar flickers', trackerStatus: 'In QA' })
  expect(ruleIn(bare.world, 'ticket-read')).toMatchObject({ tool: 'getJiraIssue', at: [], by: 'hint', fields: { key: 'key', status: 'fields.status.name' } })
  expect(ruleIn(wrapped.world, 'ticket-read')).toMatchObject({ server: RUNNER_SERVER, at: ['issues', 'nodes', 0], evidence: { inputs: { key: 'PROJ-12' } } })
  // Neither needed the model: the hints fitted once the ticket was found in the answer.
  expect(bare.session.prompts).toEqual([])
  expect(wrapped.session.prompts).toEqual([])
})

test('a saved rule is followed as it is: one call per read, by a fresh backend too, and no line is logged', async () => {
  const { jira, $, session } = await onBoard({ isIssueInNodes: true })
  await jiraBackend($).read?.('PROJ-12')
  jira.calls.length = 0

  await jiraBackend($).read?.('PROJ-12')

  expect(toolsCalled(jira)).toEqual(['getJiraIssue'])
  expect(session.logs).toEqual([])
})

test('an answer that changes shape mid-session is learned again: the read succeeds, the rule is rewritten, and one line says so', async () => {
  const { world, jira, $, session } = await onBoard()
  const backend = jiraBackend($)
  await backend.read?.('PROJ-12')
  expect(ruleIn(world, 'ticket-read')?.at).toEqual([])

  jira.isIssueInNodes = true
  const header = await backend.read?.('PROJ-12')

  expect(header).toMatchObject({ id: 'PROJ-12', trackerStatus: 'In QA' })
  expect(ruleIn(world, 'ticket-read')?.at).toEqual(['issues', 'nodes', 0])
  expect(session.logs).toHaveLength(1)
  expect(session.logs[0]).toContain('learned it again')
})

/** A tracker no hint fits: its own tool names, arguments and answer shape. */
const otherTracker = (replies: Reply[], shape: () => unknown = () => ({ data: { item: { ref: 'PROJ-12', name: 'Fix nav', state: { label: 'Doing' }, author: { uid: 'u-1' } } } })) => {
  const world = makeWorld()
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  const { $, session } = engine(
    world,
    ['mcp__tracker__fetch_work_item', 'mcp__tracker__update_work_item', 'mcp__mail__get_ticket_email'],
    async (_server, tool, args) => {
      calls.push({ tool, args })
      if (tool !== 'fetch_work_item') return { content: [{ type: 'text', text: `Unknown tool ${tool}` }], isError: true }
      if (args.id !== 'PROJ-12') return { content: [{ type: 'text', text: 'Invalid arguments: must have required property \'id\'' }], isError: true }
      return { content: [{ type: 'text', text: JSON.stringify(shape()) }], isError: false }
    },
    replies,
  )
  const servers: Server[] = [{ name: 'tracker', tools: new Set(['fetch_work_item', 'update_work_item']) }]
  const ctx: LearnContext = {
    dir: LEARNED,
    servers: async () => servers,
    preferred: 'tracker',
    base: {},
    call: async (server, tool, args) => {
      const result = (await $.mcp.call(server, tool, args)) as unknown as { content: { text: string }[]; isError: boolean }
      const text = result.content[0]?.text ?? ''
      if (result.isError) throw new Refused(text)
      return JSON.parse(text) as unknown
    },
    faultOf: (error): Fault => (error instanceof Refused && /unknown tool|invalid arguments/i.test(error.message) ? 'shape' : 'other'),
    cache: newCache(),
  }
  return { world, $, session, calls, ctx }
}

class Refused extends Error {}

test('a tracker no hint fits is learned from its own tools: the model names a reading tool and where the fields sit, and the code checks both', async () => {
  const { world, $, session, calls, ctx } = otherTracker([
    { server: 'tracker', tool: 'fetch_work_item', args: { id: '{key}' } },
    { at: ['data', 'item'], fields: { key: 'ref', title: 'name', status: 'state.label', creator: 'author.uid' } },
  ])

  const met = await meet($, ctx, TICKET_READ, { key: 'PROJ-12' })

  expect(met.found).toEqual({ key: 'PROJ-12', title: 'Fix nav', status: 'Doing', creator: 'u-1' })
  expect(ruleIn(world, 'ticket-read')).toMatchObject({ server: 'tracker', tool: 'fetch_work_item', args: { id: '{key}' }, at: ['data', 'item'], by: 'model' })
  // The model saw only the tracker's reading tool: no changing tool, and no other server's.
  expect(session.prompts[0]).toContain('tracker | fetch_work_item')
  expect(session.prompts[0]).not.toContain('update_work_item')
  expect(session.prompts[0]).not.toContain('get_ticket_email')

  // The rule is then followed with no model: one call, by its own arguments.
  calls.length = 0
  const again = await meet($, { ...ctx, cache: newCache() }, TICKET_READ, { key: 'PROJ-12' })
  expect(again.found.status).toBe('Doing')
  expect(calls).toEqual([{ tool: 'fetch_work_item', args: { id: 'PROJ-12' } }])
  expect(session.prompts).toHaveLength(2)
})

test('learning never tries a tool that changes something, whatever the model names, and places the model names are not taken on its word', async () => {
  const { world, $, calls, ctx } = otherTracker([
    { server: 'tracker', tool: 'update_work_item', args: { id: '{key}' } },
    { server: 'tracker', tool: 'fetch_work_item', args: { id: '{key}' } },
    { at: ['data'], fields: { key: 'item.name' } },
  ])

  const failed = await meet($, ctx, TICKET_READ, { key: 'PROJ-12' }).then(
    () => undefined,
    (error: unknown) => error,
  )

  expect(failed).toBeInstanceOf(LearnedError)
  expect(calls.map(call => call.tool)).toEqual(['fetch_work_item'])
  // "Fix nav" is not the key asked for, so the rule was never saved.
  expect(ruleIn(world, 'ticket-read')).toBeNull()
})

test('a need that could not be learned is not put to the model again for a day', async () => {
  const { world, $, session, ctx } = otherTracker([])

  await meet($, ctx, TICKET_READ, { key: 'PROJ-12' }).catch(() => undefined)
  await meet($, ctx, TICKET_READ, { key: 'PROJ-12' }).catch(() => undefined)

  expect(session.prompts).toHaveLength(1)
  expect(Object.keys(JSON.parse(world.files.get(`${LEARNED}/misses.json`) ?? '{}') as object)).toEqual(['ticket-read'])
})

test('a failed re-learn keeps the old rule and says what godmode could not read; the rule works again when the answer does', async () => {
  let isBroken = false
  const { world, $, session, ctx } = otherTracker(
    [
      { server: 'tracker', tool: 'fetch_work_item', args: { id: '{key}' } },
      { at: ['data', 'item'], fields: { key: 'ref', status: 'state.label' } },
    ],
    () => (isBroken ? { data: { message: 'maintenance' } } : { data: { item: { ref: 'PROJ-12', name: 'Fix nav', state: { label: 'Doing' } } } }),
  )
  await meet($, ctx, TICKET_READ, { key: 'PROJ-12' })
  const saved = ruleIn(world, 'ticket-read')

  isBroken = true
  const failed = await meet($, ctx, TICKET_READ, { key: 'PROJ-12' }).then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )

  expect(failed).toBe('godmode could not read a ticket: the answer holds no key where godmode reads it.')
  expect(ruleIn(world, 'ticket-read')).toEqual(saved)
  expect(session.logs).toEqual([])

  isBroken = false
  expect((await meet($, ctx, TICKET_READ, { key: 'PROJ-12' })).found.status).toBe('Doing')
})

/** The learner over the pretend Jira, its server's tools unseen, as a server found by name alone. */
const unseen = async (fake: Partial<FakeJira> = {}) => {
  const board = await onBoard(fake)
  const ctx: LearnContext = {
    dir: LEARNED,
    servers: async () => [{ name: board.jira.server, tools: new Set<string>() }],
    preferred: board.jira.server,
    base: { site: SITE },
    call: async (server, tool, args) => {
      const result = (await board.$.mcp.call(server, tool, args)) as unknown as { content: { text: string }[]; isError: boolean }
      const text = result.content[0]?.text ?? ''
      if (result.isError) throw new Refused(text)
      return JSON.parse(text) as unknown
    },
    faultOf: (error): Fault => (error instanceof Refused && /unknown tool|invalid arguments/i.test(error.message) ? 'shape' : 'other'),
    cache: newCache(),
  }
  return { ...board, ctx }
}

test('a change the server refuses for its shape is made in the other shape; one that ran is never made twice, even when its answer cannot be read', async () => {
  const { world, jira, $, ctx } = await unseen()

  const filed = await meet($, ctx, TICKET_CREATE, { project: 'PROJ', title: 'Export button', issueType: 'Task', labels: ['web'] })

  // With the server's tools unseen the first shape was refused before anything was filed; the second filed one ticket.
  expect(filed.found.key).toBe('PROJ-2')
  expect(toolsCalled(jira)).toEqual(['createJiraIssue', 'createJiraIssue'])
  expect([...jira.issues.keys()]).toEqual(['PROJ-12', 'PROJ-2'])
  expect(ruleIn(world, 'ticket-create')?.args).toMatchObject({ issueTypeName: '{issueType}' })

  // The rule now knows the shape: the next ticket takes one call.
  jira.calls.length = 0
  await meet($, ctx, TICKET_CREATE, { project: 'PROJ', title: 'Import button', issueType: 'Task' })
  expect(toolsCalled(jira)).toEqual(['createJiraIssue'])
})

test('a search that finds nothing is no proof: its rule is used and not saved, and no write is ever made to learn', async () => {
  const { world, jira, $, ctx } = await unseen()
  jira.projects.push({ key: 'OPS', name: 'Ops' })

  const none = await meet($, ctx, TICKET_SEARCH, { query: 'project = "OPS" ORDER BY created DESC', limit: 5 })
  expect(none.rows).toEqual([])
  expect(ruleIn(world, 'ticket-search')).toBeNull()

  const some = await meet($, ctx, TICKET_SEARCH, { query: 'project = "PROJ" ORDER BY created DESC', limit: 5 })
  expect(some.rows.map(row => row.found.key)).toEqual(['PROJ-12'])
  expect(ruleIn(world, 'ticket-search')).toMatchObject({ tool: 'searchJiraIssuesUsingJql', at: ['issues'] })
  expect(toolsCalled(jira).every(tool => tool === 'searchJiraIssuesUsingJql')).toBe(true)
})

test('the audit checks each learned read against the board, learns a moved one again, and never tries a change', async () => {
  const { jira, $ } = await onBoard()
  const backend = jiraBackend($)
  await backend.read?.('PROJ-12')
  await backend.move('PROJ-12', { status: 'done' })
  const answers = { tracker: 'jira', jiraCloudId: SITE, jiraProject: 'PROJ', jiraServer: jira.server }

  jira.calls.length = 0
  const held = await jiraRuleChecks($, answers)
  expect(held).toEqual([
    expect.objectContaining({ need: 'ticket-move', state: 'unchecked', detail: expect.stringContaining('not tried') }),
    expect.objectContaining({ need: 'ticket-read', state: 'holds', how: `getJiraIssue on ${jira.server}` }),
    expect.objectContaining({ need: 'ticket-transitions', state: 'holds' }),
  ])
  expect(toolsCalled(jira)).not.toContain('transitionJiraIssue')

  jira.isIssueInNodes = true
  const moved = await jiraRuleChecks($, answers)
  expect(Array.isArray(moved) ? moved.find(check => check.need === 'ticket-read')?.state : moved).toBe('relearned')

  jira.fail = tool => (tool === 'getJiraIssue' ? 'Unknown tool getJiraIssue' : undefined)
  const stale = await jiraRuleChecks($, answers)
  expect(Array.isArray(stale) ? stale.find(check => check.need === 'ticket-read')?.state : stale).toBe('stale')
})

test('a tool only reads when its name says so: a changing word anywhere rules it out', () => {
  for (const name of ['getJiraIssue', 'searchJiraIssuesUsingJql', 'list_issues', 'atlassianUserInfo', 'executeRead', 'discover', 'getTransitionsForJiraIssue']) expect(isReadTool(name)).toBe(true)
  for (const name of ['createJiraIssue', 'transitionJiraIssue', 'addOrEditJiraIssueComment', 'executeWrite', 'executeDestructive', 'update_issue', 'get_or_create_issue', 'deleteIssue', 'issue']) {
    expect(isReadTool(name)).toBe(false)
  }
})

test('a template takes its inputs where they are named, leaves out what is absent, and spreads an object', () => {
  const template = { site: '{site}', issueIdOrKey: '{key}', more: { labels: '{labels}', priority: { name: '{priority}' }, '...': '{fields}' }, note: 'for {key}' }

  expect(render(template, { site: 's-1', key: 'PROJ-12', fields: { customfield_1: 5 } })).toEqual({ site: 's-1', issueIdOrKey: 'PROJ-12', more: { customfield_1: 5 }, note: 'for PROJ-12' })
  expect(render(template, { key: 'PROJ-12', labels: ['web'] })).toEqual({ issueIdOrKey: 'PROJ-12', more: { labels: ['web'] }, note: 'for PROJ-12' })
  expect([...placedIn(template)].sort()).toEqual(['fields', 'key', 'labels', 'priority', 'site'])
})

test('the rule files sit in the person\'s own godmode folder, never in the repo', async () => {
  const { world, $ } = await onBoard()
  await jiraBackend($).read?.('PROJ-12')

  expect(await readRule($, LEARNED, 'ticket-read')).toMatchObject({ need: 'ticket-read' })
  expect([...world.files.keys()].filter(path => path.includes('/learned/')).every(path => path.startsWith(`${HOME}/.claude/`))).toBe(true)
})
