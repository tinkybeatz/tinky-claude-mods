import type { EngineInterface } from 'claude-code'

import type { ScanFacts } from '../types'
import { hookBranchRuleIn, KEY, patternInDoc, patternOfBranches, SLUG } from './branch-pattern'
import type { HookBranchRule } from './branch-pattern'
import { docsFactsOf } from './docs'
import { NO_LIVE_FACTS } from './project-rules'
import type { LiveFacts, Protection } from './project-rules'
import { attributionIn } from './rules'
import { standingRulesOf } from './standing-rules'

/*
 * What setup reads live besides the file scan (D78): the base branch's protection on GitHub
 * (its rules, else its classic protection), the CI files the repo holds, how PRs land,
 * whether the history's commits name the AI, and how the project names branches (D80). Read only, and silent: a read that fails leaves
 * its item open for a question. Every helper that takes `$` is a function declaration: the
 * engine follows `$` past an import only into those.
 */

const GH_TIMEOUT_MS = 5_000

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The CI files godmode recognises, besides `.github/workflows/*.yml`. */
const CI_FILES: readonly string[] = ['.gitlab-ci.yml', '.circleci/config.yml', 'azure-pipelines.yml', 'bitbucket-pipelines.yml', 'Jenkinsfile', '.travis.yml', '.buildkite/pipeline.yml']

const parsed = (stdout: string): unknown => {
  try {
    return JSON.parse(stdout)
  } catch {
    return undefined
  }
}

/** Branch rules (`repos/o/r/rules/branches/<base>`) as protection: the approvals, the required checks, strictness. */
export const protectionFromRules = (value: unknown): Protection | undefined => {
  if (!Array.isArray(value)) return undefined
  const rules: Protection = { approvals: 0, checks: [], isStrict: false }
  for (const rule of value) {
    if (!isRecord(rule) || !isRecord(rule.parameters)) continue
    const parameters = rule.parameters
    if (rule.type === 'pull_request' && typeof parameters.required_approving_review_count === 'number') rules.approvals = Math.max(rules.approvals, parameters.required_approving_review_count)
    if (rule.type === 'required_status_checks') {
      const checks = Array.isArray(parameters.required_status_checks) ? parameters.required_status_checks : []
      rules.checks.push(...checks.flatMap(check => (isRecord(check) && typeof check.context === 'string' ? [check.context] : [])))
      if (parameters.strict_required_status_checks_policy === true) rules.isStrict = true
    }
  }
  return rules
}

/** Classic protection (`repos/o/r/branches/<base>/protection`) as protection. */
export const protectionFromClassic = (value: unknown): Protection | undefined => {
  if (!isRecord(value)) return undefined
  const reviews = isRecord(value.required_pull_request_reviews) ? value.required_pull_request_reviews : {}
  const status = isRecord(value.required_status_checks) ? value.required_status_checks : {}
  const contexts = Array.isArray(status.contexts) ? status.contexts.filter((context): context is string => typeof context === 'string') : []
  return {
    approvals: typeof reviews.required_approving_review_count === 'number' ? reviews.required_approving_review_count : 0,
    checks: contexts,
    isStrict: status.strict === true,
  }
}

/** One `gh` read: its parsed answer, `missing` for a 404, or why it failed. */
async function ghRead($: EngineInterface, root: string, args: string[]): Promise<{ value: unknown } | { missing: true } | { error: string }> {
  const result = await $.process.run(['gh', ...args], { cwd: root, timeoutMs: GH_TIMEOUT_MS }).catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
  if (typeof result === 'string') return { error: result }
  if (result.exitCode === 0) return { value: parsed(result.stdout) }
  const said = (result.stderr.trim() || result.stdout.trim()).slice(0, 150)
  return /\b404\b|not found|not protected/i.test(said) ? { missing: true } : { error: said || `exit ${result.exitCode}` }
}

