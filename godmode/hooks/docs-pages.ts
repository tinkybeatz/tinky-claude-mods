import type { EngineInterface, McpToolResult, ToolInfo } from 'claude-code'

import { NO_OUTSIDE_DOCS, OUTSIDE_DOCS_ON } from './docs'
import type { OutsideDocs } from './docs'
import { auditRules, isReadTool, LearnedError, meet, newCache } from './learned'
import type { Fault, Found, Inputs, LearnContext, Need, RuleCheck, Server } from './learned'
import { PAGE_CREATE, PAGE_NEEDS, PAGE_READ, PAGE_SEARCH, PAGE_SEARCH_IN, PAGE_UPDATE } from './page-needs'
import type { Question } from './questionnaire'
import { learnedDirOf } from './storage'
import type { Answer, Project } from './storage'

/*
 * Documentation kept outside the code (D84): the pages of a tool such as Confluence, reached
 * through whatever page tool is connected to the session. godmode learns how to search, read,
 * update and add a page there the way it learns a tracker (D83, `learned.ts`); nothing here
 * knows a tool by more than the hints in `page-needs.ts`. Setup takes a link, a name or a
 * sentence and digs for the place by itself. Every helper that takes `$` is a function
 * declaration.
 */

/** godmode could not reach or use the page tool; the message says what and why. */
export class PagesError extends Error {}

/** A call the session could not make at all: the server is not connected. */
class PagesUnreachable extends PagesError {}

