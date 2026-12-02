import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, RenderElement } from 'claude-code'

import { DIALOG_ROWS, dialogLines, rowsOf } from '../hooks/ask-block'
import type { SummaryBlock } from '../types'
import { makeWorld, mountWorld, setUpProject } from './world'

/*
 * The summaries godmode shows before its questions (D81): whole in the side pane, a short head
 * in godmode's own dialog within the rows a dialog may take, and transcript lines only when no
 * side pane shows them.
 */

const PANE_PROPS = {
  title: 'godmode',
  isFocused: false,
  bodyColumns: 60,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 60 },
  view: {},
} as const

type Seen = {
  logs: string[]
  /** What the person saw while godmode's question was open: its dialog, another dialog, the pane. */
  dialog?: { head: boolean; title: boolean; rest: string | undefined }
  otherDialog?: { head: boolean }
  pane?: { title: boolean; row: boolean; hint: boolean }
}

const godmode = ($: Engine, args = '') => $.command.run({ command: 'godmode', args } as Parameters<typeof $.command.run>[0])

/** A set-up project, godmode on with the side pane placed or not, and a person who looks at the screen, then cancels the reset. */
const start = async ($: Engine, on: On, isPlaced: boolean) => {
  const world = makeWorld({ gh: { login: 'me', prs: [] } })
  await setUpProject(world, { sharedAnswers: { tracker: 'none', qaMode: 'none' }, personalAnswers: { indicator: 'pane', care: 'careful' } })
  mountWorld(on, world)
  const seen: Seen = { logs: [] }
  const store = new Map<string, unknown>()
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => {
    store.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }) as never)
  on('ui.open', () => ({ value: isPlaced ? { isPlaced: true } : { isPlaced: false, reason: 'the terminal is narrower than 144 columns' } }) as never)
  on('ui.panes', () => ({ value: [{ id: 'godmode', title: 'godmode', isShown: true, isFocused: false, isPlaced }] }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.log', (_$, e) => {
    seen.logs.push(e.text)
    return { value: undefined } as never
  })
  on('agent.list', () => ({ value: [] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits: [] } }) as never)
  on('classic.Stop', () => ({}))
  on('session.start', (_$, e) => e as never)
  on('prompt.submit', (_$, e) => ({ text: e.text, context: e.context }))
  // The engine's own dialog stays its own node; everything else draws a stand-in.
  on('ui.render', (_$, e, next) => (e.component === 'AskUserQuestion' ? next(e) : ({ type: 'Text', children: ['engine'] } as unknown as RenderElement)))
  on('tool.call', async (_$, e) => {
    const input = e as unknown as Record<string, unknown>
    if (e.tool !== 'AskUserQuestion') return { result: 'ok' } as never
    const questions = input.questions as { question: string; header: string }[]
    const dialog = await $.ui.mount({ plugin: 'godmode', surface: 'terminal', component: 'AskUserQuestion', props: { tool: 'AskUserQuestion', questions } })
    const rest = await dialog.find({ text: /all of it in/ })
    seen.dialog = {
      head: (await dialog.find({ text: /^GODMODE/ })) !== undefined,
      title: (await dialog.find({ text: /What reset wipes/ })) !== undefined,
      rest: rest === undefined ? undefined : JSON.stringify(rest),
    }
    await dialog.unmount()
    const other = await $.ui.mount({
      plugin: 'godmode',
      surface: 'terminal',
      component: 'AskUserQuestion',
      props: { tool: 'AskUserQuestion', questions: [{ question: 'Which colour should the button be?', header: 'Colour', options: [] }] },
    })
    seen.otherDialog = { head: (await other.find({ text: /^GODMODE/ })) !== undefined }
    await other.unmount()
    const pane = await $.ui.mount({ plugin: 'godmode', surface: 'terminal', component: 'Pane', requestId: 'godmode', props: PANE_PROPS })
    seen.pane = {
      title: (await pane.find({ text: 'What reset wipes' })) !== undefined,
      row: (await pane.find({ text: /^Never touched:/ })) !== undefined,
      hint: (await pane.find({ text: 'Answer in the question dialog.' })) !== undefined,
    }
    await pane.unmount()
    const question = questions[0]
    return { result: { questions, answers: { [question?.question ?? '']: 'Cancel' } } } as never
  })
  await $.session.start({ cwd: world.sessionRoot } as Parameters<typeof $.session.start>[0])
  await godmode($)
  return seen
}

test('with the side pane up, the summary is whole in the pane, its head is in godmode\'s dialog alone, and the transcript gets one line', async ($, on) => {
  const seen = await start($, on, true)

  const answer = await godmode($, 'reset')

  expect(JSON.stringify(answer)).toContain('Nothing was wiped')
  expect(seen.pane).toEqual({ title: true, row: true, hint: true })
  expect(seen.dialog?.head).toBe(true)
  expect(seen.dialog?.rest).toContain('side pane')
  // A question that is not godmode's is drawn as the engine draws it.
  expect(seen.otherDialog).toEqual({ head: false })
  expect(seen.logs.filter(line => line.includes('What reset wipes'))).toEqual(['godmode: What reset wipes: shown in the side pane.'])
  expect(seen.logs.some(line => line.startsWith('Never touched:'))).toBe(false)
})

