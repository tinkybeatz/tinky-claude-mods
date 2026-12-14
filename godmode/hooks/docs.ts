import type { EngineInterface } from 'claude-code'

import type { ScanFacts } from '../types'
import type { Answer, Project } from './storage'

/*
 * The documentation step (D84): where a project's documentation lives, the rules it is
 * written by, and what godmode's own review found of it on each PR. godmode finds the places
 * and the rules by itself at setup; where a project states no documenting rules, godmode
 * writes its own into the conventions and follows those. After a clean review and before the
 * merge, the reviewer says which documentation the change made out of date, a dev agent
 * updates it in the same PR, and documentation kept outside the code is written after the
 * merge. Plain data, pure helpers and the records; the tools are in `docs-step.ts`. Every
 * helper that takes `$` is a function declaration.
 */

// ---------------------------------------------------------------------------
// Finding the documentation and its rules

/** Folders that hold documentation, by path from the root. */
export const DOC_FOLDERS: readonly string[] = ['docs', 'doc', 'documentation', 'website/docs', 'site/docs', 'wiki', 'guides', 'handbook']

/** Single documentation files, by path from the root: READMEs, change logs, API descriptions. */
export const DOC_FILES: readonly string[] = [
  'README.md',
  'README.rst',
  'README.txt',
  'CHANGELOG.md',
  'ARCHITECTURE.md',
  'openapi.yaml',
  'openapi.yml',
  'openapi.json',
  'swagger.yaml',
  'swagger.json',
  'api/openapi.yaml',
  'api/openapi.json',
]

/** The configuration of a documentation site: where it is, the docs are built from the repo. */
export const DOC_SITE_CONFIGS: readonly string[] = [
  'mkdocs.yml',
  'mkdocs.yaml',
  'docusaurus.config.js',
  'docusaurus.config.ts',
  'website/docusaurus.config.js',
  'website/docusaurus.config.ts',
  'docs/conf.py',
  'docs/source/conf.py',
  '.vitepress/config.ts',
  '.vitepress/config.js',
  'docs/.vitepress/config.ts',
  'docs/.vitepress/config.js',
  'docs/.vitepress/config.mts',
  'book.toml',
  'typedoc.json',
  'antora.yml',
  '.readthedocs.yaml',
  '.readthedocs.yml',
]

/** Folders whose children each carry their own README: one place, written with a `*`. */
export const PACKAGE_FOLDERS: readonly string[] = ['packages', 'apps', 'libs', 'services', 'modules']

/** Files that state how documentation is written, by path from the root. */
export const DOC_RULE_FILES: readonly string[] = [
  'docs/STYLE.md',
  'docs/STYLEGUIDE.md',
  'docs/style-guide.md',
  'docs/styleguide.md',
  'docs/docs-style.md',
  'docs/writing-guide.md',
  'docs/DOCUMENTATION.md',
  'docs/documentation.md',
  'docs/contributing/documentation.md',
  'docs/CONTRIBUTING.md',
  'DOCUMENTATION.md',
  'docs/conventions/docs-style.md',
  '.godmode/conventions/docs-style.md',
]

/** Files whose section on documentation counts as the project's documenting rules. */
export const DOC_RULE_HOSTS: readonly string[] = ['CONTRIBUTING.md', '.github/CONTRIBUTING.md', 'AGENTS.md', 'CLAUDE.md']

/** The rules file godmode writes into the conventions when the project states none. */
export const OWN_DOC_RULES_FILE = 'docs-style.md'

/** A heading that opens a section on writing documentation. */
const DOC_HEADING = /^#{1,4}\s+.*\b(documentation|documenting|docs|writing guide)\b/im

/** Whether a conventions file has a section on how documentation is written. */
export const hasDocSection = (text: string) => DOC_HEADING.test(text)

/** Where the documentation lives and which rules it is written by, as setup found them. */
export type DocsFacts = {
  /** The places, by path from the root: `docs/`, `README.md`, or one README per package. */
  places: string[]
  /** The project's own documenting rules: a file of them, or the file holding a section of them. */
  rules?: string
}

const ADR_FOLDER = /^(.*\/)?(adrs?|decisions)$/i

