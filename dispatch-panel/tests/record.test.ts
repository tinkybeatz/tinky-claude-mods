import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import {
  MAX_BRIEF,
  MAX_COMMAND,
  MAX_FILES,
  MAX_STEPS,
  MAX_TOKEN_SAMPLES,
  fileTouchOf,
  withEnd,
  withFile,
  withStep,
  withTokens,
} from '../hooks/record'
import type { Dispatch } from '../types'

const START = 1_000_000
const MINUTE = 60_000

const agentRow = (extra: Partial<Dispatch> = {}): Dispatch => ({
  id: 'agent-1',
  kind: 'agent',
  label: 'general-purpose',
  purpose: 'Sort the imports',
  status: 'running',
  startedAt: START,
  ...extra,
})

const shellRow = (extra: Partial<Dispatch> = {}): Dispatch => agentRow({ id: 'shell-1', kind: 'shell', label: 'bash', ...extra })

const stepTexts = (row: Dispatch | undefined) => (row?.steps ?? []).map(step => step.text)

test('the step log keeps the newest steps and counts the ones it dropped', () => {
  const extra = 5
  let row = agentRow()
  for (let index = 0; index < MAX_STEPS; index += 1) row = withStep(row, START + index, `step ${index}`)

  expect(row.steps).toHaveLength(MAX_STEPS)
  expect(row.droppedSteps).toBe(0)

  for (let index = MAX_STEPS; index < MAX_STEPS + extra; index += 1) row = withStep(row, START + index, `step ${index}`)

  expect(row.steps).toHaveLength(MAX_STEPS)
  expect(row.steps?.[0]).toEqual({ at: START + extra, text: `step ${extra}` })
  expect(row.steps?.at(-1)).toEqual({ at: START + MAX_STEPS + extra - 1, text: `step ${MAX_STEPS + extra - 1}` })
  expect(row.droppedSteps).toBe(extra)

  // The count is of every step ever dropped, not of the last overflow.
  expect(withStep(row, START + 999, 'one more').droppedSteps).toBe(extra + 1)
})

test('an immediate repeat of a step is one step, and a later repeat is a new one', () => {
  const once = withStep(agentRow(), START, 'running tests')
  const twice = withStep(once, START + 500, 'running tests')

  expect(twice.steps).toEqual([{ at: START, text: 'running tests' }])

  const later = withStep(withStep(twice, START + 600, 'editing totals.ts'), START + 700, 'running tests')

  expect(stepTexts(later)).toEqual(['running tests', 'editing totals.ts', 'running tests'])
  expect(later.droppedSteps).toBe(0)
})

test('a file is listed once, with the strongest thing done to it', () => {
  const path = '/repo/src/totals.ts'
  const read = withFile(agentRow(), { path, kind: 'read' })
  const edited = withFile(read, { path, kind: 'edit' })

  expect(edited.files).toEqual([{ path, kind: 'edit' }])
  expect(withFile(edited, { path, kind: 'read' }).files).toEqual([{ path, kind: 'edit' }])

  const created = withFile(agentRow(), { path, kind: 'new' })

  expect(withFile(withFile(created, { path, kind: 'edit' }), { path, kind: 'read' }).files).toEqual([{ path, kind: 'new' }])
  expect(withFile(read, { path, kind: 'new' }).files).toEqual([{ path, kind: 'new' }])
})

test('files stay in first-touch order when one of them is touched again', () => {
  let row = agentRow()
  for (const path of ['/repo/a.ts', '/repo/b.ts', '/repo/c.ts']) row = withFile(row, { path, kind: 'read' })
  row = withFile(row, { path: '/repo/a.ts', kind: 'edit' })

  expect(row.files).toEqual([
    { path: '/repo/a.ts', kind: 'edit' },
    { path: '/repo/b.ts', kind: 'read' },
    { path: '/repo/c.ts', kind: 'read' },
  ])
})