test('the summary goes once the question is answered: the pane drops it and a later dialog is the engine\'s', async ($, on) => {
  await start($, on, true)
  await godmode($, 'reset')

  const pane = await $.ui.mount({ plugin: 'godmode', surface: 'terminal', component: 'Pane', requestId: 'godmode', props: PANE_PROPS })
  expect(await pane.find({ text: 'What reset wipes' })).toBeUndefined()
  const dialog = await $.ui.mount({
    plugin: 'godmode',
    surface: 'terminal',
    component: 'AskUserQuestion',
    props: { tool: 'AskUserQuestion', questions: [{ question: 'Wipe all of this?', header: 'Reset', options: [] }] },
  })
  expect(await dialog.find({ text: /^GODMODE/ })).toBeUndefined()
})

test('with no side pane placed, the transcript lines carry the whole summary, and a short one is whole in the dialog too', async ($, on) => {
  const seen = await start($, on, false)

  await godmode($, 'reset')

  expect(seen.logs).toContain('godmode would wipe from this project:')
  expect(seen.logs.some(line => line.startsWith('Never touched:'))).toBe(true)
  expect(seen.dialog?.head).toBe(true)
  expect(seen.dialog?.title).toBe(true)
  // The reset's list fits in the dialog's rows, so no line points elsewhere.
  expect(seen.dialog?.rest).toBeUndefined()
})

const BIG: SummaryBlock = {
  title: 'What setup will save',
  sections: [
    {
      rows: [
        { area: 'Who', text: 'with others', source: 'you' },
        { area: 'Commands', text: 'test `npm run test:unit && npm run test:e2e` · start `npm run dev`', source: 'scan' },
        { area: 'Git', text: 'branches off main · PRs: your template + rules in docs/conventions/git-workflow.md', source: 'scan' },
        { area: 'Branches', text: 'like PROJ-123-short-description', source: 'scan: commit hook' },
        { area: 'Review', text: 'a person gives the last review; godmode\'s reviewer posts its findings first', source: 'scan: protection' },
        { area: 'Merging', text: 'needs 1 approval from someone other than its author + green CI', source: 'scan: protection' },
        { area: 'QA', text: 'people test the PR before it merges', source: 'with others' },
        { area: 'Tickets', text: 'Jira PROJ · rules in ticket-filing.md', source: 'you' },
        { area: 'Risky', text: 'merge, force-push, delete branches or tickets → asks you first', source: 'careful' },
        { area: 'Attribution', text: 'asked next', source: '?', isOpen: true },
        { area: 'Commits', text: 'agents commit, push and open draft PRs once you say go on a ticket', source: 'default' },
        { area: 'Rules', text: 'all of this in docs/conventions/project-rules.md', source: 'scan' },
      ],
    },
  ],
  lines: [],
}

const rowsUsed = (lines: ReturnType<typeof dialogLines>) => lines.reduce((sum, line) => sum + rowsOf(line.text), 0)

test('the dialog\'s head keeps within the rows a dialog may take, the open line first, and says where the rest is', () => {
  const head = dialogLines({ ...BIG, shownIn: 'log' }, DIALOG_ROWS.terminal)

  expect(rowsUsed(head)).toBeLessThanOrEqual(DIALOG_ROWS.terminal)
  expect(head[0]?.kind).toBe('title')
  expect(head[1]).toEqual({ kind: 'row', text: 'Attribution asked next  (?)', isOpen: true })
  expect(head.at(-1)?.kind).toBe('more')
  expect(head.at(-1)?.text).toMatch(/^\+\d+ more · all of it in the lines above$/)
})

test('with the pane showing it all, the dialog keeps to the title and the open lines', () => {
  const head = dialogLines({ ...BIG, shownIn: 'pane' }, DIALOG_ROWS.terminal)

  expect(head.map(line => line.kind)).toEqual(['title', 'row', 'more'])
  expect(head[1]?.text).toContain('Attribution')
  expect(head[2]?.text).toContain('side pane')
})

test('a summary that fits is drawn whole, with no line about the rest', () => {
  const small: SummaryBlock = { title: 'Setup changes to save', sections: [{ rows: [{ area: '', text: 'care: careful -> not-careful' }] }], lines: [], shownIn: 'log' }

  expect(dialogLines(small, DIALOG_ROWS.terminal)).toEqual([
    { kind: 'title', text: 'GODMODE  Setup changes to save' },
    { kind: 'row', text: 'care: careful -> not-careful', isOpen: false },
  ])
})

test('where more rows are allowed (desktop), the whole summary goes in the dialog', () => {
  const head = dialogLines({ ...BIG, shownIn: 'log' }, DIALOG_ROWS.other)

  expect(head.filter(line => line.kind === 'row')).toHaveLength(12)
  expect(head.some(line => line.kind === 'more')).toBe(false)
  expect(rowsUsed(head)).toBeLessThanOrEqual(DIALOG_ROWS.other)
})
