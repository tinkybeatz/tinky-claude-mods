import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { MAX_STEPS } from '../hooks/record'

const MASTER = 'Fix the checkout rounding bug'
const CHILD = 'Write the failing test'
const LONER = 'Find every rounding call site'
const SHELL_ID = 'shell-watch'
const SHELL_TITLE = 'Watch the cart tests'
const SHELL_COMMAND = 'pnpm vitest --watch cart'
const MASTER_BRIEF = 'Totals on the checkout page are off by one cent for some carts.'
const LIST_COLUMNS = 40
const WIDE_COLUMNS = 100

const paneProps = (bodyColumns: number) => ({
  title: 'Dispatched',
  isFocused: false,
  bodyColumns,
  placement: 'dock' as const,
  scroll: { offset: 0, bodyRows: 30 },
  view: {},
})

const mountDesktop = ($: Engine, bodyColumns = LIST_COLUMNS) =>
  $.ui.mount({
    plugin: 'dispatch-panel',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'dispatches',
    props: paneProps(bodyColumns),
  })

/** What sits beneath the plugin: a clock, agents named after their description, tool calls that succeed. */
const world = (on: On, openPane: () => unknown = () => ({ value: { isPlaced: true } })) => {
  const widths: (number | undefined)[] = []
  mock.clock(on, { now: 1_000_000 })
  on('classic.Stop', () => ({}))
  on('ui.open', (_$, e) => {
    widths.push(e.columns)
    return openPane() as never
  })
  on('agent.spawn', (_$, e) => ({ model: 'test-model', agentId: e.description }))
  on('tool.call', (_$, e) => {
    if (e.tool !== 'Bash' || e.run_in_background !== true) return { result: {} }
    return { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: SHELL_ID } }
  })
  on('turn.step', async function* (_$, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { model: 'test-model', input_tokens: 800, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 200 },
    }
  })
  return widths
}

const spawn = ($: Engine, description: string, prompt: string, parentAgentId?: string) =>
  $.agent.spawn({
    tool_use_id: `spawn ${description}`,
    prompt,
    description,
    subagentType: 'general-purpose',
    provider: { plugin: 'core', tier: 'user' },
    parentModel: 'test-model',
    background: true,
    fork: false,
    parentAgentId,
  })

const readFile = ($: Engine, agentId: string, path: string) =>
  $.tool.call({ tool: 'Read', tool_use_id: `${agentId} reads ${path}`, file_path: path, agentId })

const startShell = ($: Engine, agentId?: string) =>
  $.tool.call({
    tool: 'Bash',
    tool_use_id: `${agentId ?? 'main'} starts the shell`,
    command: SHELL_COMMAND,
    description: SHELL_TITLE,
    run_in_background: true,
    agentId,
  })

/** A master that started two agents, one of which read a file, edited another and left a shell running. */
const checkoutFix = async ($: Engine) => {
  await spawn($, MASTER, MASTER_BRIEF)
  await spawn($, LONER, 'List every place a money amount is rounded.', MASTER)
  await spawn($, CHILD, 'Write one test that fails today.', MASTER)
  await readFile($, CHILD, 'cart/totals.ts')
  await $.tool.call({
    tool: 'Edit',
    tool_use_id: 'use-edit',
    file_path: 'cart/__tests__/totals.test.ts',
    old_string: 'a',
    new_string: 'b',
    agentId: CHILD,
  })
  await startShell($, CHILD)
}

test('the pane draws the terminal layout on the terminal and the graphical one on the desktop', async ($, on) => {
  world(on)
  await spawn($, MASTER, MASTER_BRIEF)

  const terminal = await $.ui.mount({
    plugin: 'dispatch-panel',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'dispatches',
    props: paneProps(LIST_COLUMNS),
  })
  expect(await terminal.find({ type: 'Button', text: 'Active (1)' })).toBeDefined()
  expect(await terminal.find({ text: 'Dispatches' })).toBeUndefined()

  const desktop = await mountDesktop($)
  expect(await desktop.find({ type: 'Text', text: 'Dispatches' })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: '1 active · 0 finished' })).toBeDefined()
  expect(await desktop.find({ text: 'Active (1)' })).toBeUndefined()
  expect(await desktop.find({ type: 'Svg' })).toBeDefined()
})