test('the file list is capped, dropping the files touched first', () => {
  const extra = 3
  let row = agentRow()
  for (let index = 0; index < MAX_FILES + extra; index += 1) row = withFile(row, { path: `/repo/file-${index}.ts`, kind: 'read' })

  expect(row.files).toHaveLength(MAX_FILES)
  expect(row.droppedFiles).toBe(extra)
  expect(row.files?.[0]?.path).toBe(`/repo/file-${extra}.ts`)
  expect(row.files?.at(-1)?.path).toBe(`/repo/file-${MAX_FILES + extra - 1}.ts`)
})

test('tokens add up within a minute of the run, and the next minute starts a new sample', () => {
  const first = withTokens(agentRow(), START + 10_000, 100)
  const sameMinute = withTokens(first, START + 50_000, 50)

  expect(sameMinute.tokenSamples).toEqual([{ minute: 0, tokens: 150 }])

  const nextMinute = withTokens(sameMinute, START + MINUTE + 1000, 30)

  expect(nextMinute.tokenSamples).toEqual([
    { minute: 0, tokens: 150 },
    { minute: 1, tokens: 30 },
  ])

  // Minutes count from the agent's own start, and a quiet minute leaves no sample.
  expect(withTokens(nextMinute, START + 4 * MINUTE + 59_000, 7).tokenSamples?.at(-1)).toEqual({ minute: 4, tokens: 7 })
})

test('the token samples are capped at the latest minutes', () => {
  const extra = 4
  let row = agentRow()
  for (let minute = 0; minute < MAX_TOKEN_SAMPLES + extra; minute += 1) row = withTokens(row, START + minute * MINUTE, minute + 1)

  expect(row.tokenSamples).toHaveLength(MAX_TOKEN_SAMPLES)
  expect(row.tokenSamples?.[0]).toEqual({ minute: extra, tokens: extra + 1 })
  expect(row.tokenSamples?.at(-1)).toEqual({ minute: MAX_TOKEN_SAMPLES + extra - 1, tokens: MAX_TOKEN_SAMPLES + extra })
})

test('an end sets the status and the end time, and logs how the row ended', () => {
  const at = START + 90_000
  const cases = [
    { row: agentRow(), status: 'done', step: 'handed back its result' },
    { row: agentRow(), status: 'failed', step: 'failed' },
    { row: agentRow(), status: 'killed', step: 'was stopped' },
    { row: shellRow(), status: 'done', step: 'finished' },
    { row: shellRow(), status: 'failed', step: 'failed' },
    { row: shellRow(), status: 'killed', step: 'was stopped' },
  ]

  for (const { row, status, step } of cases) {
    const ended = withEnd(withStep(row, START, 'running tests'), status, at)

    expect(ended.status).toBe(status)
    expect(ended.endedAt).toBe(at)
    expect(ended.steps).toEqual([
      { at: START, text: 'running tests' },
      { at, text: step },
    ])
  }
})

test('a row that already has an end time keeps it', () => {
  const firstEnd = START + 30_000
  const ended = withEnd(agentRow({ endedAt: firstEnd }), 'killed', START + 90_000)

  expect(ended.status).toBe('killed')
  expect(ended.endedAt).toBe(firstEnd)
  expect(ended.steps).toEqual([{ at: firstEnd, text: 'was stopped' }])
})