/** The base branch's protection, from its rules and its classic protection together. */
async function protectionOf($: EngineInterface, facts: ScanFacts): Promise<LiveFacts['protection']> {
  const base = facts.git.baseBranch
  if (facts.git.host !== 'github' || base === undefined) return { status: 'no-host' }
  const repo = await $.process.run(['gh', 'repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { cwd: facts.root, timeoutMs: GH_TIMEOUT_MS }).catch(() => undefined)
  const name = repo?.exitCode === 0 ? repo.stdout.trim() : ''
  if (!/^[^/\s]+\/[^/\s]+$/.test(name)) return { status: 'unreadable', reason: 'gh could not name the repository' }
  const branchRules = await ghRead($, facts.root, ['api', `repos/${name}/rules/branches/${base}`])
  const classic = await ghRead($, facts.root, ['api', `repos/${name}/branches/${base}/protection`])
  const reads = [branchRules, classic]
  const found = [
    'value' in branchRules ? protectionFromRules(branchRules.value) : undefined,
    'value' in classic ? protectionFromClassic(classic.value) : undefined,
  ].filter((rules): rules is Protection => rules !== undefined)
  if (found.length === 0) {
    const error = reads.find((read): read is { error: string } => 'error' in read)
    return error === undefined ? { status: 'none' } : { status: 'unreadable', reason: error.error }
  }
  const rules: Protection = {
    approvals: Math.max(...found.map(entry => entry.approvals)),
    checks: [...new Set(found.flatMap(entry => entry.checks))],
    isStrict: found.some(entry => entry.isStrict),
  }
  return rules.approvals === 0 && rules.checks.length === 0 && !rules.isStrict ? { status: 'none' } : { status: 'read', rules }
}

/** The CI files the repo holds. */
async function ciFilesOf($: EngineInterface, root: string) {
  const workflows = await $.fs.list(`${root}/.github/workflows`).catch(() => [])
  const found = workflows.filter(entry => entry.kind === 'file' && /\.ya?ml$/i.test(entry.name)).map(entry => `.github/workflows/${entry.name}`)
  for (const file of CI_FILES) if (await $.fs.exists(`${root}/${file}`).catch(() => false)) found.push(file)
  return found
}

/** How PRs land: the one way the repo allows, when it allows one only. */
async function mergeMethodOf($: EngineInterface, facts: ScanFacts) {
  if (facts.git.host !== 'github') return undefined
  const read = await ghRead($, facts.root, ['repo', 'view', '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed'])
  if (!('value' in read) || !isRecord(read.value)) return undefined
  const allowed = [
    ...(read.value.mergeCommitAllowed === true ? ['merge commit'] : []),
    ...(read.value.squashMergeAllowed === true ? ['squash'] : []),
    ...(read.value.rebaseMergeAllowed === true ? ['rebase'] : []),
  ]
  return allowed.length === 1 ? allowed[0] : undefined
}

/** Whether the history's recent commits name the AI: true, false, or undefined with no history to read. */
async function attributionOf($: EngineInterface, root: string) {
  const log = await $.process.run(['git', 'log', '-n', '100', '--format=%B%x00'], { cwd: root }).catch(() => undefined)
  if (log?.exitCode !== 0) return undefined
  const messages = log.stdout.split('\u0000').map(message => message.trim()).filter(message => message !== '')
  if (messages.length === 0) return undefined
  return messages.some(message => attributionIn(message) !== undefined)
}

// ---------------------------------------------------------------------------
// The project's branch names (D80)

/** Hook configs at the root: lefthook, commitlint, and package.json's husky or simple-git-hooks. */
const HOOK_CONFIGS: readonly string[] = [
  'lefthook.yml',
  'lefthook.yaml',
  '.lefthook.yml',
  'commitlint.config.js',
  'commitlint.config.cjs',
  'commitlint.config.mjs',
  'commitlint.config.ts',
  '.commitlintrc',
  '.commitlintrc.json',
  '.commitlintrc.yml',
  '.commitlintrc.js',
  'package.json',
]

/** The git hooks that see a commit or a push. */
const GIT_HOOKS: readonly string[] = ['commit-msg', 'prepare-commit-msg', 'pre-commit', 'pre-push']

/** A script a hook runs, by its path in the repo: `./scripts/check-branch.sh`, `tools/hooks/branch.js`. */
const SCRIPT_PATH = /(?:^|[\s"'=(])((?:\.\/)?[\w.-]+(?:\/[\w.-]+)*\.(?:sh|js|cjs|mjs|ts|py))\b/g

/** How many hook files and the scripts they run are read, at most. */
const HOOK_FILES_LIMIT = 30

/** A text that cannot be read is no text: a missing file is the common case. */
async function textAt($: EngineInterface, path: string) {
  return $.fs.read(path).catch(() => undefined)
}

/** The folder git runs hooks from: `core.hooksPath`, else the repo's own hooks folder. */
async function gitHooksFolderOf($: EngineInterface, root: string) {
  const configured = await $.process.run(['git', 'config', 'core.hooksPath'], { cwd: root }).catch(() => undefined)
  const path = configured?.exitCode === 0 ? configured.stdout.trim() : ''
  if (path !== '') return path.startsWith('/') ? path : `${root}/${path}`
  const own = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--git-path', 'hooks'], { cwd: root }).catch(() => undefined)
  return own?.exitCode === 0 && own.stdout.trim() !== '' ? own.stdout.trim() : undefined
}

/** The texts of the project's commit hooks and the scripts they run, one level deep. */
async function hookTextsOf($: EngineInterface, root: string): Promise<string[]> {
  const paths = HOOK_CONFIGS.map(name => `${root}/${name}`)
  const husky = await $.fs.list(`${root}/.husky`).catch(() => [])
  paths.push(...husky.filter(entry => entry.kind === 'file').map(entry => `${root}/.husky/${entry.name}`))
  const folder = await gitHooksFolderOf($, root)
  if (folder !== undefined) paths.push(...GIT_HOOKS.map(name => `${folder}/${name}`))
  const texts: string[] = []
  const seen = new Set<string>()
  const queue = [...paths]
  while (queue.length > 0 && seen.size < HOOK_FILES_LIMIT) {
    const path = queue.shift() ?? ''
    if (seen.has(path)) continue
    seen.add(path)
    const text = await textAt($, path)
    if (text === undefined) continue
    texts.push(text)
    // A hook that runs a script of the repo's: that script is read too, but not what it runs, and nothing outside the repo.
    if (!paths.includes(path) || path.endsWith('/package.json')) continue
    for (const match of text.matchAll(SCRIPT_PATH)) {
      const script = (match[1] ?? '').replace(/^\.\//, '')
      if (!script.split('/').includes('..')) queue.push(`${root}/${script}`)
    }
  }
  return texts
}

/** What the project's commit hooks say about branch names, from the first one that reads a ticket key out of the branch. */
async function hookBranchRuleOf($: EngineInterface, root: string): Promise<HookBranchRule | undefined> {
  const rules = (await hookTextsOf($, root)).flatMap(text => hookBranchRuleIn(text) ?? [])
  if (rules.length === 0) return undefined
  return { readsKey: true, isKeyFirst: rules.some(rule => rule.isKeyFirst) }
}

/** The branch pattern the project's own docs state; godmode's own conventions are left out, as they hold only its default. */
async function docPatternOf($: EngineInterface, facts: ScanFacts) {
  for (const path of facts.conventions.filter(file => !file.startsWith('.godmode/'))) {
    const found = patternInDoc((await textAt($, `${facts.root}/${path}`)) ?? '')
    if (found !== undefined) return found
  }
  return undefined
}

/** How many of the team's most recent branches on `origin` are read for their shape. */
const BRANCHES_READ = 200

/** The shape the team's recent branches on `origin` share. */
async function branchesPatternOf($: EngineInterface, root: string) {
  const listed = await $.process
    .run(['git', 'for-each-ref', '--sort=-committerdate', `--count=${BRANCHES_READ}`, '--format=%(refname:short)', 'refs/remotes/origin'], { cwd: root })
    .catch(() => undefined)
  return listed?.exitCode === 0 ? patternOfBranches(listed.stdout.split('\n')) : undefined
}

/**
 * The branch pattern the project already uses (D80), with where it came from: a commit hook
 * that wants the ticket key first, then a doc that states one, then the team's recent
 * branches, then a hook that only wants the key somewhere. Undefined when none shows one.
 */
export async function branchPatternFoundOf($: EngineInterface, facts: ScanFacts): Promise<LiveFacts['branchPattern']> {
  if (!facts.git.hasGit) return undefined
  const hook = await hookBranchRuleOf($, facts.root).catch(() => undefined)
  if (hook?.isKeyFirst === true) return { pattern: `${KEY}-${SLUG}`, source: 'scan: commit hook' }
  const doc = await docPatternOf($, facts).catch(() => undefined)
  if (doc !== undefined) return { pattern: doc, source: 'scan: docs' }
  const branches = await branchesPatternOf($, facts.root)
  if (branches !== undefined) return { pattern: branches, source: 'scan: branches' }
  return hook === undefined ? undefined : { pattern: `${KEY}-${SLUG}`, source: 'scan: commit hook' }
}

/** Every live fact setup reads, silently; a read that fails is an item left open. The person's own rules are read with or without git (D79). */
export async function liveFactsOf($: EngineInterface, facts: ScanFacts): Promise<LiveFacts> {
  const standing = await standingRulesOf($, facts.root).catch(() => undefined)
  const docs = await docsFactsOf($, facts).catch(() => undefined)
  const withRules = (live: LiveFacts): LiveFacts => ({ ...live, ...(standing === undefined ? {} : { standing }), ...(docs === undefined ? {} : { docs }) })
  if (!facts.git.hasGit) return withRules(NO_LIVE_FACTS)
  const [protection, ci, mergeMethod, attribution, branchPattern] = await Promise.all([
    protectionOf($, facts).catch((error: unknown): LiveFacts['protection'] => ({ status: 'unreadable', reason: error instanceof Error ? error.message : String(error) })),
    ciFilesOf($, facts.root),
    mergeMethodOf($, facts).catch(() => undefined),
    attributionOf($, facts.root),
    branchPatternFoundOf($, facts).catch(() => undefined),
  ])
  return withRules({
    protection,
    ci,
    ...(mergeMethod === undefined ? {} : { mergeMethod }),
    ...(attribution === undefined ? {} : { attribution }),
    ...(branchPattern === undefined ? {} : { branchPattern }),
  })
}
