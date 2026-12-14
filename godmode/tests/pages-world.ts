import type { On } from 'claude-code'

/** One page on the pretend page tool. */
export type FakePage = { id: string; title: string; body: string; space: string; version: number }

/** One `$.mcp.call` that reached the pretend page tool. */
export type PagesCall = { server: string; tool: string; args: Record<string, unknown> }

/**
 * A pretend page tool with Confluence's tools as Atlassian's current connector names them.
 * `mountPages` lists its tools in `$.tool.list` and answers the plugin's `$.mcp.call`s from
 * it, beneath the plugin, as the connector would. An update needs the token of the page's
 * last read, as the real tool does.
 */
export type FakePages = {
  server: string
  site: string
  pages: Map<string, FakePage>
  calls: PagesCall[]
  /** The tool's own refusal of a call, by tool name; undefined lets it through. */
  fail?: (tool: string) => string | undefined
  /** Not connected at all: no tool listed, every call refused. */
  isDisconnected?: boolean
}

export const PAGES_SERVER = 'claude_ai_Atlassian_MCP'

export const PAGES_SITE = 'acme.atlassian.net'

const TOOLS = ['searchConfluence', 'getConfluenceContent', 'updateConfluenceContent', 'createConfluenceContent']

/** A space `ENG` with a parent page and one page under it, and a page in another space. */
export const makePages = (overrides: Partial<FakePages> = {}): FakePages => ({
  server: PAGES_SERVER,
  site: PAGES_SITE,
  pages: new Map([
    ['100', { id: '100', title: 'Engineering notes', body: 'Notes of the engineering team.', space: 'ENG', version: 1 }],
    ['101', { id: '101', title: 'Export', body: 'The export writes a CSV file.', space: 'ENG', version: 3 }],
    ['900', { id: '900', title: 'Sales playbook', body: 'How we sell the export.', space: 'SALES', version: 1 }],
  ]),
  calls: [],
  ...overrides,
})

const linkOf = (pages: FakePages, page: FakePage) => `https://${pages.site}/wiki/spaces/${page.space}/pages/${page.id}`

const tokenOf = (page: FakePage) => `v${page.version}`

const shown = (pages: FakePages, page: FakePage) => ({ id: page.id, title: page.title, webUrl: linkOf(pages, page), space: { key: page.space } })

class Refused extends Error {}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})

/** What one tool answers, or a `Refused` with the tool's own words. */
const answer = (pages: FakePages, tool: string, args: Record<string, unknown>): unknown => {
  if (tool === 'searchConfluence') {
    const cql = String(args.cql ?? '')
    const words = (/text ~ "([^"]*)"/.exec(cql)?.[1] ?? '').toLowerCase().split(/\s+/).filter(word => word !== '')
    const space = /space = "([^"]*)"/.exec(cql)?.[1]
    const found = [...pages.pages.values()].filter(page => (space === undefined || page.space === space) && words.some(word => `${page.title} ${page.body}`.toLowerCase().includes(word)))
    return { results: found.map(page => shown(pages, page)) }
  }
  if (tool === 'getConfluenceContent') {
    const named = String(args.content_id ?? args.content_url ?? '')
    const page = pages.pages.get(/\/pages\/(\d+)/.exec(named)?.[1] ?? named)
    if (page === undefined) throw new Refused(`Content ${named} not found`)
    return { ...shown(pages, page), body: { format: 'markdown', value: page.body }, snapshot: { token: tokenOf(page) } }
  }
  if (tool === 'updateConfluenceContent') {
    const page = pages.pages.get(String(args.contentId ?? ''))
    if (page === undefined) throw new Refused(`Content ${String(args.contentId)} not found`)
    if (args.snapshotToken !== tokenOf(page)) throw new Refused('snapshot_stale: read the content again')
    page.body = String(record(args.body).value ?? '')
    if (typeof args.title === 'string') page.title = args.title
    page.version += 1
    return { ...shown(pages, page), snapshot: { token: tokenOf(page) } }
  }
  if (tool === 'createConfluenceContent') {
    const parent = pages.pages.get(String(record(args.parent).parentContentId ?? ''))
    if (parent === undefined) throw new Refused('Parent content not found')
    const id = String(200 + pages.pages.size)
    const page: FakePage = { id, title: String(args.title ?? ''), body: String(record(args.body).value ?? ''), space: parent.space, version: 1 }
    pages.pages.set(id, page)
    return shown(pages, page)
  }
  throw new Refused(`unknown tool ${tool}`)
}

const spelling = (name: string) => name.trim().replace(/[^A-Za-z0-9_-]+/g, '_').toLowerCase()

/** One call to the pretend page tool, as `$.mcp.call` resolves it; throws when the server is not connected. */
export const callPagesTool = async (pages: FakePages, server: string, tool: string, args: Record<string, unknown>) => {
  if (pages.isDisconnected === true || spelling(server) !== spelling(pages.server)) throw new Error(`MCP server "${server}" is not connected`)
  pages.calls.push({ server, tool, args })
  const text = (body: unknown) => [{ type: 'text' as const, text: typeof body === 'string' ? body : JSON.stringify(body) }]
  const refusal = pages.fail?.(tool)
  if (refusal !== undefined) return { content: text(refusal), isError: true }
  try {
    return { content: text(answer(pages, tool, args)), isError: false }
  } catch (error) {
    if (error instanceof Refused) return { content: text(error.message), isError: true }
    throw error
  }
}

/** The tools the pretend page tool lists, as `$.tool.list` gives them. */
export const pageToolsOf = (pages: FakePages) =>
  pages.isDisconnected === true ? [] : TOOLS.map(tool => ({ name: `mcp__${pages.server}__${tool}`, description: `${tool}: Confluence pages`, mcp: true }))

/** Mounts the pretend page tool beneath the plugin. */
export const mountPages = (on: On, pages: FakePages) => {
  on('tool.list', () => ({ value: pageToolsOf(pages) }) as never)
  on('mcp.call', (_$, e) =>
    callPagesTool(pages, e.server, e.tool, e.args ?? {}).then(
      value => ({ value }),
      (error: unknown) => ({ deny: error instanceof Error ? error.message : String(error) }) as never,
    ),
  )
}

/** The tools that reached the pretend page tool, in order. */
export const pageToolsCalled = (pages: FakePages) => pages.calls.map(call => call.tool)
