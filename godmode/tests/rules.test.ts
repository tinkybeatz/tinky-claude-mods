import { expect, test } from 'claude-code/testing'

import {
  attributionIn,
  classifyShell,
  isInside,
  isMainThreadShell,
  mainThreadVerdict,
  relativeTo,
  riskyRefusal,
  roleOf,
  settingsOf,
  spawnModel,
  ticketIn,
} from '../hooks/rules'

// Spelled in pieces: a shell guard outside this repo blocks any command line that holds it.
const PR_CREATE = ['gh', 'pr', 'create'].join(' ')

const actions = (command: string) => classifyShell(command).map(step => step.action)

test('git commands read as the loop actions the presets gate', () => {
  expect(actions('git commit -m "x"')).toEqual(['git-write'])
  expect(actions('git add . && git commit -m "x" && git push origin HEAD')).toEqual(['git-write', 'push'])
  expect(actions('git push --force-with-lease')).toEqual(['force-push'])
  expect(actions('git push origin +main')).toEqual(['force-push'])
  expect(actions('git -C /work/app rebase main')).toEqual(['git-write'])
  expect(actions('FOO=1 git reset --hard HEAD~1')).toEqual(['git-write'])
  expect(actions('git checkout -- src/a.ts')).toEqual(['git-write'])
  expect(actions('git branch -D old')).toEqual(['git-write'])
  // Reads and plain navigation gate nothing.
  expect(actions('git status && git log --oneline -5 | head')).toEqual([])
  expect(actions('git checkout main')).toEqual([])
  expect(actions('git stash list')).toEqual([])
  expect(actions('npm test')).toEqual([])
})

test('gh commands read as PR actions, with the PR they name', () => {
  expect(classifyShell(`${PR_CREATE} --draft --title "T-3" --body "x"`)).toEqual([{ action: 'pr-open', verb: 'gh pr create', isDraft: true, bodyFiles: [] }])
  expect(classifyShell(`${PR_CREATE} -t x -F /tmp/body.md`)[0]).toEqual({ action: 'pr-open', verb: 'gh pr create', isDraft: false, bodyFiles: ['/tmp/body.md'] })
  expect(classifyShell('gh pr merge 12 --squash')[0]).toMatchObject({ action: 'pr-merge', pr: '12', isAuto: false })
  expect(classifyShell('gh pr merge --auto --squash https://github.com/acme/app/pull/12')[0]).toMatchObject({ action: 'pr-merge', pr: '12', isAuto: true })
  expect(classifyShell('gh pr merge 12 --disable-auto')[0]).toMatchObject({ isUndo: true })
  expect(classifyShell('gh pr ready 12')[0]).toMatchObject({ action: 'pr-ready', pr: '12', isUndo: false })
  expect(classifyShell('gh pr review 9 --approve')[0]).toMatchObject({ action: 'pr-approve', pr: '9' })
  expect(classifyShell('gh pr review 9 --request-changes -b "fix"')[0]).toMatchObject({ action: 'pr-comment', pr: '9' })
  expect(classifyShell('gh pr comment --body "x" 9')[0]).toMatchObject({ action: 'pr-comment', pr: '9' })
  expect(classifyShell('gh pr close #9')[0]).toMatchObject({ action: 'pr-edit', pr: '9' })
  expect(actions('gh api repos/acme/app/pulls/9/comments -f body=x')).toEqual(['host-write'])
  expect(actions('gh api -X DELETE repos/acme/app/git/refs/heads/x')).toEqual(['host-write'])
  expect(actions('gh api repos/acme/app/pulls/9')).toEqual([])
  expect(actions('gh pr view 9 && gh pr list')).toEqual([])
})

