/*
 * How godmode names a ticket's branch (D80), as plain data and pure helpers: a pattern with
 * placeholders, read from what a person types (a pattern, `<ticket>-<description>`, or an
 * example branch name), checked so git takes every name it makes, and read from a project's
 * own commit hooks, docs and recent branches. `answers.ts` checks answers through it, so it
 * imports nothing.
 */

/** The ticket key as filed (`PROJ-123`). */
export const KEY = '{KEY}'

/** The ticket key in lowercase (`proj-123`). */
export const LOWER_KEY = '{key}'

/** A few words of the ticket's title, in lowercase with dashes. */
export const SLUG = '{slug}'

const PLACEHOLDERS: readonly string[] = [KEY, LOWER_KEY, SLUG]

/** The pattern used only when nothing in the project or the setup names one. */
export const DEFAULT_BRANCH_PATTERN = `godmode/${LOWER_KEY}-${SLUG}`

/** How many title words a branch's slug keeps. */
const SLUG_WORDS = 5

/** The title in lowercase ASCII words joined by dashes, at most 40 characters: a ticket file's middle part. */
export const slugOf = (title: string) =>
  title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '') || 'ticket'

/** A branch's slug: the title's first few words. */
export const shortSlugOf = (title: string) => slugOf(title).split('-').filter(word => word !== '').slice(0, SLUG_WORDS).join('-') || 'ticket'

/** A ticket's branch name from the pattern. */
export const branchNameOf = (pattern: string, ticket: { id: string; title: string }) =>
  pattern.replaceAll(KEY, ticket.id).replaceAll(LOWER_KEY, ticket.id.toLowerCase()).replaceAll(SLUG, shortSlugOf(ticket.title))

/** The branch the pattern gives an example ticket, for the summary and the rules: `PROJ-123-short-description`. */
export const exampleBranchOf = (pattern: string, projectKey?: string) => branchNameOf(pattern, { id: `${projectKey ?? 'PROJ'}-123`, title: 'Short description' })