test('a minimized pane draws only the counts', async ($, on) => {
  world(on)
  await spawn($, MASTER, MASTER_BRIEF)

  const widget = await $.ui.mount({
    plugin: 'dispatch-panel',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'dispatches',
    // Engines older than the minimized seat do not name `widget` in their types, so the props are not checked here.
    props: { ...paneProps(LIST_COLUMNS), placement: 'widget' } as never,
  })

  expect(await widget.find({ text: '1 active · 0 finished' })).toBeDefined()
  expect(await widget.find({ text: MASTER })).toBeUndefined()
  expect(await widget.find({ type: 'Button' })).toBeUndefined()
})

test('a card lists everything its agent started, at any depth, once it is expanded', async ($, on) => {
  world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)

  expect(await pane.find({ key: `toggle-${MASTER}` })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: '3 inside' })).toBeDefined()
  expect(await pane.find({ text: CHILD })).toBeUndefined()
  expect(await pane.find({ text: SHELL_TITLE })).toBeUndefined()

  await pane.press({ key: `toggle-${MASTER}` })

  expect(await pane.find({ key: `toggle-${CHILD}` })).toBeDefined()
  expect(await pane.find({ key: `toggle-${LONER}` })).toBeDefined()
  expect((await pane.find({ key: `toggle-${SHELL_ID}` }))?.text).toBe(SHELL_TITLE)
  expect(await pane.find({ type: 'Text', text: 'shell' })).toBeDefined()

  await pane.press({ key: `toggle-${MASTER}` })
  expect(await pane.find({ key: `toggle-${CHILD}` })).toBeUndefined()
})

test("a row's drawer shows what it is doing, its last two steps and the way to its details", async ($, on) => {
  world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)
  await pane.press({ key: `toggle-${MASTER}` })

  expect(await pane.find({ text: 'editing totals.test.ts' })).toBeUndefined()
  expect(await pane.find({ key: `details-${CHILD}` })).toBeUndefined()

  await pane.press({ key: `toggle-${CHILD}` })

  expect(await pane.find({ type: 'Text', text: 'thinking' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'running tests' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'editing totals.test.ts' })).toBeDefined()
  expect(await pane.find({ text: 'reading totals.ts' })).toBeUndefined()
  expect((await pane.find({ key: `details-${CHILD}` }))?.text).toBe('Open full details')
})

const SECTION_KEYS = ['brief', 'started', 'activity', 'files', 'tokens'].map(name => `section-${name}`)

test('the details of a master show all five sections and what everything it started used', async ($, on) => {
  world(on)
  await checkoutFix($)
  const stream = $.turn.step({ turnId: 'turn-1', index: 0, model: 'test-model', messageCount: 3, agentId: CHILD })
  for await (const _chunk of stream) {
    // drain the step
  }
  const pane = await mountDesktop($)

  await pane.press({ key: `details-${MASTER}` })

  for (const key of SECTION_KEYS) expect(await pane.find({ key })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'Main thread' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: MASTER_BRIEF })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: `started "${CHILD}"` })).toBeDefined()

  expect(await pane.find({ text: 'Used by everything it started' })).toBeUndefined()
  await pane.press({ key: 'section-tokens' })
  expect(await pane.find({ text: 'Used by everything it started' })).toBeDefined()
  // The child's one request: 800 in and 200 out. The master itself made none.
  expect(await pane.find({ type: 'Text', text: '1.0k' })).toBeDefined()
})