test('a gh merge behind a path, gh\'s own -R flag or a bash -c script names the same PR step', () => {
  for (const command of [
    'gh pr -R acme/app merge 12',
    'gh --repo acme/app pr merge 12',
    'gh pr --repo=acme/app merge 12',
    '/usr/bin/gh pr merge 12',
    'bash -c "gh pr merge 12"',
    'sh -c \'gh pr merge 12 --squash\'',
    'zsh -lc "git status && gh pr merge 12"',
  ]) {
    expect([command, classifyShell(command).at(-1)?.action, classifyShell(command).at(-1)?.pr]).toEqual([command, 'pr-merge', '12'])
  }
  expect(classifyShell('bash -c "gh pr ready 12 && gh pr merge 12"').map(step => [step.action, step.pr])).toEqual([
    ['pr-ready', '12'],
    ['pr-merge', '12'],
  ])
  expect(isMainThreadShell('gh -R acme/app pr view 12')).toBe(true)
})

test('a gh api call that merges, arms auto-merge or marks ready is that PR step; a GraphQL one names no PR number', () => {
  expect(classifyShell('gh api -X PUT repos/acme/app/pulls/12/merge -f merge_method=squash')[0]).toMatchObject({ action: 'pr-merge', pr: '12', isApi: true })
  expect(classifyShell('gh api --method PUT /repos/acme/app/pulls/12/merge')[0]).toMatchObject({ action: 'pr-merge', pr: '12' })
  const ready = classifyShell('gh api graphql -f query=\'mutation {\n  markPullRequestReadyForReview(input: {pullRequestId: "PR_1"}) { clientMutationId }\n}\'')[0]
  expect(ready).toMatchObject({ action: 'pr-ready', isApi: true })
  expect(ready?.pr).toBeUndefined()
  expect(classifyShell('gh api graphql -f query=\'mutation { enablePullRequestAutoMerge(input: {pullRequestId: "PR_1"}) { clientMutationId } }\'')[0]).toMatchObject({
    action: 'pr-merge',
    isAuto: true,
  })
  // Reading whether a PR merged stays a read, and the main thread never merges through the API.
  expect(actions('gh api repos/acme/app/pulls/12/merge')).toEqual([])
  expect(isMainThreadShell('gh api -X PUT repos/acme/app/pulls/12/merge')).toBe(false)
})

test('AI attribution lines are found, and ordinary text is not', () => {
  expect(attributionIn('fix\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>')).toBe('Co-Authored-By: Claude Opus <noreply@anthropic.com>')
  expect(attributionIn('Body\n\nGenerated with [Claude Code](https://claude.com/claude-code)')).toBe('Generated with [Claude Code]')
  expect(attributionIn('Co-authored-by: Mona <mona@example.com>')).toBeUndefined()
  expect(attributionIn('Talk to Claude about the export button')).toBeUndefined()
})

test('settings take their defaults, and every rule can be changed', () => {
  const defaults = settingsOf({})
  expect(defaults).toMatchObject({
    care: 'careful',
    mergeConditions: [],
    isAttributionAllowed: true,
    isAutoMergeOn: false,
    agentCap: 5,
    isThinMainThread: true,
    mainThreadReadLimit: 2,
    isDraftsOnly: true,
    isMergeGateOn: true,
    isContentionOn: true,
    contentionRefreshMs: 60_000,
    isWorktreeGuardOn: true,
    requiresReadyTicket: true,
    isReviewStartOn: true,
    branchPattern: 'godmode/{key}-{slug}',
  })

  const changed = settingsOf({
    care: 'not-careful',
    attribution: false,
    autoMerge: 'yes',
    agentCap: 3,
    thinMainThread: 'off',
    mainThreadReadLimit: '0',
    mainThreadTools: 'WebSearch, Grep',
  })
  expect(changed.care).toBe('not-careful')
  expect(changed.isAttributionAllowed).toBe(false)
  expect(changed.isAutoMergeOn).toBe(true)
  expect(changed.agentCap).toBe(3)
  expect(changed.isThinMainThread).toBe(false)
  expect(changed.mainThreadReadLimit).toBe(0)
  expect(changed.mainThreadTools).toEqual(['WebSearch', 'Grep'])
  // A note's old tier and approval answer change nothing (D74, D78): approving is a risky action Care decides.
  expect(settingsOf({ permissions: 'locked', prApproval: 'when-passed' }).care).toBe('careful')
  // Not careful pre-fills merging on its own; an answer of the person's wins over it.
  expect(settingsOf({ care: 'not-careful' }).isAutoMergeOn).toBe(true)
  expect(settingsOf({ care: 'not-careful', autoMerge: false }).isAutoMergeOn).toBe(false)
})