/** The folder of each decision record the scan listed among the conventions. */
const adrFoldersIn = (conventions: readonly string[]) => [
  ...new Set(conventions.map(path => path.replace(/\/[^/]*$/, '')).filter(folder => ADR_FOLDER.test(folder))),
]

async function hasMarkdown($: EngineInterface, folder: string) {
  const entries = await $.fs.list(folder).catch(() => [])
  return entries.some(entry => entry.kind === 'dir' || /\.(md|mdx|rst|adoc|txt)$/i.test(entry.name))
}

async function hasPackageReadme($: EngineInterface, folder: string) {
  const entries = await $.fs.list(folder).catch(() => [])
  for (const entry of entries.filter(child => child.kind === 'dir').slice(0, 40)) {
    if (await $.fs.exists(`${folder}/${entry.name}/README.md`).catch(() => false)) return true
  }
  return false
}

/**
 * Where the project keeps its documentation in the repo, and the documenting rules it
 * states (D84): read from the files, never asked. No rules found leaves `rules` unset, and
 * setup then writes godmode's own.
 */
export async function docsFactsOf($: EngineInterface, facts: Pick<ScanFacts, 'root' | 'conventions'>): Promise<DocsFacts> {
  const { root } = facts
  const places: string[] = []
  for (const folder of DOC_FOLDERS) if (await hasMarkdown($, `${root}/${folder}`)) places.push(`${folder}/`)
  for (const file of [...DOC_FILES, ...DOC_SITE_CONFIGS]) {
    const isCovered = places.some(place => file.startsWith(place))
    if (!isCovered && (await $.fs.exists(`${root}/${file}`).catch(() => false))) places.push(file)
  }
  for (const folder of PACKAGE_FOLDERS) if (await hasPackageReadme($, `${root}/${folder}`)) places.push(`${folder}/*/README.md`)
  for (const folder of adrFoldersIn(facts.conventions)) if (!places.some(place => `${folder}/`.startsWith(place))) places.push(`${folder}/`)

  for (const file of DOC_RULE_FILES) {
    if (!(await $.fs.exists(`${root}/${file}`).catch(() => false))) continue
    // A contributing guide inside the docs folder is the docs' own guide only when it says so.
    if (/CONTRIBUTING/i.test(file) && !hasDocSection((await $.fs.read(`${root}/${file}`).catch(() => '')) ?? '')) continue
    return { places, rules: file }
  }
  for (const file of DOC_RULE_HOSTS) {
    const text = await $.fs.read(`${root}/${file}`).catch(() => undefined)
    if (text !== undefined && hasDocSection(text)) return { places, rules: file }
  }
  return { places }
}

// ---------------------------------------------------------------------------
// The settings the loop reads

/** Documentation kept outside the code that godmode keeps up to date (D84), as setup resolved it. */
export type OutsideDocs = {
  /** What the person calls the tool or the place: "Confluence", "the Engineering space". */
  name: string
  site?: string
  space?: string
  /** The page new pages go under. */
  parent?: string
  parentTitle?: string
  link?: string
}

export type DocsSettings = {
  /** The documentation step runs after a clean review and before the merge (D84). */
  isStepOn: boolean
  places: string[]
  /** The file the documenting rules are in: the project's own, or the one godmode wrote. */
  rules?: string
  outside?: OutsideDocs
}

const textOf = (value: Answer | undefined) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

const isYes = (value: Answer | undefined) => value === true || (typeof value === 'string' && /^(true|yes|on)$/i.test(value.trim()))

/** The answers' keys of the documentation step, the ones `/godmode setup` (topic `docs`) replaces. */
export const DOCS_KEYS: readonly string[] = [
  'docsCheck',
  'docsOutside',
  'docsOutsideGiven',
  'docsOutsideName',
  'docsOutsideSite',
  'docsOutsideSpace',
  'docsOutsideParent',
  'docsOutsideParentTitle',
  'docsOutsideLink',
]

/** `docsOutside` when the project keeps no documentation outside the code for godmode. */
export const NO_OUTSIDE_DOCS = 'none'

/** `docsOutside` once godmode found the place and the person confirmed it. */
export const OUTSIDE_DOCS_ON = 'on'

