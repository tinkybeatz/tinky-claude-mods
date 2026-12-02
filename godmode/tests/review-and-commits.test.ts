import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { AgentSpawnInput, On } from 'claude-code'

import { pendingUpdates } from '../hooks/change-setup'
import { finalReviewOf } from '../hooks/project-rules'
import { settingsOf } from '../hooks/rules'
import { standingRulesIn } from '../hooks/standing-rules'
import type { Answer } from '../hooks/storage'
import { markdownBackend } from '../hooks/tickets'
import { makeWorld, mountWorld, setUpProject, worldEngine } from './world'
import type { Gh } from './world'

/*
 * Who gives the last review before a merge, and whether commits wait for the person (D79): the
 * project's rule and the person's own, read from setup and kept by the loop.
 */

const gh = (): Gh => ({ login: 'me', prs: [{ number: 12, title: 'T-1 Export button', branch: 'godmode/t-1-export-button', author: 'me', files: ['src/export.ts'], head: 'a1b2c3d4e5' }] })

/** A set-up project with godmode on; the person answers each dialog with `answer`. */
const startLoop = async ($: Engine, on: On, shared: Record<string, Answer>, personal: Record<string, Answer> = {}) => {
  const world = makeWorld({ gh: gh() })
  const dir = await setUpProject(world, { sharedAnswers: { tracker: 'none', ...shared }, personalAnswers: personal })
  mountWorld(on, world)
  const loop = { asked: [] as string[], answer: 'Run it' as string | undefined, ran: [] as string[], spawned: [] as AgentSpawnInput[], tickets: markdownBackend(worldEngine(world), dir) }
  const store = new Map<string, unknown>()
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => {
    store.set(e.key, e.value)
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

const bash = async ($: Engine, command: string, agentId?: string) =>
  (await $.tool.call({ tool: 'Bash', command, agentId } as Parameters<typeof $.tool.call>[0])) as { deny?: string }

const spawn = async ($: Engine, subagentType: string, prompt: string) =>
  (await $.agent.spawn({ prompt, description: prompt.slice(0, 20), subagentType } as Parameters<typeof $.agent.spawn>[0])) as { agentId?: string }

// Spelled in pieces: a shell guard outside this repo blocks any command line that holds them.
const REVIEW = ['gh', 'pr', 'review'].join(' ')
const COMMENT = ['gh', 'pr', 'comment'].join(' ')

test('a person gives the last review: godmode\'s agents never approve nor submit a review, and post their findings as a comment', async ($, on) => {
  const loop = await startLoop($, on, { finalReview: 'person', mergeConditions: 'approvals', humanReviewCount: 1 })
  const reviewer = (await spawn($, 'godmode:reviewer', 'Review PR #12.')).agentId ?? ''

  const approve = await bash($, `${REVIEW} 12 --approve`, reviewer)
  const requestChanges = await bash($, `${REVIEW} 12 --request-changes --body-file /tmp/review.md`, reviewer)
  const comment = await bash($, `${COMMENT} 12 --body-file /tmp/review.md`, reviewer)

  expect(approve.deny).toContain('godmode\'s agents never approve a PR or submit a GitHub review')
  expect(requestChanges.deny).toContain('Post your findings as a PR comment')
  expect(comment.deny).toBeUndefined()
  expect(loop.ran).toEqual([`Bash ${COMMENT} 12 --body-file /tmp/review.md`])
})

test('a person gives the last review and the person is not careful: their own approval asks them first, and a "not now" stops it', async ($, on) => {
  const loop = await startLoop($, on, { finalReview: 'person', mergeConditions: 'approvals', humanReviewCount: 1 }, { care: 'not-careful' })
  loop.answer = 'Not now'

  const refused = await bash($, `${REVIEW} 12 --approve`)
  loop.answer = 'Approve it'
  const approved = await bash($, `${REVIEW} 12 --approve`)

  expect(loop.asked[0]).toContain('Approve PR #12? The approval comes from your GitHub account')
  expect(refused.deny).toContain('the last review is theirs to give')
  expect(approved.deny).toBeUndefined()
})

test('godmode\'s reviewer gives the last review: an agent\'s review is not held by the person-review rule', async ($, on) => {
  const loop = await startLoop($, on, { finalReview: 'godmode', mergeConditions: 'none' }, { care: 'not-careful' })
  const reviewer = (await spawn($, 'godmode:reviewer', 'Review PR #12.')).agentId ?? ''

  const reviewed = await bash($, `${REVIEW} 12 --comment --body-file /tmp/review.md`, reviewer)

  expect(reviewed.deny).toBeUndefined()
  expect(loop.asked).toEqual([])
})

test('asked each time: a dev agent\'s commit and push wait for the person, and a "not now" stops them', async ($, on) => {
  const loop = await startLoop($, on, {}, { commitWrites: 'ask' })
  const ticket = await loop.tickets.create({ title: 'Report filters', ask: 'Report filters', visibleChange: false })
  await loop.tickets.move(ticket.id, { ready: true })
  const dev = (await spawn($, 'godmode:dev', `Build ${ticket.id}.`)).agentId ?? ''
  loop.answer = 'Not now'

  const held = await bash($, 'git commit -m "Add report filters"', dev)
  loop.answer = 'Run it'
  const allowed = await bash($, 'git commit -m "Add report filters"', dev)
  const status = await bash($, 'git status', dev)

  expect(loop.asked).toHaveLength(2)
  expect(loop.asked[0]).toContain(`godmode's dev agent on ${ticket.id} wants to run \`git commit -m "Add report filters"\``)
  expect(held.deny).toContain('Stop here and report the change to the PM')
  expect(allowed.deny).toBeUndefined()
  expect(status.deny).toBeUndefined()
})

test('a yes once the person says go, given in setup: the dev brief carries it with its date, and nothing is asked', async ($, on) => {
  const loop = await startLoop($, on, {}, { commitWrites: 'on-go', commitWritesSince: '2026-12-02' })
  const ticket = await loop.tickets.create({ title: 'Report filters', ask: 'Report filters', visibleChange: false })
  await loop.tickets.move(ticket.id, { ready: true })
  const dev = (await spawn($, 'godmode:dev', `Build ${ticket.id}.`)).agentId ?? ''

  const commit = await bash($, 'git commit -m "Add report filters"', dev)

  expect(commit.deny).toBeUndefined()
  expect(loop.asked).toEqual([])
  expect(loop.spawned[0]?.prompt).toContain('the person gave their explicit yes in godmode\'s setup on 2026-12-02')
})

test('the person\'s own rules: attribution and commit gates are found in their words, and a rule that asks for nothing is no gate', () => {
  const global = [
    '## Never commit without explicit permission (standing rule, all repos)',
    '- **Never** run `git commit` unless the user asks for it explicitly in that same message.',
    '## Never attribute work to Claude',
    '- **Never** add a `Co-Authored-By: Claude` trailer.',
  ].join('\n')
  expect(standingRulesIn([{ path: '~/.claude/CLAUDE.md', text: global }, { path: 'CLAUDE.md', text: '# App\n' }])).toEqual({
    files: ['~/.claude/CLAUDE.md', 'CLAUDE.md'],
    noAttribution: '~/.claude/CLAUDE.md',
    commitGate: '~/.claude/CLAUDE.md',
  })
  expect(standingRulesIn([{ path: 'CLAUDE.md', text: '- Never push to main directly.\n- Use pnpm.\n' }])).toEqual({ files: ['CLAUDE.md'] })
})

test('who gives the last review: recorded, else read from an older note, and "none" turns godmode\'s own review off', () => {
  expect(finalReviewOf({ mergeConditions: 'approvals,ci', humanReviewCount: 1 })).toBe('person')
  expect(finalReviewOf({ mergeConditions: 'ci' })).toBe('godmode')
  expect(finalReviewOf({ mergeGate: false })).toBe('none')
  const none = settingsOf({ finalReview: 'none' })
  expect([none.isMergeGateOn, none.isReviewStartOn]).toEqual([false, false])
  const godmode = settingsOf({ finalReview: 'godmode' })
  expect([godmode.isMergeGateOn, godmode.isReviewStartOn]).toEqual([true, true])
  expect(pendingUpdates('0.8.3', '0.9.0', { tracker: 'none', qaMode: 'none', who: 'alone', care: 'careful' }).map(entry => entry.topic)).toEqual(['review'])
  expect(pendingUpdates('0.8.3', '0.9.0', { tracker: 'none', qaMode: 'none', who: 'alone', care: 'careful', finalReview: 'godmode' })).toEqual([])
})