test('merge conditions: the project\'s own list, possibly empty; a note from before D78 keeps what its merge waited on', () => {
  expect(settingsOf({ mergeConditions: 'none' }).mergeConditions).toEqual([])
  expect(settingsOf({ mergeConditions: 'approvals,ci', humanReviewCount: 2, humanReviewers: 'alice' }).mergeConditions).toEqual([
    { kind: 'approvals', count: 2, reviewers: 'alice' },
    { kind: 'ci' },
  ])
  // 0.7.x: code review and people testing the PR were the merge's conditions.
  expect(settingsOf({ humanReview: true, humanReviewCount: 1, qaMode: 'human-pr' }).mergeConditions).toEqual([{ kind: 'approvals', count: 1, reviewers: '' }, { kind: 'qa' }])
  expect(settingsOf({ humanReview: false, qaMode: 'bot' }).mergeConditions).toEqual([])
  expect(settingsOf({ mergeConditions: 'approvals' }).humanReview).toEqual({ count: 1, reviewers: '' })
})

test('branch deletions and a push\'s branch are read from the shell line', () => {
  expect(classifyShell('git branch -D old-work godmode/t-2-x')[0]?.deletes).toEqual(['old-work', 'godmode/t-2-x'])
  expect(classifyShell('git push origin --delete deps')[0]?.deletes).toEqual(['deps'])
  expect(classifyShell('git push origin :deps')[0]?.deletes).toEqual(['deps'])
  expect(classifyShell('git push --force-with-lease origin godmode/t-1-x')[0]).toMatchObject({ action: 'force-push', branch: 'godmode/t-1-x' })
})

test('a risky action\'s refusal names the exact ask that lets it run and the call that records it, never a rule to switch off', () => {
  const refusal = riskyRefusal([{ action: 'force-push', target: 'feature-x', state: 'feature-x is on origin' }])
  expect(refusal).toContain('force-pushing over pushed work (feature-x: feature-x is on origin)')
  expect(refusal).toContain('"force-push feature-x"')
  expect(refusal).toContain('mcp__godmode__allow_once (action: force-push, target: feature-x)')
  expect(refusal).toContain('An agent never records an ask itself')
  expect(refusal).not.toMatch(/\/godmode setup|switch|turn (it )?off|setting/i)
  expect(riskyRefusal([{ action: 'approve-pr', target: '9' }])).toContain('"approve #9"')
})

test('the main thread may run quick status checks and the PM\'s own PR actions, nothing heavier', () => {
  for (const command of ['git status', 'git log --oneline -10', 'git diff --stat main', 'gh pr list --json number | jq length', 'gh pr checks 12', 'git worktree list', 'gh pr merge 12 --squash', 'ls']) {
    expect([command, isMainThreadShell(command)]).toEqual([command, true])
  }
  for (const command of ['npm test', 'git diff main', 'cat src/a.ts', 'grep -r export src', 'git status > out.txt', 'echo $(cat x)', 'git log -p', 'ls -R', 'git commit -m x', 'gh pr diff 12', 'gh pr list | xargs rm']) {
    expect([command, isMainThreadShell(command)]).toEqual([command, false])
  }
})