test('a finished tool call names the file it touched, and how', () => {
  const file_path = '/repo/src/totals.ts'

  expect(fileTouchOf('Read', { file_path }, { type: 'text' })).toEqual({ path: file_path, kind: 'read' })
  expect(fileTouchOf('Edit', { file_path, old_string: 'a', new_string: 'b' }, {})).toEqual({ path: file_path, kind: 'edit' })
  expect(fileTouchOf('NotebookEdit', { notebook_path: '/repo/plot.ipynb' }, {})).toEqual({ path: '/repo/plot.ipynb', kind: 'edit' })
  expect(fileTouchOf('Write', { file_path, content: 'x' }, { type: 'create', filePath: file_path })).toEqual({
    path: file_path,
    kind: 'new',
  })
  expect(fileTouchOf('Write', { file_path, content: 'x' }, { type: 'update', filePath: file_path })).toEqual({
    path: file_path,
    kind: 'edit',
  })
  // A Write whose result does not say what it did is not claimed as a new file.
  expect(fileTouchOf('Write', { file_path, content: 'x' }, undefined)).toEqual({ path: file_path, kind: 'edit' })
})

test('a tool call that names no file touches none', () => {
  expect(fileTouchOf('Bash', { command: 'ls /repo/src' }, { stdout: '' })).toBeUndefined()
  expect(fileTouchOf('Grep', { pattern: 'total', path: '/repo/src' }, {})).toBeUndefined()
  expect(fileTouchOf('Read', { file_path: '' }, {})).toBeUndefined()
  expect(fileTouchOf('Read', { file_path: 42 }, {})).toBeUndefined()
  // A tool the panel does not know as a file tool is not guessed at from its input.
  expect(fileTouchOf('mcp__docs__publish', { file_path: '/repo/notes.md' }, {})).toBeUndefined()
})

test('a very long path is cut from the front, so the file name stays', () => {
  const long = `/repo/${'deeply/nested/'.repeat(40)}totals.ts`
  const touch = fileTouchOf('Read', { file_path: long }, {})

  expect(touch?.kind).toBe('read')
  expect(touch?.path.endsWith('nested/totals.ts')).toBe(true)
  expect(touch?.path.startsWith('…')).toBe(true)
  expect((touch?.path.length ?? long.length) < long.length).toBe(true)

  // The same long path read twice is still one file.
  const again = fileTouchOf('Read', { file_path: long }, {})
  expect(again).toEqual(touch)
})

/**
 * The rows as the plugin last wrote them. The terminal layout draws only a part of a row,
 * so the hooks' effect on its log, files and brief is read from the write itself.
 */
const watchRows = (on: On) => {
  const seen: { rows: readonly Dispatch[] } = { rows: [] }
  on('state.set', (_$, e, next) => {
    if (e.plugin === 'dispatch-panel' && e.key === 'dispatches') seen.rows = e.value
    return next(e)
  })
  return (id: string) => seen.rows.find(row => row.id === id)
}

const spawn = ($: Engine, input: { id: string; description: string; prompt?: string; parentAgentId?: string }) =>
  $.agent.spawn({
    tool_use_id: input.id,
    prompt: input.prompt ?? input.description,
    description: input.description,
    subagentType: 'general-purpose',
    provider: { plugin: 'core', tier: 'user' },
    parentModel: 'test-model',
    background: true,
    fork: false,
    parentAgentId: input.parentAgentId,
  })

/** Each spawned agent gets its call's `tool_use_id` as its id, so a test names its agents. */
const answerSpawns = (on: On) => on('agent.spawn', (_$, e) => ({ model: 'test-model', agentId: e.tool_use_id }))

test('an agent that starts another logs it as a step, and the started agent knows its parent', async ($, on) => {
  mock.clock(on, { now: START })
  const rowOf = watchRows(on)
  answerSpawns(on)

  await spawn($, { id: 'lead', description: 'Tidy the report module' })
  await spawn($, { id: 'helper', description: 'Compare two date libraries', parentAgentId: 'lead' })
  await spawn($, { id: 'second', description: '', prompt: 'List the unused exports\nThen report back.', parentAgentId: 'lead' })

  expect(rowOf('lead')?.steps).toEqual([
    { at: START, text: 'started "Compare two date libraries"' },
    { at: START, text: 'started "List the unused exports"' },
  ])
  expect(rowOf('helper')?.parentId).toBe('lead')
  expect(stepTexts(rowOf('helper'))).toEqual([])
})