test('the details of a subagent that started nothing leave out what it started and what that used', async ($, on) => {
  world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })
  await pane.press({ key: 'section-tokens' })
  await pane.press({ key: 'section-files' })

  await pane.press({ key: `started-${LONER}` })

  expect(await pane.find({ type: 'Text', text: `Main thread  ›  ${MASTER}` })).toBeDefined()
  expect(await pane.find({ key: 'section-started' })).toBeUndefined()
  expect(await pane.find({ key: 'section-tokens' })).toBeDefined()
  expect(await pane.find({ text: 'Input, all requests added up' })).toBeDefined()
  expect(await pane.find({ text: 'Used by everything it started' })).toBeUndefined()
  expect(await pane.find({ text: 'No files read or changed' })).toBeDefined()
})

test('the details of a subagent list the files it touched and the shell it started', async ($, on) => {
  world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })
  await pane.press({ key: 'section-files' })

  await pane.press({ key: `started-${CHILD}` })

  expect(await pane.find({ key: `started-${SHELL_ID}` })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'cart/__tests__/totals.test.ts' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'edit' })).toBeDefined()
})

test('the details of a shell show its command, and no files or tokens', async ($, on) => {
  world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })

  await pane.press({ key: `started-${SHELL_ID}` })

  expect((await pane.find({ key: 'section-brief' }))?.text).toBe('The command it runs')
  expect(await pane.find({ type: 'Text', text: SHELL_COMMAND })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: `${MASTER}  ›  ${CHILD}` })).toBeDefined()
  expect(await pane.find({ key: 'section-activity' })).toBeDefined()
  for (const name of ['started', 'files', 'tokens']) expect(await pane.find({ key: `section-${name}` })).toBeUndefined()
})

test('a section header hides and shows its body', async ($, on) => {
  world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })
  expect(await pane.find({ text: MASTER_BRIEF })).toBeDefined()

  await pane.press({ key: 'section-brief' })
  expect(await pane.find({ text: MASTER_BRIEF })).toBeUndefined()
  expect(await pane.find({ key: 'section-brief' })).toBeDefined()

  await pane.press({ key: 'section-brief' })
  expect(await pane.find({ text: MASTER_BRIEF })).toBeDefined()
})

test('opening the details asks for a wider pane, draws beside the list once it is, and closing asks the width back', async ($, on) => {
  const widths = world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)

  await pane.press({ key: `details-${MASTER}` })

  expect(widths).toEqual([LIST_COLUMNS + Math.round(LIST_COLUMNS * 1.5)])
  // Still at the list's width: the details take the list's place.
  expect((await pane.find({ key: 'close-details' }))?.text).toBe('Back')
  expect(await pane.find({ key: 'tab-active' })).toBeUndefined()

  await pane.redraw(paneProps(WIDE_COLUMNS))
  expect((await pane.find({ key: 'close-details' }))?.text).toBe('Close')
  expect(await pane.find({ key: 'tab-active' })).toBeDefined()
  expect(await pane.find({ key: 'section-brief' })).toBeDefined()

  // Another row's details need no new width.
  await pane.press({ key: `started-${CHILD}` })
  expect(widths).toHaveLength(1)

  await pane.press({ key: 'close-details' })
  expect(widths).toEqual([WIDE_COLUMNS, LIST_COLUMNS])
  expect(await pane.find({ key: 'close-details' })).toBeUndefined()
  expect(await pane.find({ key: 'tab-active' })).toBeDefined()

  // The pane is drawn once more at the wide width before the host narrows it: that is not the list's width.
  await pane.press({ key: `details-${MASTER}` })
  expect(widths.at(-1)).toBe(WIDE_COLUMNS)
})

test('the details share the pane with the list from the first width that fits both, not before', async ($, on) => {
  world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })

  // 30 cells is the least the details are drawn in beside the list.
  await pane.redraw(paneProps(LIST_COLUMNS + 29))
  expect((await pane.find({ key: 'close-details' }))?.text).toBe('Back')

  await pane.redraw(paneProps(LIST_COLUMNS + 30))
  expect((await pane.find({ key: 'close-details' }))?.text).toBe('Close')
  expect(await pane.find({ key: 'tab-active' })).toBeDefined()
})