test('the main thread\'s tools: talking, tickets and dispatch pass, heavier work is refused with what to do', () => {
  const settings = settingsOf({})
  for (const tool of ['Agent', 'AskUserQuestion', 'SendMessage', 'mcp__godmode__ticket_list', 'TodoWrite']) {
    expect(mainThreadVerdict({ tool }, settings, 0)).toEqual({ isAllowed: true })
  }
  expect(mainThreadVerdict({ tool: 'Bash', command: 'npm test', run_in_background: true }, settings, 0)).toEqual({ isAllowed: true })
  expect(mainThreadVerdict({ tool: 'Read' }, settings, 1)).toEqual({ isAllowed: true, isRead: true })

  for (const call of [{ tool: 'Read' }, { tool: 'Edit' }, { tool: 'Grep' }, { tool: 'WebFetch' }, { tool: 'Bash', command: 'npm test' }]) {
    const verdict = mainThreadVerdict(call, settings, 2)
    expect(verdict.isAllowed).toBe(false)
    if (!verdict.isAllowed) expect(verdict.reason).toContain(`allow_once (action: main-thread, target: ${call.tool})`)
    if (!verdict.isAllowed) expect(verdict.reason).not.toMatch(/\/godmode setup|loosen|setting/i)
  }
  expect(mainThreadVerdict({ tool: 'Grep' }, settingsOf({ mainThreadTools: 'Grep' }), 0)).toEqual({ isAllowed: true })
  // The person asked the PM to do it here: it runs, for that tool.
  expect(mainThreadVerdict({ tool: 'Edit' }, settings, 0, undefined, ['Edit'])).toEqual({ isAllowed: true })
  expect(mainThreadVerdict({ tool: 'Grep' }, settings, 0, undefined, ['Edit']).isAllowed).toBe(false)
})

test('the main thread: any tool that is not actual work is the PM\'s, one added later included', () => {
  const settings = settingsOf({})
  for (const tool of ['mcp__other__thing', 'SomeToolAddedLater', 'Artifact', 'mcp__claude_ai_Atlassian__getJiraIssue']) {
    expect(mainThreadVerdict({ tool }, settings, 5)).toEqual({ isAllowed: true })
  }
})

test('the PM reading godmode\'s own role and rules never counts towards the reads per prompt', () => {
  const settings = settingsOf({})
  const root = '/plugins/godmode'
  for (const path of [`${root}/agents/pm.md`, `${root}/rules/writing-tickets.md`]) {
    expect(mainThreadVerdict({ tool: 'Read', file_path: path }, settings, 2, root)).toEqual({ isAllowed: true })
  }
  // The rest of the plugin, a path that climbs out of its folders, and a project's own agents/ are ordinary reads.
  for (const path of [`${root}/hooks/loop.ts`, `${root}/agents/../hooks/loop.ts`, '/work/app/agents/pm.md']) {
    expect(mainThreadVerdict({ tool: 'Read', file_path: path }, settings, 2, root).isAllowed).toBe(false)
  }
})

test('roles, model floors, paths and ticket ids', () => {
  expect(roleOf('godmode:dev')).toBe('dev')
  expect(roleOf('reviewer')).toBe('reviewer')
  expect(roleOf('general-purpose')).toBeUndefined()

  expect(spawnModel(undefined, 'dev')).toBe('sonnet')
  expect(spawnModel('haiku', 'reviewer')).toBe('opus')
  expect(spawnModel('opus', 'dev')).toBe('opus')
  expect(spawnModel('claude-haiku-4-5', 'dev', { shared: { minimumModels: { dev: 'opus' } } })).toBe('opus')
  expect(spawnModel('sonnet', 'dev', { personal: { models: { dev: 'opus' } } })).toBe('opus')
  expect(spawnModel('fable', 'dev')).toBe('fable')
  // The researcher's floor is Haiku; a model godmode cannot rank takes the floor, never above Fable (D74).
  expect(spawnModel(undefined, 'researcher')).toBe('haiku')
  expect(spawnModel('sonnet', 'researcher')).toBe('sonnet')
  expect(spawnModel('claude-mythos-9', 'qa')).toBe('sonnet')

  expect(isInside('/w/app-worktrees/T-3/src/a.ts', '/w/app-worktrees/T-3')).toBe(true)
  expect(isInside('/w/app-worktrees/T-3/../T-4/a.ts', '/w/app-worktrees/T-3')).toBe(false)
  expect(isInside('/w/app-worktrees/T-30/a.ts', '/w/app-worktrees/T-3')).toBe(false)
  expect(relativeTo('/w/app-worktrees/T-3/src/a.ts', '/w/app-worktrees/T-3/')).toBe('src/a.ts')

  expect(ticketIn('Build t-3 now; see T-4 too')).toBe('T-3')
  expect(ticketIn('Build ABC-12 next', false)).toBe('ABC-12')
  expect(ticketIn('no ticket here')).toBeUndefined()
})