/**
 * The documentation settings from a note's answers. A note from before the step (D84) has no
 * `docsCheck`: the step stays off there until `/godmode setup` answers it, so an update never
 * adds a wait to a project's merges unasked.
 */
export const docsSettingsOf = (answers: Readonly<Record<string, Answer>>): DocsSettings => {
  const places = (textOf(answers.docsPlaces) ?? '').split(',').map(place => place.trim()).filter(place => place !== '')
  const rules = textOf(answers.docsRules)
  const name = textOf(answers.docsOutsideName)
  const isOutside = answers.docsOutside === OUTSIDE_DOCS_ON && name !== undefined
  const pick = (key: string, value: string | undefined) => (value === undefined ? {} : { [key]: value })
  return {
    isStepOn: isYes(answers.docsCheck),
    places,
    ...(rules === undefined ? {} : { rules }),
    ...(isOutside
      ? {
          outside: {
            name,
            ...pick('site', textOf(answers.docsOutsideSite)),
            ...pick('space', textOf(answers.docsOutsideSpace)),
            ...pick('parent', textOf(answers.docsOutsideParent)),
            ...pick('parentTitle', textOf(answers.docsOutsideParentTitle)),
            ...pick('link', textOf(answers.docsOutsideLink)),
          },
        }
      : {}),
  }
}

/** Where the outside documentation is, in a few words. */
export const outsideWords = (outside: OutsideDocs) => {
  const under = outside.parentTitle !== undefined ? `, new pages under "${outside.parentTitle}"` : outside.parent !== undefined ? `, new pages under page ${outside.parent}` : ''
  const space = outside.space === undefined ? '' : ` (space ${outside.space})`
  return `${outside.name}${space}${under}`
}

/** The documentation area in plain words, for the summary and the rules file. */
export const docsWords = (answers: Readonly<Record<string, Answer>>, conventionsDir: string) => {
  const settings = docsSettingsOf(answers)
  const places = settings.places.length === 0 ? 'none found in the repo yet' : `in the repo: ${settings.places.slice(0, 5).join(', ')}${settings.places.length > 5 ? ', ...' : ''}`
  const rules = settings.rules === undefined ? `rules: godmode's own, written to ${conventionsDir}/${OWN_DOC_RULES_FILE}` : `rules: ${settings.rules}`
  const step = answers.docsCheck === undefined || settings.isStepOn ? 'checked on every PR after review, updated in the same PR' : 'not checked on PRs'
  const outside =
    answers.docsOutside === undefined
      ? 'outside the code: asked next'
      : settings.outside === undefined
        ? 'outside the code: none for godmode to keep'
        : `outside the code: ${outsideWords(settings.outside)}, written after each merge`
  return `${places} · ${rules} · ${step} · ${outside}`
}

/** What every agent's brief says of the documentation (D84); undefined where the step is off and nothing was found. */
export const docsBrief = (settings: DocsSettings, root: string) => {
  if (!settings.isStepOn && settings.places.length === 0 && settings.rules === undefined) return undefined
  const rules = settings.rules === undefined ? undefined : settings.rules.startsWith('/') ? settings.rules : `${root}/${settings.rules}`
  return [
    '---',
    'Documentation (from godmode\'s setup):',
    `- Where it lives in the repo: ${settings.places.length === 0 ? 'nothing found at setup; look before you assume there is none' : settings.places.join(', ')}.`,
    ...(rules === undefined ? [] : [`- The documenting rules, which every documentation change follows: ${rules}.`]),
    ...(settings.isStepOn ? ['- A change that makes a document wrong updates it in the same PR. godmode\'s review checks this on every PR before the merge.'] : []),
    ...(settings.outside === undefined ? [] : [`- Documentation outside the code (${outsideWords(settings.outside)}) is written by godmode after the merge, never in the PR.`]),
  ].join('\n')
}

// ---------------------------------------------------------------------------
// The step's records

/** What the review found of the documentation: nothing to update, or what is out of date. */
export type DocsResult = 'current' | 'stale'

export const DOCS_RESULTS: readonly DocsResult[] = ['current', 'stale']

/** One document the change made wrong, and why. */
export type StaleDoc = { doc: string; why: string }

/** A documentation check counts only at the commit it was made at, like a verdict (D53, D84). */
export type DocsRecord = { result: DocsResult; commit: string; at: string; agentId?: string; stale?: StaleDoc[]; summary?: string }

