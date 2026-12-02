import { expect, test } from 'claude-code/testing'

import { checkAnswer } from '../hooks/answers'
import {
  branchNameOf,
  branchPatternFrom,
  branchPatternOfAnswers,
  checkedBranchPattern,
  DEFAULT_BRANCH_PATTERN,
  exampleBranchOf,
  hookBranchRuleIn,
  patternInDoc,
  patternOfBranches,
} from '../hooks/branch-pattern'
import { isMadeBranch } from '../hooks/loop'
import { settingsOf } from '../hooks/rules'

/*
 * Branch names (D80): a pattern of {KEY}, {key} and {slug}, read from what a person types or a
 * project's own hooks, docs and branches, checked so git takes every name, and godmode's own
 * branches known by its record of making them, not by a prefix.
 */

test('a pattern is read from placeholders in any words, or from an example branch name', () => {
  expect(branchPatternFrom('{KEY}-{slug}')).toBe('{KEY}-{slug}')
  expect(branchPatternFrom('<ticketId>-<quick feature description>')).toBe('{KEY}-{slug}')
  expect(branchPatternFrom('`feature/<ticket>_<title>`')).toBe('feature/{KEY}_{slug}')
  expect(branchPatternFrom('PROJ-123-short-title')).toBe('{KEY}-{slug}')
  expect(branchPatternFrom('godmode/proj-12-fix-login')).toBe('godmode/{key}-{slug}')
  expect(branchPatternFrom('PROJ-123')).toBe('{KEY}')
  expect(branchPatternFrom('my feature branch')).toBeUndefined()
  expect(branchPatternFrom('')).toBeUndefined()
})

test('a pattern git cannot use, or that names no ticket, is refused with the reason', () => {
  expect(checkedBranchPattern('<ticketId>-<quick feature description>')).toEqual({ pattern: '{KEY}-{slug}' })
  expect(checkedBranchPattern('{slug}')).toEqual({ problem: expect.stringContaining('it has no ticket key') })
  expect(checkedBranchPattern('{KEY}-{team}')).toEqual({ problem: expect.stringContaining('{team} is not a placeholder') })
  expect(checkedBranchPattern('my work/{KEY}')).toEqual({ problem: expect.stringContaining('git refuses the names it would make') })
  expect(checkedBranchPattern('just a name')).toEqual({ problem: expect.stringContaining('is not a branch pattern') })
})

test('an empty pattern is refused, never kept as the default; a typed one is saved as its pattern', () => {
  expect(checkAnswer('branchPattern', '')).toEqual({ problem: expect.stringContaining('branchPattern cannot be empty') })
  expect(checkAnswer('branchPattern', '  ')).toEqual({ problem: expect.stringContaining('branchPattern cannot be empty') })
  expect(checkAnswer('branchPattern', '<ticketId>-<description>')).toEqual({ value: '{KEY}-{slug}' })
  expect(checkAnswer('branchPattern', 'PROJ-1')).toEqual({ value: '{KEY}' })
})

test('a branch name keeps the key as filed or lowercases it, and a few words of the title', () => {
  const ticket = { id: 'PROJ-123', title: 'Navigation wrapper shows a white bar on mobile' }
  expect(branchNameOf('{KEY}-{slug}', ticket)).toBe('PROJ-123-navigation-wrapper-shows-a-white')
  expect(branchNameOf('godmode/{key}-{slug}', ticket)).toBe('godmode/proj-123-navigation-wrapper-shows-a-white')
  expect(branchNameOf('{KEY}', ticket)).toBe('PROJ-123')
  expect(branchNameOf('{KEY}-{slug}', { id: 'T-4', title: '***' })).toBe('T-4-ticket')
  expect(exampleBranchOf('{KEY}-{slug}')).toBe('PROJ-123-short-description')
  expect(exampleBranchOf('{KEY}-{slug}', 'APP')).toBe('APP-123-short-description')
})