test('each surface asks for a width from its own list, not from another surface drawn wider', async ($, on) => {
  const widths = world(on)
  await checkoutFix($)
  const pane = await mountDesktop($)
  const editor = await $.ui.mount({
    plugin: 'dispatch-panel',
    surface: 'vscode',
    component: 'Pane',
    requestId: 'dispatches',
    props: paneProps(60),
  })

  await pane.press({ key: `details-${MASTER}` })

  expect(widths).toEqual([LIST_COLUMNS + Math.round(LIST_COLUMNS * 1.5)])
  await editor.unmount()
})

test('dropping every row from the command closes the details and asks the width back', async ($, on) => {
  const widths = world(on)
  on('command.register', () => ({ value: {} }) as never)
  await checkoutFix($)
  const pane = await mountDesktop($)
  await pane.press({ key: `details-${MASTER}` })
  await pane.redraw(paneProps(WIDE_COLUMNS))

  await $.command.run({ command: 'dispatches', args: 'clear all' } as Parameters<typeof $.command.run>[0])

  expect(await pane.find({ key: 'close-details' })).toBeUndefined()
  expect(await pane.find({ text: 'Nothing running.' })).toBeDefined()
  expect(widths.at(-1)).toBe(LIST_COLUMNS)
})

test('the details still open, in place of the list, when the host refuses the width', async ($, on) => {
  const widths = world(on, () => ({ deny: 'no room' }))
  await checkoutFix($)
  const pane = await mountDesktop($)

  await pane.press({ key: `details-${MASTER}` })

  expect(widths).toHaveLength(1)
  expect((await pane.find({ key: 'close-details' }))?.text).toBe('Back')
  expect(await pane.find({ key: 'section-brief' })).toBeDefined()
  expect(await pane.find({ key: 'tab-active' })).toBeUndefined()

  await pane.press({ key: 'close-details' })
  expect(await pane.find({ key: 'tab-active' })).toBeDefined()
})

test('clearing the finished rows closes the details of a row it drops', async ($, on) => {
  const widths = world(on)
  await startShell($)
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [] })
  const pane = await mountDesktop($)
  expect(await pane.find({ text: 'Nothing running.' })).toBeDefined()
  expect(await pane.find({ key: 'clear' })).toBeUndefined()

  await pane.press({ key: 'tab-finished' })
  expect(await pane.find({ type: 'Text', text: 'Finished' })).toBeDefined()
  await pane.press({ key: `details-${SHELL_ID}` })
  expect(await pane.find({ key: 'close-details' })).toBeDefined()
  await pane.redraw(paneProps(WIDE_COLUMNS))

  await pane.press({ key: 'clear' })

  expect(await pane.find({ key: 'close-details' })).toBeUndefined()
  expect(await pane.find({ text: 'Nothing finished yet.' })).toBeDefined()
  expect(widths.at(-1)).toBe(LIST_COLUMNS)
})

test('a step log that outgrew its cap says how many earlier steps were not kept', async ($, on) => {
  const extra = 5
  world(on)
  await spawn($, MASTER, MASTER_BRIEF)
  for (let index = 0; index < MAX_STEPS + extra; index += 1) {
    await readFile($, MASTER, `cart/file-${index}.ts`)
  }
  const pane = await mountDesktop($)

  await pane.press({ key: `details-${MASTER}` })

  expect(await pane.find({ type: 'Text', text: `${extra} earlier steps not kept` })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: `${MAX_STEPS + extra} steps` })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'reading file-0.ts' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: `reading file-${MAX_STEPS + extra - 1}.ts` })).toBeDefined()
})

test('the editor and mobile surfaces draw the graphical layout too', async ($, on) => {
  world(on)
  await spawn($, MASTER, MASTER_BRIEF)

  for (const surface of ['vscode', 'mobile'] as const) {
    const pane = await $.ui.mount({
      plugin: 'dispatch-panel',
      surface,
      component: 'Pane',
      requestId: 'dispatches',
      props: paneProps(LIST_COLUMNS),
    })
    expect(await pane.find({ text: 'Dispatches' })).toBeDefined()
    expect(await pane.find({ type: 'Button', key: `details-${MASTER}` })).toBeDefined()
    await pane.unmount()
  }
})