const docsKey = (project: Project) => `docsChecks:${project.id}`

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const isDocsRecord = (value: unknown): value is DocsRecord =>
  isRecord(value) && DOCS_RESULTS.some(result => result === value.result) && typeof value.commit === 'string'

/** The documentation checks recorded on this project's PRs, kept across sessions. */
export async function readDocsChecks($: EngineInterface, project: Project): Promise<Record<string, DocsRecord>> {
  const value: unknown = await $.store.get(docsKey(project))
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, DocsRecord] => isDocsRecord(entry[1])))
}

export async function writeDocsCheck($: EngineInterface, project: Project, pr: string, record: DocsRecord) {
  await $.store.set(docsKey(project), { ...(await readDocsChecks($, project)), [pr]: record })
}

/** The documents a check listed, in one line. */
export const staleLine = (stale: readonly StaleDoc[]) => stale.map(entry => `${entry.doc} (${entry.why})`).join('; ')

const short = (commit: string) => commit.slice(0, 7)

/**
 * Why the documentation step is not done on a PR at its current commit, as one line for the
 * gates; undefined once it is. A check at an earlier commit does not count: a fix round, or
 * the documentation update itself, is a new commit to check.
 */
export const docsMissing = (record: DocsRecord | undefined, pr: string, head: string) => {
  if (record === undefined) return `the documentation step has not run on PR #${pr}: the reviewer records it with docs_check when it reviews`
  if (record.commit !== head) return `the documentation was last checked at ${short(record.commit)} and PR #${pr} is now at ${short(head)}: the reviewer checks it again with its review of the new commit`
  if (record.result === 'stale') return `documentation is out of date at ${short(head)}: ${staleLine(record.stale ?? []) || 'see the review'}; send it to the dev agent, who updates it in this PR`
  return undefined
}

/** The key a stale check counts as one fix round under (D56). */
export const docsRoundKey = (pr: string, record: DocsRecord) => `docs:${pr}@${record.commit}`

// ---------------------------------------------------------------------------
// Documentation outside the code, after the merge

/** Where the pages of a merged PR stand: waiting to be written, written, none needed, or a write that failed. */
export type OutsideState = 'waiting' | 'written' | 'none' | 'failed'

/** One page godmode wrote outside the code. */
export type WrittenPage = { title: string; link?: string; isNew: boolean }

/** A merged PR whose outside documentation is to be written (D84). */
export type OutsideRecord = { pr: string; tickets: string[]; at: string; state: OutsideState; pages: WrittenPage[]; error?: string; summary?: string }

const outsideKey = (project: Project) => `docsOutside:${project.id}`

/** How many merged PRs' records are kept. */
const OUTSIDE_KEPT = 50

const isOutsideRecord = (value: unknown): value is OutsideRecord =>
  isRecord(value) && typeof value.pr === 'string' && typeof value.state === 'string' && Array.isArray(value.pages) && Array.isArray(value.tickets)

export async function readOutsideDocs($: EngineInterface, project: Project): Promise<Record<string, OutsideRecord>> {
  const value: unknown = await $.store.get(outsideKey(project))
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, OutsideRecord] => isOutsideRecord(entry[1])))
}

export async function writeOutsideDoc($: EngineInterface, project: Project, record: OutsideRecord) {
  const all = { ...(await readOutsideDocs($, project)), [record.pr]: record }
  const kept = Object.values(all).sort((a, b) => a.at.localeCompare(b.at)).slice(-OUTSIDE_KEPT)
  await $.store.set(outsideKey(project), Object.fromEntries(kept.map(entry => [entry.pr, entry])))
}

/** What the PM is told once a PR merged on a project with outside documentation. */
export const outsideNextLine = (outside: OutsideDocs, pr: string, tickets: readonly string[]) =>
  `PR #${pr} merged${tickets.length === 0 ? '' : ` (${tickets.join(', ')})`}. Its documentation outside the code (${outsideWords(outside)}) is written now, by godmode: dispatch one godmode:docs agent with the brief "Write the outside documentation for PR #${pr}." It never blocks anything: if a write fails, tell the person in a line and dispatch it again when they ask.`
