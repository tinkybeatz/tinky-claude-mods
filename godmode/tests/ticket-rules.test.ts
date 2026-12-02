import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { pendingUpdates } from '../hooks/change-setup'
import type { Answer } from '../hooks/storage'
import { plainError } from '../hooks/jira'
import { filingSectionIn, summaryLinesOf } from '../hooks/ticket-rules'
import { makeJira, mountJira, RUNNER_SERVER, SERVER, TOO_LARGE_TEXT } from './jira-world'
import type { FakeJira } from './jira-world'
import { makeWorld, mountWorld, REPO, setUpProject } from './world'
import type { World } from './world'

/*
 * The ticket-filing rules (D74, D76, D79): a checklist of the decisions godmode makes when it
 * files a ticket, learned from the project's written rules first, then from the pattern in the
 * team's latest tickets, then from the person, godmode's basic template offered first; "?" where
 * nothing settles an item. Board data is messy on purpose.
 */

const SITE = '0c5e2f7a-1d3b-4e8f-9a6c-2b7d4e1f3a90'
const TEMPLATE = '## Steps to reproduce\n1.\n2.\n## Expected result\n## Actual result'

/** A messy PROD board: bugs in the next sprint, stories and a sub-task in no sprint, tasks in the active one. */
const messyBoard = (overrides: Partial<FakeJira> = {}) => {
  const jira = makeJira({
    projects: [{ key: 'PROD', name: 'Product' }],
    issueTypes: ['Task', 'Bug', 'Story', 'Sub-task'],
    fieldsMeta: {
      Bug: [
        { fieldId: 'summary', name: 'Summary', required: true },
        { fieldId: 'customfield_10100', name: 'Team', required: true },
      ],
      Story: [{ fieldId: 'customfield_10100', name: 'Team', required: false }],
    },
    account: 'acc-me',
    ...overrides,
  })
  const add = (number: number, fields: Partial<Parameters<typeof jira.issues.set>[1]>) =>
    jira.issues.set(`PROD-${number}`, { key: `PROD-${number}`, summary: `Issue ${number}`, status: 'To Do', ...fields })
  const team = (value: string) => ({ customfield_10100: { value } })
  for (const number of [1, 2, 3, 4]) {
    add(number, { type: 'Bug', priority: 'High', creator: number === 1 ? 'acc-me' : 'acc-sam', sprint: number === 4 ? undefined : [{ name: 'Sprint 42', state: 'future' }], description: number < 4 ? TEMPLATE : 'Export fails on Safari.', custom: team('Platform') })
  }
  for (const number of [5, 6, 7]) add(number, { type: 'Story', labels: ['editor'], custom: { ...team(number === 7 ? 'Editor' : 'Platform'), customfield_10200: '<describe the customer impact>' } })
  for (const number of [8, 9]) add(number, { type: 'Task', sprint: [{ name: 'Sprint 41', state: 'active' }], components: ['Web'], custom: team('Platform') })
  add(10, { type: 'Sub-task', parent: { key: 'PROD-5', type: 'Story' } })
  return jira
}

const ON_PROD: Record<string, Answer> = { tracker: 'jira', jiraCloudId: SITE, jiraProject: 'PROD', qaMode: 'none' }

type Person = { asked: string[]; texts: string[]; logs: string[]; offered: string[][] }