/** A call the page tool answered with an error; `said` is its own text. */
class PagesRefused extends PagesError {
  constructor(
    message: string,
    readonly said: string,
  ) {
    super(message)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

const textOf = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

const resultText = (result: McpToolResult) =>
  result.content
    .map(block => (typeof block.text === 'string' ? block.text : ''))
    .join('\n')
    .trim()

/** One call to a page tool, its answer as data: the structured content, else the text read as JSON, else the text. */
async function callPages($: EngineInterface, server: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const result = await $.mcp.call(server, tool, args).catch((error: unknown) => {
    throw new PagesUnreachable(`${tool} could not be called on ${server}: ${oneLine(messageOf(error)).slice(0, 200)}`)
  })
  if (result.isError) {
    const said = resultText(result).slice(0, 300)
    throw new PagesRefused(`${tool} failed: ${said || 'no reason given'}`, said)
  }
  if (result.structuredContent !== undefined) return result.structuredContent
  const text = resultText(result)
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/** An error text that says the tool or its arguments are not what the call assumed. */
const SHAPE_FAULT = /invalid arguments|additional properties|required property|unknown tool|unknown operation|no such tool|tool .{0,60}not found|method not found|input validation|invalid_type|unrecognized_keys|invalid params|-3260[12]/i

const faultOf = (error: unknown): Fault => {
  if (error instanceof PagesUnreachable) return 'away'
  return error instanceof PagesRefused && SHAPE_FAULT.test(error.said) ? 'shape' : 'other'
}

const PAGE_WORDS = /page|wiki|confluence|notion|document|article|knowledge/i

/** The connected servers with a tool that reads pages, each with its tools. */
export const pageServersIn = (tools: readonly ToolInfo[]): Server[] => {
  const byServer = new Map<string, Set<string>>()
  for (const tool of tools) {
    if (!tool.mcp || !tool.name.startsWith('mcp__')) continue
    const at = tool.name.lastIndexOf('__')
    if (at <= 3) continue
    const server = tool.name.slice(5, at)
    const named = byServer.get(server) ?? new Set<string>()
    named.add(tool.name.slice(at + 2))
    byServer.set(server, named)
  }
  return [...byServer]
    .filter(([, named]) => [...named].some(name => PAGE_WORDS.test(name) && isReadTool(name)))
    .map(([name, named]) => ({ name, tools: named }))
}

/** How well a server suits a place: its name or tools carry a word of the place's address ("atlassian", "notion"), and its tools read and write pages. */
const suits = (server: Server, words: readonly string[]) => {
  const text = `${server.name} ${[...server.tools].join(' ')}`.toLowerCase()
  const named = words.filter(word => text.includes(word)).length
  const writes = PAGE_NEEDS.flatMap(need => need.seeds.map(seed => seed.tool)).filter(tool => server.tools.has(tool)).length
  return named * 10 + writes + (server.tools.has('discover') ? 1 : 0)
}

/** The words of a place that may name its tool: the parts of its host, and what the person called it. */
const placeWords = (site: string | undefined, name: string | undefined) => {
  const host = (site ?? '').toLowerCase().split('.').filter(part => part.length > 3 && !['www', 'https', 'http'].includes(part))
  const confluence = host.includes('atlassian') ? ['confluence'] : []
  return [...new Set([...host, ...confluence, ...(name ?? '').toLowerCase().split(/[^a-z]+/).filter(part => part.length > 3)])]
}

async function pageServers($: EngineInterface, words: readonly string[]): Promise<Server[]> {
  const tools: unknown = await $.tool.list().catch(() => [])
  const servers = Array.isArray(tools) ? pageServersIn(tools as ToolInfo[]) : []
  return [...servers].sort((a, b) => suits(b, words) - suits(a, words))
}

/** The page tool as godmode reaches it: the learner's context, and where the pages are. */
export type Pages = { learn: LearnContext; site?: string }

/**
 * The learner's context for the page tool (D83, D84): the rules folder, the servers that read
 * pages (the one that suits the place first), and the site every call carries.
 */
export async function pagesOn($: EngineInterface, place: { site?: string; name?: string }, project?: Project): Promise<Pages> {
  const dir = await learnedDirOf($, project)
  const words = placeWords(place.site, place.name)
  const servers = () => pageServers($, words)
  const call = (name: string, tool: string, args: Record<string, unknown>) => callPages($, name, tool, args)
  const base: Inputs = place.site === undefined ? {} : { site: place.site }
  return { learn: { dir, servers, base, call, faultOf, cache: newCache() }, ...(place.site === undefined ? {} : { site: place.site }) }
}

/** A page as godmode reads it. */
export type Page = { id: string; title?: string; link?: string; space?: string; body?: string; token?: string }

const pageOf = (found: Found): Page | undefined => {
  const id = textOf(found.id)
  if (id === undefined) return undefined
  const pick = (key: string) => (textOf(found[key]) === undefined ? {} : { [key]: textOf(found[key]) })
  return { id, ...pick('title'), ...pick('link'), ...pick('space'), ...pick('body'), ...pick('token') }
}

async function meetPages($: EngineInterface, pages: Pages, need: Need, inputs: Inputs) {
  try {
    return await meet($, pages.learn, need, inputs)
  } catch (error) {
    if (error instanceof LearnedError || error instanceof PagesError) throw new PagesError(oneLine(messageOf(error)))
    throw error
  }
}

/** Words as a search takes them: quotes and backslashes would end the query's own quoting. */
const searchWords = (text: string) => oneLine(text.replace(/["\\]/g, ' ')).slice(0, 120)

/** The pages that hold some words, inside the space when one is known; at most `limit`. */
export async function searchPages($: EngineInterface, pages: Pages, text: string, space?: string, limit = 10): Promise<Page[]> {
  const inputs = { text: searchWords(text), limit, ...(space === undefined ? {} : { space }) }
  const met = await meetPages($, pages, space === undefined ? PAGE_SEARCH : PAGE_SEARCH_IN, inputs)
  return met.rows.flatMap(row => pageOf(row.found) ?? []).slice(0, limit)
}

/** One page with its text; undefined when the tool answered with no page. */
export async function readPage($: EngineInterface, pages: Pages, id: string): Promise<Page | undefined> {
  return pageOf((await meetPages($, pages, PAGE_READ, { id })).found)
}

export type PageWrite = { title: string; body: string; message?: string }

/** Replaces a page's text; resolves what the tool said of the page it wrote. */
export async function updatePage($: EngineInterface, pages: Pages, page: Page, write: PageWrite): Promise<Page> {
  const inputs = { id: page.id, body: write.body, title: write.title, ...(page.token === undefined ? {} : { token: page.token }), ...(write.message === undefined ? {} : { message: write.message }) }
  const written = pageOf((await meetPages($, pages, PAGE_UPDATE, inputs)).found)
  return { ...page, ...written, id: page.id, title: write.title }
}

/** Adds a page under a parent; resolves what the tool said of the new page. */
export async function createPage($: EngineInterface, pages: Pages, where: { parent: string; space?: string }, write: PageWrite): Promise<Page | undefined> {
  const inputs = { title: write.title, body: write.body, parent: where.parent, ...(where.space === undefined ? {} : { space: where.space }) }
  return pageOf((await meetPages($, pages, PAGE_CREATE, inputs)).found)
}

/** Every page rule godmode learned, checked against the tool as it is (`/godmode audit`). */
export async function pageRuleChecks($: EngineInterface, outside: OutsideDocs, project?: Project): Promise<RuleCheck[]> {
  const pages = await pagesOn($, outside, project)
  return auditRules($, pages.learn, PAGE_NEEDS)
}

// ---------------------------------------------------------------------------
// Setup: finding the place from a link, a name or a sentence

/** What a person's words say of where the documentation is: a site, a space, a page. */
export type SaidPlace = { site?: string; space?: string; page?: string; words: string }

const URL_IN = /https?:\/\/[^\s<>"')]+/i

/** Words that carry no name: "our", "the", "space", "in", "docs". */
const FILLER = /\b(yes|yeah|our|the|a|an|in|on|at|it|is|its|lives?|kept|we|have|use|keep|them|there|please|space|page|pages|docs?|documentation|outside|under|called|named)\b/gi

/**
 * A link read for what it names: the site's host, a Confluence space key
 * (`/spaces/ENG/`), a page id (`/pages/123/`), or the last id-like part of the path of any
 * other tool's link. Words with no link are kept as the name to search for.
 */
export const saidPlaceOf = (text: string): SaidPlace => {
  const link = URL_IN.exec(text)?.[0]
  const rest = oneLine(text.replace(URL_IN, ' ').replace(FILLER, ' ').replace(/[.,;:!?]+/g, ' '))
  if (link === undefined) return { words: rest }
  let url: URL | undefined
  try {
    url = new URL(link)
  } catch {
    return { words: rest }
  }
  const path = url.pathname
  const space = /\/spaces\/([^/]+)/i.exec(path)?.[1]
  const numbered = /\/pages\/(\d+)/i.exec(path)?.[1] ?? /[?&]pageId=(\d+)/i.exec(url.search)?.[1]
  // Another tool's page link usually ends in the page's id: thirty-two hex characters, or a number.
  const tail = path.split('/').filter(part => part !== '').at(-1) ?? ''
  const other = /([0-9a-f]{32})$/i.exec(tail.replace(/-/g, ''))?.[1] ?? (/^\d{4,}$/.test(tail) ? tail : undefined)
  const page = numbered ?? (space === undefined ? (other ?? (tail === '' ? undefined : link)) : undefined)
  return { site: url.host.toLowerCase(), ...(space === undefined ? {} : { space: decodeURIComponent(space) }), ...(page === undefined ? {} : { page }), words: rest }
}

/** What to call the tool of a place, when the person gave no name of their own. */
const toolNameOf = (site: string | undefined, server: string | undefined) => {
  if (site?.includes('atlassian') === true) return 'Confluence'
  if (site?.includes('notion') === true) return 'Notion'
  const host = site?.split('.').find(part => part.length > 3 && part !== 'www')
  if (host !== undefined) return `${host.charAt(0).toUpperCase()}${host.slice(1)}`
  return server ?? 'the page tool'
}

/** What the outside-documentation part of the setup found: the answers to record and notes for the agent. */
export type OutsideSetup = { answers: Record<string, Answer>; notes: string[] }

export type OutsideAsk = (question: Question, known?: Readonly<Record<string, Answer>>) => Promise<Record<string, Answer> | undefined>

const NONE: Record<string, Answer> = { docsOutside: NO_OUTSIDE_DOCS }

/** Asked when godmode could not find the place: the person says it another way, or leaves it. */
const againQuestion = (why: string): Question => ({
  key: 'docsOutsideGiven',
  header: 'Docs place',
  question: `godmode could not find that documentation through the tools connected to this session (${why.length > 160 ? `${why.slice(0, 157)}...` : why}). Paste a link to the page new documentation goes under, or name it another way, under Other.`,
  choices: [
    { label: 'No outside docs', value: NO_OUTSIDE_DOCS },
    { label: 'Decide later', value: NO_OUTSIDE_DOCS },
  ],
  half: 'shared',
  freeText: text => ({ docsOutsideGiven: text.trim() }),
})

const keepQuestion = (found: string): Question => ({
  key: 'docsOutsideKept',
  header: 'Docs place',
  question: `${found} Keep this?`,
  choices: [
    { label: 'Keep it', value: 'keep' },
    { label: 'Change something', value: 'change' },
    { label: 'No outside docs', value: NO_OUTSIDE_DOCS },
  ],
  half: 'shared',
})

type FoundPlace = { outside: OutsideDocs; from: string }

/** One try at finding the place a person's words name; a string says why it was not found. */
async function findPlace($: EngineInterface, said: string, fallbackSite: string | undefined, project?: Project): Promise<FoundPlace | string> {
  const place = saidPlaceOf(said)
  const site = place.site ?? fallbackSite
  const pages = await pagesOn($, { ...(site === undefined ? {} : { site }), name: place.words }, project)
  const servers = await pages.learn.servers()
  if (servers.length === 0) return 'no connected tool reads documentation pages; connect one with `/mcp`'
  const name = (server?: string) => toolNameOf(place.site, server)
  const base = { ...(site === undefined ? {} : { site }), ...(place.space === undefined ? {} : { space: place.space }) }
  try {
    if (place.page !== undefined) {
      const page = await readPage($, pages, place.page)
      if (page === undefined) return 'the link opened no page godmode could read'
      const space = place.space ?? page.space
      return {
        outside: { name: name(), ...base, ...(space === undefined ? {} : { space }), parent: page.id, ...(page.title === undefined ? {} : { parentTitle: page.title }), ...(page.link === undefined ? {} : { link: page.link }) },
        from: 'the link you gave',
      }
    }
    if (place.space !== undefined) return { outside: { name: name(), ...base }, from: 'the link you gave' }
    if (place.words === '') return 'the answer named no page, space or link'
    const [first] = await searchPages($, pages, place.words, undefined, 5)
    if (first === undefined) return `a search for "${place.words}" found no page`
    return {
      outside: { name: name(), ...base, ...(first.space === undefined ? {} : { space: first.space }), parent: first.id, ...(first.title === undefined ? {} : { parentTitle: first.title }), ...(first.link === undefined ? {} : { link: first.link }) },
      from: `a search for "${place.words}"`,
    }
  } catch (error) {
    return oneLine(messageOf(error)).slice(0, 200)
  }
}

const foundWords = (found: FoundPlace) => {
  const { outside } = found
  const where = outside.parentTitle !== undefined ? `the page "${outside.parentTitle}"${outside.link === undefined ? '' : ` (${outside.link})`}` : outside.space !== undefined ? `the space ${outside.space}` : 'the place you named'
  const space = outside.parentTitle !== undefined && outside.space !== undefined ? ` in the space ${outside.space}` : ''
  const adds = outside.parent === undefined ? 'It names no page for new ones to go under, so godmode updates the pages it finds there and adds none.' : 'godmode updates the pages it finds relevant there and adds new ones under that page.'
  return `godmode found your documentation in ${outside.name}: ${where}${space}, from ${found.from}. ${adds} After each merge it writes there by itself; it never deletes a page.`
}

const answersOf = (outside: OutsideDocs): Record<string, Answer> => ({
  docsOutside: OUTSIDE_DOCS_ON,
  docsOutsideName: outside.name,
  ...(outside.site === undefined ? {} : { docsOutsideSite: outside.site }),
  ...(outside.space === undefined ? {} : { docsOutsideSpace: outside.space }),
  ...(outside.parent === undefined ? {} : { docsOutsideParent: outside.parent }),
  ...(outside.parentTitle === undefined ? {} : { docsOutsideParentTitle: outside.parentTitle }),
  ...(outside.link === undefined ? {} : { docsOutsideLink: outside.link }),
})

/** How many times the place is looked for before it is left for later. */
const FIND_TRIES = 3

/**
 * The outside-documentation part of the setup (D84). The person said the project keeps
 * documentation outside the code, in any words: a link, a name, a sentence. godmode digs for
 * the place through the connected page tools, shows what it found once for the person to keep
 * or change, and asks again only when it found nothing. `given.docsOutsideGiven` holds their
 * words; `given.jiraCloudId` is the site to fall back on when they gave no link.
 */
export async function outsideDocsSetup($: EngineInterface, given: Readonly<Record<string, Answer>>, ask: OutsideAsk, project?: Project): Promise<OutsideSetup> {
  const result: OutsideSetup = { answers: { ...NONE }, notes: [] }
  const fallbackSite = textOf(given.jiraCloudId)
  const later = 'No documentation outside the code is kept up to date for now: `/godmode setup` (topic `docs`) names the place later.'
  /** The person's other words for the place; undefined when they left it, or could not be asked. */
  const askAgain = async (why: string) => {
    const again = await ask(againQuestion(why))
    const words = textOf(again?.docsOutsideGiven)
    if (again !== undefined && (words === undefined || words === NO_OUTSIDE_DOCS)) result.notes.push(later)
    return words === NO_OUTSIDE_DOCS ? undefined : words
  }
  let said = textOf(given.docsOutsideGiven)
  for (let tries = 0; tries < FIND_TRIES; tries += 1) {
    const found = said === undefined ? 'the answer named no page, space or link' : await findPlace($, said, fallbackSite, project)
    if (typeof found === 'string') {
      said = await askAgain(found)
      if (said === undefined) return result
      continue
    }
    const kept = await ask(keepQuestion(foundWords(found)))
    if (kept === undefined) return result
    if (kept.docsOutsideKept === 'keep') {
      result.answers = answersOf(found.outside)
      result.notes.push(`godmode found the outside documentation by itself: ${found.outside.name}${found.outside.parentTitle === undefined ? '' : `, under "${found.outside.parentTitle}"`}, from ${found.from}.`)
      return result
    }
    if (kept.docsOutsideKept === NO_OUTSIDE_DOCS) return result
    said = await askAgain('you asked to change it')
    if (said === undefined) return result
  }
  result.notes.push('godmode could not find the outside documentation after three tries, so none is kept up to date: `/godmode setup` (topic `docs`) names the place later.')
  return result
}