test('an agent the main thread starts logs nothing on any other row', async ($, on) => {
  mock.clock(on, { now: START })
  const rowOf = watchRows(on)
  answerSpawns(on)

  await spawn($, { id: 'lead', description: 'Tidy the report module' })
  await spawn($, { id: 'other', description: 'Write the changelog' })

  expect(stepTexts(rowOf('lead'))).toEqual([])
  expect(rowOf('other')?.parentId).toBeUndefined()
})

test("an agent's tool calls are logged as steps, and only a call that succeeded adds its file", async ($, on) => {
  mock.clock(on, { now: START })
  const rowOf = watchRows(on)
  answerSpawns(on)
  on('tool.call', (_$, e) => {
    if (e.tool_use_id === 'use-denied') return { deny: 'not allowed here' }
    if (e.tool_use_id === 'use-failed') return { isError: true, result: 'disk full', text: 'disk full' }
    return { result: e.tool === 'Write' ? { type: 'create' } : {} }
  })

  await spawn($, { id: 'agent-1', description: 'Tidy the report module' })
  const agentId = 'agent-1'
  await $.tool.call({ tool: 'Read', tool_use_id: 'use-read', file_path: '/repo/src/totals.ts', agentId })
  await $.tool.call({ tool: 'Edit', tool_use_id: 'use-denied', file_path: '/repo/src/secret.ts', old_string: 'a', new_string: 'b', agentId })
  await $.tool.call({ tool: 'Write', tool_use_id: 'use-failed', file_path: '/repo/src/full.ts', content: 'x', agentId })

  expect(rowOf('agent-1')?.files).toEqual([{ path: '/repo/src/totals.ts', kind: 'read' }])
  expect(stepTexts(rowOf('agent-1'))).toEqual(['reading totals.ts', 'editing secret.ts (denied)', 'writing full.ts (failed)'])

  await $.tool.call({ tool: 'Write', tool_use_id: 'use-write', file_path: '/repo/src/fresh.ts', content: 'x', agentId })
  await $.tool.call({ tool: 'Edit', tool_use_id: 'use-edit', file_path: '/repo/src/totals.ts', old_string: 'a', new_string: 'b', agentId })

  expect(rowOf('agent-1')?.files).toEqual([
    { path: '/repo/src/totals.ts', kind: 'edit' },
    { path: '/repo/src/fresh.ts', kind: 'new' },
  ])
})

test("a tool call on the main thread is nobody's step", async ($, on) => {
  mock.clock(on, { now: START })
  const rowOf = watchRows(on)
  answerSpawns(on)
  on('tool.call', () => ({ result: {} }))

  await spawn($, { id: 'agent-1', description: 'Tidy the report module' })
  await $.tool.call({ tool: 'Read', tool_use_id: 'use-main', file_path: '/repo/src/totals.ts' })

  expect(stepTexts(rowOf('agent-1'))).toEqual([])
  expect(rowOf('agent-1')?.files).toBeUndefined()
})

test('a long brief and a long command are cut to their caps, and short ones are kept whole', async ($, on) => {
  mock.clock(on, { now: START })
  const rowOf = watchRows(on)
  answerSpawns(on)
  on('tool.call', { tool: 'Bash' }, (_$, e) => ({
    result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: e.tool_use_id },
  }))
  const longBrief = `Tidy the report module. ${'Keep every public name. '.repeat(200)}`
  const longCommand = `npm run build -- ${'--flag=value '.repeat(100)}`

  await spawn($, { id: 'long', description: 'Tidy the report module', prompt: longBrief })
  await spawn($, { id: 'short', description: 'Write the changelog', prompt: 'List what changed since the last release.' })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'shell-long', command: longCommand, run_in_background: true })
  await $.tool.call({ tool: 'Bash', tool_use_id: 'shell-short', command: 'npm run dev', run_in_background: true })

  expect(longBrief.length > MAX_BRIEF).toBe(true)
  expect(rowOf('long')?.brief).toBe(longBrief.slice(0, MAX_BRIEF))
  expect(rowOf('short')?.brief).toBe('List what changed since the last release.')
  expect(longCommand.length > MAX_COMMAND).toBe(true)
  expect(rowOf('shell-long')?.command).toBe(longCommand.slice(0, MAX_COMMAND))
  expect(rowOf('shell-short')?.command).toBe('npm run dev')
})