/** The world, the board and the person, who answers by chip (a list answers in turn; else the first option). */
const mount = (on: On, world: World, jira: FakeJira, answers: Record<string, string | string[]> = {}): Person => {
  const person: Person = { asked: [], texts: [], logs: [], offered: [] }
  mountWorld(on, world)
  mountJira(on, jira)
  on('ui.log', (_$, e) => {
    person.logs.push(e.text)
    return { value: undefined } as never
  })
  on('agent.list', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('tool.call', (_$, e) => {
    const input = e as unknown as Record<string, unknown>
    if (e.tool !== 'AskUserQuestion') return { result: 'ok' } as never
    const question = (input.questions as { question: string; header: string; options: { label: string }[] }[])[0]
    const header = question?.header ?? ''
    person.asked.push(header)
    person.texts.push(question?.question ?? '')
    person.offered.push(question?.options.map(option => option.label) ?? [])
    const given = answers[header]
    const answer = Array.isArray(given) ? (given.length > 1 ? given.shift() : given[0]) : given
    return { result: { questions: input.questions, answers: { [question?.question ?? '']: answer ?? question?.options[0]?.label ?? '' } } } as never
  })
  return person
}

const godmode = ($: Engine, args = '') => $.command.run({ command: 'godmode', args } as Parameters<typeof $.command.run>[0])

const call = async ($: Engine, name: string, input: Record<string, unknown> = {}) =>
  (await $.tool.call({ tool: `mcp__godmode__${name}`, ...input } as Parameters<typeof $.tool.call>[0])) as { deny?: string; result?: unknown }

const resultOf = (answer: { deny?: string; result?: unknown }) => {
  if (answer.deny !== undefined) throw new Error(`refused: ${answer.deny}`)
  return String(answer.result)
}

const RULES = `${REPO}/docs/conventions/ticket-filing.md`
const SHARED = `${REPO}/.godmode/shared.json`
const shared = (world: World) => JSON.parse(world.files.get(SHARED) ?? 'null') as { answers: Record<string, unknown>; conventions: { path: string; fingerprint: string }[] }

/** A set-up project on the PROD board, at godmode 0.7.0. */
const onProd = async (world: World, server = SERVER) => setUpProject(world, { sharedAnswers: ON_PROD, personalAnswers: { jiraServer: server, prApproval: 'ask' } })

/**
 * The live shape (the "Atlassian MCP" server, `{ issues: { nodes } }`, custom fields under
 * `customFields` by label): bugs go in the next cycle's sprint with a "P3 - " prefix, a dev team,
 * a priority field and a description template; stories sit in the backlog under an epic; chores
 * come from a teammate. Everyone's tickets count alike (D79).
 */
const liveBoard = (overrides: Partial<FakeJira> = {}) => {
  const jira = makeJira({ flavour: 'runner', isNodes: true, projects: [{ key: 'PROD', name: 'Product' }], account: 'acc-me', ...overrides })
  const sprint = [{ id: 2237, name: 'Web - Cycle 7.2', state: 'future' }]
  const add = (number: number, fields: Partial<Parameters<typeof jira.issues.set>[1]>) =>
    jira.issues.set(`PROD-${number}`, { key: `PROD-${number}`, summary: `Issue ${number}`, status: 'To Do', ...fields })
  for (const number of [48, 49, 50, 51, 52]) {
    add(number, {
      type: 'Bug',
      summary: `P3 - Export fails ${number}`,
      creator: 'acc-me',
      parent: { key: 'PROD-1', type: 'Epic' },
      description: '## Repro steps\n1. Open the editor\n## Observed\nIt fails.\n## Expected\nIt works.',
      custom: { Sprint: sprint, 'Dev Team': { value: 'Squad A' }, 'Bug Priority': { value: 'P3' }, 'Impact Analysis': 'Impact: <describe the customer impact>' },
    })
  }
  for (const number of [60, 61, 62]) add(number, { type: 'Story', summary: `Feature ${number}`, creator: 'acc-sam', parent: { key: 'PROD-2', type: 'Epic' }, custom: { 'Dev Team': { value: 'Squad A' } } })
  // Chores, and noise the checklist must not count.
  for (const number of [70, 71]) add(number, { type: 'Task', summary: `Chore ${number}`, creator: 'acc-sam' })
  for (const number of [80, 81, 82, 83]) add(number, { type: 'Finding', summary: `Finding ${number}`, creator: 'acc-sam' })
  return jira
}

/** Whether a line counts issue types across the board, as the old scan did. */
const isNoise = (line: string) => /\b\d+ of \d+\. Goes to\b|: \d+ of \d+\.$|Finding/.test(line)

test('the team\'s pattern is shown as a few plain sentences, one per issue type, and the full checklist goes in the file', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world, RUNNER_SERVER)
  const person = mount(on, world, liveBoard(), { 'Ticket rules': ['Yes', 'Sub-task', 'Leave it out'] })
  await godmode($, 'setup')

  const saved = resultOf(await call($, 'ticket_rules'))

  expect(person.logs.every(line => !line.includes('\n'))).toBe(true)
  expect(person.logs).toEqual([
    'How tickets are filed in PROD, read from the team\'s latest 14 tickets:',
    'Bugs: Bug, in the next sprint (named like "Web - Cycle <n>.<n>"), under an Epic you pick, Dev Team Squad A, Bug Priority P3, Impact Analysis to fill in, title starts "P<n> - ", description with Repro steps / Observed / Expected.',
    'Features and changes: Story, in the backlog, under an Epic you pick, Dev Team Squad A.',
    'Chores: Task, in the backlog, no parent.',
    'Assignee: you, unless you say otherwise.',
    'Asked next: issue type for piece of a bigger item; title for Task; description for Task.',
    'Every detail goes in docs/conventions/ticket-filing.md.',
  ])
  expect(person.texts[0]).toBe('Is this how tickets are filed in PROD? Items "asked next" come right after.')
  expect(person.texts[1]).toBe('Which issue type does a piece of a bigger item get? Type it under Other.')
  expect(saved).toContain('Saved docs/conventions/ticket-filing.md')
  const file = world.files.get(RULES) ?? ''
  expect(file).toContain('- Piece of a bigger item: Sub-task (your answer)')
  expect(file).toContain('- Bug: the next sprint, named like "Web - Cycle <n>.<n>" (e.g. "Web - Cycle 7.2") (from 5 tickets)')
  expect(file).toContain('- Bug: Dev Team = Squad A (habit, 5 of 5); Bug Priority = P3 (habit, 5 of 5); fill or leave: Impact Analysis (template text) (from 5 tickets)')
  expect(file).toContain('- Chore or maintenance: Task (from 2 tickets)')
  expect(file.split('\n').some(isNoise)).toBe(false)
  // Everyone's tickets are read in one search, never the person's own first.
  expect(person.logs.some(line => /your (own )?tickets/.test(line))).toBe(false)
})

