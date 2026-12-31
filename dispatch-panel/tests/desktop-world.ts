import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

/** What the tests of the graphical layout share: a world beneath the plugin and the rows of one sample run. */

export const MASTER = 'Fix the checkout rounding bug'
export const CHILD = 'Write the failing test'
export const LONER = 'Find every rounding call site'
export const SHELL_ID = 'shell-watch'
export const SHELL_TITLE = 'Watch the cart tests'
export const SHELL_COMMAND = 'pnpm vitest --watch cart'
export const MASTER_BRIEF = 'Totals on the checkout page are off by one cent for some carts.'
/** A vendor model id, as a session reports it. */
export const MODEL = 'claude-opus-5-6'
export const LIST_COLUMNS = 40
export const WIDE_COLUMNS = 100

export const BODY_ROWS = 30

export const paneProps = (bodyColumns: number, placement: 'dock' | 'inline' = 'dock') => ({
  title: 'Dispatched',
  isFocused: false,
  bodyColumns,
  placement,
  scroll: { offset: 0, bodyRows: BODY_ROWS },
  view: {},
})

export const mountDesktop = ($: Engine, bodyColumns = LIST_COLUMNS) =>
  $.ui.mount({
    plugin: 'dispatch-panel',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'dispatches',
    props: paneProps(bodyColumns),
  })

type RateLimit = { kind: string; percentUsed: number; resetsAt?: string }

/** The agents, tool calls and model steps beneath the plugin: agents named after their description, calls that succeed. */
const beneath = (on: On, openPane: () => unknown) => {
  const widths: (number | undefined)[] = []
  on('classic.Stop', () => ({}))
  on('ui.open', (_$, e) => {
    widths.push(e.columns)
    return openPane() as never
  })
  on('agent.spawn', (_$, e) => ({ model: MODEL, agentId: e.description }))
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
      usage: { model: MODEL, input_tokens: 800, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 200 },
    }
  })
  return widths
}

/** What sits beneath the plugin: a clock, agents named after their description, tool calls that succeed. */
export const world = (on: On, openPane: () => unknown = () => ({ value: { isPlaced: true } })) => {
  mock.clock(on, { now: 1_000_000 })
  return beneath(on, openPane)
}

/** The same world with a session whose account reports `rateLimits`, read by the plugin's first tick. */
export const worldWithLimits = async ($: Engine, on: On, rateLimits: readonly RateLimit[]) => {
  const clock = mock.clock(on, { now: Date.parse('2026-10-14T12:00:00Z') })
  mock.store(on)
  on('agent.list', () => ({ value: [] }))
  on('command.register', () => ({ value: {} }) as never)
  on('ui.panes', () => ({ value: [] }))
  on('session.start', (_$, e) => e as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits } }) as never)
  beneath(on, () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/tmp' } as Parameters<typeof $.session.start>[0])
  await clock.advance(1000)
}

export const spawn = ($: Engine, description: string, prompt: string, parentAgentId?: string) =>
  $.agent.spawn({
    tool_use_id: `spawn ${description}`,
    prompt,
    description,
    subagentType: 'general-purpose',
    provider: { plugin: 'core', tier: 'user' },
    parentModel: MODEL,
    background: true,
    fork: false,
    parentAgentId,
  })

export const readFile = ($: Engine, agentId: string, path: string) =>
  $.tool.call({ tool: 'Read', tool_use_id: `${agentId} reads ${path}`, file_path: path, agentId })

export const startShell = ($: Engine, agentId?: string) =>
  $.tool.call({
    tool: 'Bash',
    tool_use_id: `${agentId ?? 'main'} starts the shell`,
    command: SHELL_COMMAND,
    description: SHELL_TITLE,
    run_in_background: true,
    agentId,
  })

/** A master that started two agents, one of which read a file, edited another and left a shell running. */
export const checkoutFix = async ($: Engine, brief = MASTER_BRIEF) => {
  await spawn($, MASTER, brief)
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

type Pane = Awaited<ReturnType<typeof mountDesktop>>

/** From the details of the row that started it: opens a row in place, then its own details from there. */
export const openStartedDetails = async (pane: Pane, id: string) => {
  await pane.press({ key: `started-${id}` })
  await pane.press({ key: `started-details-${id}` })
}

/** Stops a running agent or shell, as the main thread does: its row ends as stopped. */
export const stop = ($: Engine, id: string) => $.tool.call({ tool: 'TaskStop', tool_use_id: `stop ${id}`, task_id: id })

/** One finished request of an agent: 800 tokens in and 200 out. */
export const request = async ($: Engine, agentId: string) => {
  const stream = $.turn.step({ turnId: `turn ${agentId}`, index: 0, model: MODEL, messageCount: 3, agentId })
  for await (const _chunk of stream) {
    // drain the step
  }
}