test("an agent's requests are sampled by the minute of its run they ended in", async ($, on) => {
  const clock = mock.clock(on, { now: START })
  const rowOf = watchRows(on)
  answerSpawns(on)
  on('turn.step', async function* (_$, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: {
        model: 'test-model',
        input_tokens: 100,
        cache_read_input_tokens: 20,
        cache_creation_input_tokens: 5,
        output_tokens: 10,
      },
    }
  })
  const step = async (index: number) => {
    const stream = $.turn.step({ turnId: 'turn-1', index, model: 'test-model', messageCount: 3, agentId: 'agent-1' })
    for await (const _chunk of stream) {
      // drain the step
    }
  }

  await spawn($, { id: 'agent-1', description: 'Tidy the report module' })
  await step(0)
  await step(1)
  await clock.advance(MINUTE)
  await step(2)

  expect(rowOf('agent-1')?.tokenSamples).toEqual([
    { minute: 0, tokens: 270 },
    { minute: 1, tokens: 135 },
  ])
})

test('a shell that is stopped, and one whose notice says it failed, end with that as their last step', async ($, on) => {
  const clock = mock.clock(on, { now: START })
  const rowOf = watchRows(on)
  on('tool.call', { tool: 'Bash' }, (_$, e) => ({
    result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: e.tool_use_id },
  }))
  on('tool.call', { tool: 'TaskStop' }, () => ({ result: { message: 'stopped', task_id: 'shell-stop', task_type: 'shell' } }))
  on('session.receive', (_$, e) => ({ text: e.text }))

  for (const id of ['shell-stop', 'shell-bad']) {
    await $.tool.call({ tool: 'Bash', tool_use_id: id, command: 'sleep 30', run_in_background: true })
  }
  await clock.advance(5000)
  await $.tool.call({ tool: 'TaskStop', tool_use_id: 'use-stop', task_id: 'shell-stop' })
  await $.session.receive({
    origin: { kind: 'task-notification' },
    text: '<task-notification>\n<task-id>shell-bad</task-id>\n<status>failed</status>\n<summary>Background command failed</summary>\n</task-notification>',
  })

  expect(rowOf('shell-stop')?.status).toBe('killed')
  expect(rowOf('shell-stop')?.endedAt).toBe(START + 5000)
  expect(rowOf('shell-stop')?.steps).toEqual([{ at: START + 5000, text: 'was stopped' }])
  expect(rowOf('shell-bad')?.status).toBe('failed')
  expect(rowOf('shell-bad')?.steps).toEqual([{ at: START + 5000, text: 'failed' }])
})

test('an end reported again with another status corrects the last step instead of adding one', () => {
  const done = withEnd(withStep(agentRow(), START, 'running tests'), 'done', START + 5_000)
  const corrected = withEnd(done, 'failed', START + 9_000)

  expect(corrected.status).toBe('failed')
  expect(corrected.steps?.map(step => step.text)).toEqual(['running tests', 'failed'])
})

test('an agent that was woken and ended again has both ends in its log', () => {
  const first = withEnd(agentRow(), 'done', START + 5_000)
  const woken: Dispatch = { ...first, status: 'running', endedAt: undefined }
  const second = withEnd(woken, 'done', START + 60_000)

  expect(second.steps?.map(step => step.at)).toEqual([START + 5_000, START + 60_000])
})