test('written rules in the repo win: the issue template goes to the model to write up, nothing is asked, and the summary is shown before the save', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world, RUNNER_SERVER)
  world.files.set(`${REPO}/.github/ISSUE_TEMPLATE/bug_report.md`, '---\nname: Bug report\n---\n## Steps to reproduce\n## Expected\n## Actual\n')
  const person = mount(on, world, liveBoard(), { 'Ticket rules': 'Save' })
  await godmode($, 'setup')

  const handed = resultOf(await call($, 'ticket_rules'))

  expect(person.asked).toEqual([])
  expect(handed).toContain('Written ticket-filing rules were found for PROD')
  expect(handed).toContain('- .github/ISSUE_TEMPLATE/bug_report.md')
  expect(handed).toContain('## Steps to reproduce')
  expect(handed).toContain('--- The pattern in the team\'s latest tickets (fills gaps only)')
  expect(world.files.has(RULES)).toBe(false)

  const rules = '# Ticket filing\n\n## Description\n\n- Bug: Steps to reproduce, Expected, Actual (.github/ISSUE_TEMPLATE/bug_report.md)\n'
  const saved = resultOf(await call($, 'ticket_rules', { rules, summary: 'Bugs: Bug, with steps to reproduce, expected and actual.\nStories: Story, in the backlog.', source: 'the bug report template' }))

  expect(person.logs).toEqual(['The ticket rules, from the bug report template:', 'Bugs: Bug, with steps to reproduce, expected and actual.', 'Stories: Story, in the backlog.', 'Every detail goes in docs/conventions/ticket-filing.md.'])
  expect(person.texts).toEqual(['Save these ticket rules?'])
  expect(saved).toContain('Saved docs/conventions/ticket-filing.md')
  expect(world.files.get(RULES)).toBe(rules)
})

test('Jira\'s own description template is a written rule too', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const board = messyBoard({ fieldsMeta: { Bug: [{ fieldId: 'description', name: 'Description', required: false, defaultValue: '## Impact\n## Steps\n' }] } })
  const person = mount(on, world, board)
  await godmode($, 'setup')

  const handed = resultOf(await call($, 'ticket_rules'))

  expect(person.asked).toEqual([])
  expect(handed).toContain('- Jira\'s description template for Bug')
  expect(handed).toContain('## Impact')
})