test('a note from before the pattern keeps its prefix as <prefix>{key}-{slug}; a pattern wins; nothing set is the default', () => {
  expect(branchPatternOfAnswers({ branchPrefix: 'team/' })).toBe('team/{key}-{slug}')
  expect(branchPatternOfAnswers({ branchPrefix: '' })).toBe(DEFAULT_BRANCH_PATTERN)
  expect(branchPatternOfAnswers({ branchPrefix: 'team/', branchPattern: '{KEY}-{slug}' })).toBe('{KEY}-{slug}')
  expect(branchPatternOfAnswers({ branchPattern: 'not a pattern' })).toBe(DEFAULT_BRANCH_PATTERN)
  expect(branchPatternOfAnswers({})).toBe('godmode/{key}-{slug}')
  expect(settingsOf({ branchPrefix: 'team/' }).branchPattern).toBe('team/{key}-{slug}')
  expect(settingsOf({ branchPattern: '<ticket>-<title>' }).branchPattern).toBe('{KEY}-{slug}')
})

test('the team\'s recent branches give a pattern only when one shape leads; bots and long-lived branches are left out', () => {
  const team = ['origin/main', 'origin/develop', 'origin/PROJ-12-login', 'origin/PROJ-15-export-csv', 'origin/PROJ-20-totals', 'origin/spike', 'origin/dependabot/npm_and_yarn/vite-5.1.0']
  expect(patternOfBranches(team)).toBe('{KEY}-{slug}')
  expect(patternOfBranches(['feature/proj-1-a', 'feature/proj-2-b', 'feature/proj-3-c', 'PROJ-4-d'])).toBe('feature/{key}-{slug}')
  // Two branches are too few to be the team's habit, and no shape leads a split team.
  expect(patternOfBranches(['PROJ-1-a', 'PROJ-2-b', 'main'])).toBeUndefined()
  expect(patternOfBranches(['PROJ-1-a', 'PROJ-2-b', 'PROJ-3-c', 'x/proj-4-d', 'y/proj-5-e', 'z/proj-6-f', 'w/proj-7-g'])).toBeUndefined()
  expect(patternOfBranches(['renovate/react-18', 'dependabot/npm/vite-5', 'renovate/node-20', 'dependabot/npm/x-1'])).toBeUndefined()
})

test('a commit hook that reads a ticket key out of the branch is found, and whether the key must come first', () => {
  expect(hookBranchRuleIn('BRANCH=$(git rev-parse --abbrev-ref HEAD)\nKEY=$(echo "$BRANCH" | grep -oE \'^[A-Z]+-[0-9]+\')\n')).toEqual({ readsKey: true, isKeyFirst: true })
  expect(hookBranchRuleIn('const branch = execSync("git branch --show-current")\nconst key = /[A-Z][A-Z0-9]+-\\d+/.exec(branch)\n')).toEqual({ readsKey: true, isKeyFirst: false })
  // A hook that never reads the branch, or reads no key from it, says nothing about branch names.
  expect(hookBranchRuleIn('npx lint-staged\n')).toBeUndefined()
  expect(hookBranchRuleIn('BRANCH=$(git branch --show-current)\necho "$BRANCH"\n')).toBeUndefined()
})

test('a doc states a pattern on a line about branches, in backquotes; other backquoted text is not one', () => {
  expect(patternInDoc('## Git\n\nName each branch `<ticket-id>-<short-description>`.\n')).toBe('{KEY}-{slug}')
  expect(patternInDoc('Branches look like `fix/PROJ-12_login-error`.\n')).toBe('fix/{KEY}_{slug}')
  expect(patternInDoc('Run `npm test` before you push. Branches start from `main`.\n')).toBeUndefined()
  expect(patternInDoc('Tickets are named `PROJ-12`.\n')).toBeUndefined()
})

test('godmode\'s own branch is one it recorded making; a pattern that starts with the key claims no other branch by its shape', () => {
  expect(isMadeBranch(['PROJ-1-export'], '{KEY}-{slug}', 'PROJ-1-export')).toBe(true)
  expect(isMadeBranch(['PROJ-1-export'], '{KEY}-{slug}', 'origin/proj-1-export')).toBe(true)
  expect(isMadeBranch(['PROJ-1-export'], '{KEY}-{slug}', 'PROJ-2-teammate-work')).toBe(false)
  // A branch from before the record, under a pattern with a fixed folder, is still godmode's.
  expect(isMadeBranch([], 'godmode/{key}-{slug}', 'godmode/t-3-scratch')).toBe(true)
  expect(isMadeBranch([], 'godmode/{key}-{slug}', 'deps')).toBe(false)
})