const REF_BAD = /\s|\.\.|[~^:?*[\\]|@\{|^[-/.]|\/\/|\.lock$|\.$|\/$/

/** A ticket key written out: `PROJ-123`, `proj-123`. */
const KEY_EXAMPLE = /([A-Za-z][A-Za-z0-9_]*)-(\d+)/

const isUpperKey = (letters: string) => letters === letters.toUpperCase()

/** What a word inside `<...>` or `{...}` stands for, by its meaning. */
const placeholderFor = (inner: string): string | undefined => {
  const word = inner.trim()
  if (word === 'KEY') return KEY
  if (word === 'key') return LOWER_KEY
  const folded = word.toLowerCase().replace(/[^a-z]/g, '')
  if (folded === 'slug') return SLUG
  if (/^(ticket|issue|jira|key|id|number)/.test(folded) || /(id|key|number)$/.test(folded)) return KEY
  if (/(slug|desc|title|summary|name|feature|words|short|topic|subject)/.test(folded)) return SLUG
  return undefined
}

/** An example branch name as a pattern: `PROJ-123-fix-login` is `{KEY}-{slug}`, `feature/proj-7_x` is `feature/{key}_{slug}`. */
const patternOfExample = (example: string): string | undefined => {
  const found = KEY_EXAMPLE.exec(example)
  if (found === null) return undefined
  const [whole, letters = ''] = found
  const before = example.slice(0, found.index)
  const after = example.slice(found.index + whole.length)
  const rest = /^([-_/])[A-Za-z0-9]/.exec(after)
  return `${before}${isUpperKey(letters) ? KEY : LOWER_KEY}${rest === null ? '' : `${rest[1]}${SLUG}`}`
}

/**
 * A branch pattern from what a person types or a doc says: placeholders in any words
 * (`{KEY}-{slug}`, `<ticketId>-<quick feature description>`), else an example branch name
 * read as one (`PROJ-123-short-title`). Undefined when it holds neither.
 */
export const branchPatternFrom = (typed: string): string | undefined => {
  const text = typed.trim().replace(/^([`"'])(.*)\1$/, '$2').trim()
  if (text === '') return undefined
  let hasPlaceholder = false
  const replaced = text.replace(/<([^<>]+)>|\{([^{}]+)\}/g, (whole, angled: string | undefined, braced: string | undefined) => {
    hasPlaceholder = true
    return placeholderFor(angled ?? braced ?? '') ?? whole
  })
  return hasPlaceholder ? replaced : patternOfExample(text)
}

/** Why a pattern cannot name branches, or undefined when it can. */
export const branchPatternProblem = (pattern: string): string | undefined => {
  if (!pattern.includes(KEY) && !pattern.includes(LOWER_KEY)) return 'it has no ticket key, so two tickets would share a branch: put {KEY} (the key as filed) or {key} (in lowercase) in it'
  const unknown = [...pattern.matchAll(/\{[^{}]*\}/g)].map(match => match[0]).filter(part => !PLACEHOLDERS.includes(part))
  if (unknown.length > 0) return `${unknown.join(', ')} ${unknown.length === 1 ? 'is not a placeholder' : 'are not placeholders'} godmode fills: use {KEY}, {key} and {slug}`
  if (REF_BAD.test(exampleBranchOf(pattern))) return 'git refuses the names it would make: no spaces, "..", //, a leading or trailing / or ., and none of ~ ^ : ? * [ \\'
  return undefined
}

/** A usable pattern from typed text, or why there is none. */
export const checkedBranchPattern = (typed: string): { pattern: string } | { problem: string } => {
  const pattern = branchPatternFrom(typed)
  const shown = JSON.stringify(typed.trim())
  if (pattern === undefined) return { problem: `${shown} is not a branch pattern: type one such as {KEY}-{slug} ({KEY} the ticket key as filed, {key} in lowercase, {slug} a few words of the title), or an example such as PROJ-123-short-description` }
  const problem = branchPatternProblem(pattern)
  return problem === undefined ? { pattern } : { problem: `${shown} is not a usable branch pattern: ${problem}` }
}

/**
 * The branch pattern a note's answers set: `branchPattern`, else a note from before it (D80)
 * read as its `branchPrefix` before `{key}-{slug}`, else the default.
 */
export const branchPatternOfAnswers = (answers: Readonly<Record<string, unknown>>) => {
  const given = answers.branchPattern
  if (typeof given === 'string') {
    const checked = checkedBranchPattern(given)
    if ('pattern' in checked) return checked.pattern
  }
  const prefix = answers.branchPrefix
  if (typeof prefix === 'string' && prefix.trim() !== '') {
    const legacy = `${prefix.trim()}${LOWER_KEY}-${SLUG}`
    if (branchPatternProblem(legacy) === undefined) return legacy
  }
  return DEFAULT_BRANCH_PATTERN
}

/**
 * The fixed start of a pattern, before its first placeholder (`godmode/`), when it holds a `/`:
 * a branch with that start is godmode's even with no record of making it, as before D80.
 * Empty for a pattern that starts with the key, which names no branch by its shape alone.
 */
export const legacyPrefixOf = (pattern: string) => {
  const start = pattern.slice(0, pattern.indexOf('{') === -1 ? pattern.length : pattern.indexOf('{'))
  return start.includes('/') ? start : ''
}

// ---------------------------------------------------------------------------
// Reading the project's own pattern

/** What a commit hook says about branch names: whether it reads a ticket key from the branch, and whether the key starts it. */
export type HookBranchRule = { readsKey: boolean; isKeyFirst: boolean }

/** Words a hook uses to read the current branch. */
const READS_BRANCH = /rev-parse\s+--abbrev-ref\s+HEAD|branch\s+--show-current|symbolic-ref|branch[_-]?name|current[_-]?branch|\bBRANCH\b|getBranch|git\.branch/i

/** A ticket-key regex in a hook: `[A-Z]+-[0-9]+`, `[A-Z]{2,}-\d+`, `[A-Z][A-Z0-9]+-\d+`. */
const KEY_REGEX = /\[A-Z[^\]]*\](?:[+*]|\{\d*,?\d*\})?(?:\[[^\]]*\](?:[+*]|\{\d*,?\d*\})?)?\\?-(?:\[0-9\]|\\d)/

/** A key regex anchored at the start of the branch: `^[A-Z]`, `^([A-Z]`. */
const KEY_FIRST = /\^\(?\??(?::)?\[A-Z/

/** What one hook file's text says about the branch name; undefined when it does not read one. */
export const hookBranchRuleIn = (text: string): HookBranchRule | undefined => {
  if (!READS_BRANCH.test(text) || !KEY_REGEX.test(text)) return undefined
  return { readsKey: true, isKeyFirst: KEY_FIRST.test(text) }
}

/** Branch names the base branches and long-lived lines take, never a ticket's. */
const LONG_LIVED = /^(main|master|develop|development|dev|trunk|staging|production|prod|release|HEAD)$/i

/** Branches bots open for dependency updates, whose version numbers read like ticket keys. */
const BOT_BRANCH = /^(dependabot|renovate|snyk|greenkeeper|pre-commit-ci)[/-]/i

/** A team branch read as a ticket branch: folders, then the key, then nothing or a separator. */
const TICKET_BRANCH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z][A-Za-z0-9_]*-\d+(?:[-_/].*)?$/

/** The fewest ticket branches a shape needs before it counts as the team's. */
const MIN_BRANCHES = 3

/**
 * The shape most of the team's recent ticket branches share, as a pattern: at least three
 * branches, and at least half of those with a ticket key. Undefined when no shape leads.
 */
export const patternOfBranches = (names: readonly string[]): string | undefined => {
  const shapes = new Map<string, number>()
  let withKey = 0
  for (const raw of names) {
    const name = raw.trim().replace(/^origin\//, '')
    if (LONG_LIVED.test(name) || BOT_BRANCH.test(name) || !TICKET_BRANCH.test(name)) continue
    const shape = patternOfExample(name)
    if (shape === undefined || branchPatternProblem(shape) !== undefined) continue
    withKey += 1
    shapes.set(shape, (shapes.get(shape) ?? 0) + 1)
  }
  const [best, count] = [...shapes.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  return count >= MIN_BRANCHES && count * 2 >= withKey ? best : undefined
}

/**
 * The branch pattern a doc states, from a line that speaks of branches: a backquoted pattern or
 * example (`` `<ticket>-<description>` ``, `` `PROJ-123-short-title` ``). Undefined when none does.
 */
export const patternInDoc = (text: string): string | undefined => {
  for (const line of text.split('\n')) {
    if (!/branch/i.test(line)) continue
    const quoted = [...line.matchAll(/`([^`\n]+)`/g)].map(match => match[1] ?? '')
    for (const candidate of quoted) {
      const pattern = branchPatternFrom(candidate)
      if (pattern !== undefined && branchPatternProblem(pattern) === undefined) return pattern
    }
  }
  return undefined
}