test('a section on filing tickets is read from a conventions file; a "Known issues" heading is not one', () => {
  const text = '# Contributing\n\n## Known issues\n\nFlaky test.\n\n## Filing tickets\n\nUse the APP project.\n\n### Bugs\n\nAdd repro steps.\n\n## Releases\n\nTag it.\n'
  expect(filingSectionIn(text)).toBe('## Filing tickets\n\nUse the APP project.\n\n### Bugs\n\nAdd repro steps.')
  expect(filingSectionIn('# Contributing\n\n## Known issues\n\nFlaky test.\n')).toBeUndefined()
})

test('no written rules and too few tickets for a pattern: the person is asked how to file, the basic template first, and it is saved on a yes', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const board = messyBoard()
  for (const key of [...board.issues.keys()].slice(2)) board.issues.delete(key)
  const person = mount(on, world, board, { 'Ticket rules': ['Use a basic ticket template', 'Save'] })
  await godmode($, 'setup')

  const saved = resultOf(await call($, 'ticket_rules'))

  expect(person.texts[0]).toBe('godmode found no written rules and no clear pattern in PROD\'s 2 latest tickets. How should godmode file tickets in PROD?')
  expect(person.offered[0]).toEqual(['Use a basic ticket template', 'Describe it', 'No rules: file freely'])
  expect(person.logs).toEqual([
    'godmode\'s basic ticket template for PROD:',
    'Issue types: Bug for bugs, Story for features and changes, Task for chores, Sub-task for pieces of a bigger item.',
    'Placement: the backlog.',
    'Parent: none, unless you name one.',
    'Assignee: you, unless you say otherwise.',
    'Fields: only what Jira requires; ask the person for each required value.',
    'Title: short and specific, no prefix.',
    'Description: What, Why, Acceptance criteria (a checklist).',
    'Every detail goes in docs/conventions/ticket-filing.md.',
  ])
  expect(saved).toContain('Saved docs/conventions/ticket-filing.md')
  expect(world.files.get(RULES)).toContain('- Description: What, Why, Acceptance criteria (a checklist) (godmode\'s basic template)')
})

test('an empty project with no written rules is asked how to file, and "no rules" is recorded so nobody asks again', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const empty = messyBoard()
  empty.issues.clear()
  const person = mount(on, world, empty, { 'Ticket rules': 'No rules: file freely' })
  await godmode($, 'setup')

  const answer = resultOf(await call($, 'ticket_rules'))

  expect(person.texts[0]).toBe('PROD has no tickets yet and no written rules. How should godmode file tickets in PROD?')
  expect(answer).toContain('keeps no ticket-filing rules')
  expect(world.files.has(RULES)).toBe(false)
  expect(shared(world).answers.ticketRules).toBe('none')
  expect(pendingUpdates('0.6.0', '0.9.0', shared(world).answers as Record<string, Answer>).map(entry => entry.topic)).not.toContain('tickets')
})

test('a correction typed over the summary goes to the PM with the checklist, to rewrite and confirm', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world, RUNNER_SERVER)
  const person = mount(on, world, liveBoard(), { 'Ticket rules': ['Correct it', 'Bugs go in the active sprint, not the next one', 'Save'] })
  await godmode($, 'setup')

  const corrected = resultOf(await call($, 'ticket_rules'))
  expect(corrected).toContain('"Bugs go in the active sprint, not the next one"')
  expect(corrected).toContain('## Placement')
  expect(world.files.has(RULES)).toBe(false)

  resultOf(await call($, 'ticket_rules', { rules: '# Ticket filing\n\n## Placement\n\n- Bug: the active sprint\n', summary: 'Bugs: Bug, in the active sprint.' }))
  expect(person.texts.at(-1)).toBe('Save these ticket rules?')
  expect(person.logs).toContain('Bugs: Bug, in the active sprint.')
  expect(shared(world).answers.ticketRules).toBe('docs/conventions/ticket-filing.md')
  expect(shared(world).conventions.map(file => file.path)).toContain('docs/conventions/ticket-filing.md')
})

test('described in the person\'s own words, the rules go to the model over the basic template; item by item, the same checklist is asked', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const empty = messyBoard()
  empty.issues.clear()
  mount(on, world, empty, { 'Ticket rules': ['Describe it', 'Bugs in the active sprint with a P1 to P4 prefix, the rest in the backlog'] })
  await godmode($, 'setup')

  const described = resultOf(await call($, 'ticket_rules'))

  expect(described).toContain('"Bugs in the active sprint with a P1 to P4 prefix, the rest in the backlog"')
  expect(described).toContain('the person\'s description, over godmode\'s basic template')
  expect(world.files.has(RULES)).toBe(false)
})

test('answering item by item, the person fills the same checklist, and it is saved on a yes', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const empty = messyBoard()
  empty.issues.clear()
  const person = mount(on, world, empty, {
    'Ticket rules': ['Describe it', 'Answer item by item', 'Bug', 'Story', 'Leave it out', 'Leave it out', 'Bugs in the next sprint, the rest in the backlog', 'Ask me each time', 'Leave it out', 'Leave it out', 'Leave it out', 'Leave it out', 'Save'],
  })
  await godmode($, 'setup')

  resultOf(await call($, 'ticket_rules'))

  expect(person.texts[2]).toBe('Which issue type does a bug get? Type it under Other.')
  const file = world.files.get(RULES) ?? ''
  expect(file).toContain('- Bug: Bug (your answer)')
  expect(file).toContain('- Placement: Bugs in the next sprint, the rest in the backlog (your answer)')
  expect(file).toContain('- Parent: ask the person each time (your answer)')
  expect(file).not.toContain('Chore or maintenance')
})

test('while coding, the PM reads the rules, adds the person\'s new rule on a yes, and an agent cannot change them', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  mount(on, world, messyBoard(), { 'Ticket rules': 'Save' })
  await godmode($)

  expect(resultOf(await call($, 'ticket_rules'))).toContain('no ticket rules yet')
  resultOf(await call($, 'ticket_rules', { rules: '# Ticket filing\n\n- From now on bugs go in the next sprint.\n' }))
  expect(resultOf(await call($, 'ticket_rules'))).toContain('From now on bugs go in the next sprint.')
  expect((await call($, 'ticket_rules', { rules: 'x', agentId: 'agent-x' })).deny).toContain('Only the PM changes the ticket rules')
})

test('filing a ticket the rules do not fully cover: a required field left out is refused by name, then filed with it', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const jira = messyBoard()
  mount(on, world, jira)
  await godmode($)

  const ticket = { title: 'Export fails', ask: 'Export fails on Safari', visibleChange: true }
  const missing = await call($, 'ticket_create', { ...ticket, jira: { issueType: 'Bug', labels: ['editor'] } })
  expect(missing.deny).toContain('A Bug in PROD requires Team (customfield_10100), which this ticket does not set')
  expect(missing.deny).toContain('ask the person rather than guess')

  resultOf(await call($, 'ticket_create', { ...ticket, jira: { issueType: 'Bug', labels: ['editor'], parent: 'PROD-5', fields: { customfield_10100: { value: 'Platform' } } } }))
  const created = jira.calls.find(found => found.tool === 'createJiraIssue')
  expect(created?.args).toMatchObject({ issueTypeName: 'Bug', parent: 'PROD-5', additional_fields: { labels: ['editor'], customfield_10100: { value: 'Platform' } } })
})

test('update offers the ticket rules to a Jira note that has none', () => {
  expect(pendingUpdates('0.6.0', '0.7.0', { tracker: 'jira', qaMode: 'bot', prApproval: 'ask' }).map(entry => entry.topic)).toEqual(['tickets'])
  expect(pendingUpdates('0.6.0', '0.7.0', { tracker: 'jira', qaMode: 'bot', prApproval: 'ask', ticketRules: 'docs/conventions/ticket-filing.md' })).toEqual([])
  expect(pendingUpdates('0.6.0', '0.7.0', { tracker: 'none', qaMode: 'bot', prApproval: 'ask' })).toEqual([])
})

test('the summary groups the kinds of work that share an issue type, and lists what is still open', () => {
  const items = [
    { heading: 'Issue type', item: 'Bug', answer: 'Bug' },
    { heading: 'Issue type', item: 'Feature or change', answer: 'Task' },
    { heading: 'Issue type', item: 'Chore or maintenance', answer: 'Task' },
    { heading: 'Issue type', item: 'Piece of a bigger item', answer: '?' },
    { heading: 'Placement', item: 'Task', answer: 'the backlog', brief: 'in the backlog' },
    { heading: 'Placement', item: 'Bug', answer: '? (the backlog 1, the next sprint 1)' },
  ]
  expect(summaryLinesOf(items, 'How tickets are filed:', 'ticket-filing.md')).toEqual([
    'How tickets are filed:',
    'Bugs: Bug.',
    'Features and changes and Chores: Task, in the backlog.',
    'Asked next: issue type for piece of a bigger item; placement for Bug.',
    'Every detail goes in ticket-filing.md.',
  ])
})

// ---------------------------------------------------------------------------
// Answers too large for the session (the live scan on a big board)

/** The searches a scan made, by their page size. */
const pageSizes = (jira: FakeJira) => jira.calls.filter(found => found.tool === 'searchJiraIssuesUsingJql' && /ORDER BY created DESC$/.test(String(found.args.jql))).map(found => found.args.maxResults)

/** Whether any text the person saw, or the model was given, carries the saved-file notice. */
const leaks = (texts: readonly string[]) => texts.some(text => /tool-results|Output has been saved|exceeds maximum allowed tokens|Format: JSON/.test(text))

test('a scan page too large for the session is asked again at half the size, and the scan goes on in slim pages', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const jira = messyBoard({ isTooLarge: args => Number(args.maxResults) > 5 })
  const person = mount(on, world, jira, { 'Ticket rules': ['Yes', 'Leave it out'] })
  await godmode($, 'setup')

  const saved = resultOf(await call($, 'ticket_rules'))

  expect(pageSizes(jira).slice(0, 2)).toEqual([10, 5])
  const scanned = jira.calls.find(found => found.tool === 'searchJiraIssuesUsingJql' && Array.isArray(found.args.fields))
  expect(scanned?.args.fields).not.toContain('*all')
  expect(scanned?.args.fields).toContain('customfield_10100')
  expect(person.logs[0]).toBe('How tickets are filed in PROD, read from the team\'s latest 10 tickets:')
  expect(saved).toContain('Saved docs/conventions/ticket-filing.md')
  expect(leaks([...person.texts, ...person.logs, saved])).toBe(false)
})

test('a scan too large on every try says so in one plain sentence, offers the basic template first and one more try, and never shows the saved-file notice', async ($, on) => {
  const world = makeWorld({ pluginVersion: '0.7.0' })
  await onProd(world)
  const person = mount(on, world, messyBoard({ isTooLarge: () => true }), { 'Ticket rules': ['Try the scan again', 'Use a basic ticket template', 'Save'] })
  await godmode($, 'setup')

  const answer = resultOf(await call($, 'ticket_rules'))

  expect(person.texts[0]).toBe('godmode could not read the board: Jira\'s answer was too large. How should godmode file tickets in PROD?')
  expect(person.offered[0]).toEqual(['Use a basic ticket template', 'Describe it', 'Try the scan again', 'No rules: file freely'])
  expect(person.offered[1]).toEqual(['Use a basic ticket template', 'Describe it', 'No rules: file freely'])
  expect(answer).toContain('Saved docs/conventions/ticket-filing.md')
  expect(world.files.get(RULES)).toContain('- Bug: Bug (Jira\'s usual name)')
  expect(leaks([...person.texts, ...person.logs, answer])).toBe(false)
})

test('an error is one plain sentence of 150 characters at most, with no file path and nothing after it', () => {
  expect(plainError(new Error(TOO_LARGE_TEXT))).toBe('result (349,076 characters) exceeds maximum allowed tokens.')
  expect(plainError(`Jira's search failed: ${'x'.repeat(300)}`)).toHaveLength(150)
  expect(plainError('Could not open /home/dev/project/notes.txt. Try again later.')).toBe('Could not open ….')
})
