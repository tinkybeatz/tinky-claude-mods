import type { Found, Inputs, Need, Seed } from './learned'

/*
 * What godmode needs from a page tool (D84), in no tool's words: find pages, read one,
 * update one, add one under a parent. Each need ships hints for the Atlassian connectors'
 * Confluence tools, the only page tool tested so far: a hint is tried first and becomes a
 * rule only once a real answer bears it out. A server the hints do not fit is learned from
 * its own tools (see `learned.ts`). Nothing here deletes a page. Only types are imported.
 */

const PAGE_TOOLS = /page|doc|wiki|confluence|notion|content|article|note|knowledge|space/i

/** Where a page's fields usually sit on Atlassian's servers, in a single read and in a search row alike. */
const PAGE_PLACES = {
  id: ['id', 'content.id', 'pageId', 'contentId'],
  title: ['title', 'content.title', 'name'],
  link: ['webUrl', 'url', 'links.webui', '_links.webui', 'content._links.webui', 'link'],
  space: ['space.key', 'spaceKey', 'content.space.key', 'space.id', 'spaceId'],
  body: ['body.value', 'body', 'content.body.value', 'markdown', 'text'],
  token: ['snapshotToken', 'snapshot.token'],
} as const satisfies Seed['fields']

const PAGE_FIELDS = {
  id: { says: 'the page\'s id, as the read and update calls take it', isRequired: true },
  title: { says: 'its title' },
  link: { says: 'a link a person can open it by' },
  space: { says: 'the key or id of the space, workspace or folder it is in' },
} as const satisfies Need['fields']

const SEARCH_INPUTS = {
  text: 'plain words to look for in the pages',
  site: 'the site or workspace the pages are on',
  limit: 'the most rows to return',
} as const

/** The pages that hold some words, anywhere the person can see. */
export const PAGE_SEARCH: Need = {
  id: 'page-search',
  says: 'search the documentation pages',
  kind: 'read',
  isList: true,
  inputs: SEARCH_INPUTS,
  must: ['text'],
  fields: PAGE_FIELDS,
  seeds: [
    { tool: 'searchConfluence', args: { cloudId: '{site}', cql: 'text ~ "{text}" AND type = page', limit: '{limit}' }, fields: PAGE_PLACES },
    { tool: 'searchConfluenceUsingCql', args: { cloudId: '{site}', cql: 'text ~ "{text}" AND type = page', limit: '{limit}' }, fields: PAGE_PLACES },
  ],
  keywords: PAGE_TOOLS,
}

/** The pages that hold some words, inside one space: the only pages godmode updates when setup named a space. */
export const PAGE_SEARCH_IN: Need = {
  id: 'page-search-in-space',
  says: 'search the documentation pages of one space',
  kind: 'read',
  isList: true,
  inputs: { ...SEARCH_INPUTS, space: 'the key or id of the space, workspace or folder to search in' },
  must: ['text', 'space'],
  fields: PAGE_FIELDS,
  seeds: [
    { tool: 'searchConfluence', args: { cloudId: '{site}', cql: 'text ~ "{text}" AND space = "{space}" AND type = page', limit: '{limit}' }, fields: PAGE_PLACES },
    { tool: 'searchConfluenceUsingCql', args: { cloudId: '{site}', cql: 'text ~ "{text}" AND space = "{space}" AND type = page', limit: '{limit}' }, fields: PAGE_PLACES },
  ],
  keywords: PAGE_TOOLS,
}

const isNumeric = (value: unknown): value is string => typeof value === 'string' && /^\d+$/.test(value.trim())

/** One page with its text, by its id (or by a link, where the tool takes one). */
export const PAGE_READ: Need = {
  id: 'page-read',
  says: 'read a documentation page',
  kind: 'read',
  isList: false,
  inputs: { id: 'the page\'s id', site: 'the site or workspace the page is on' },
  must: ['id'],
  fields: {
    ...PAGE_FIELDS,
    body: { says: 'the page\'s text, as markdown where the tool offers it' },
    token: { says: 'the token the update call needs to prove it edits the version read, where the tool has one' },
  },
  seeds: [
    { tool: 'getConfluenceContent', args: { cloudId: '{site}', content_id: '{id}', content_format: 'markdown', detail: 'full' }, fields: PAGE_PLACES },
    { tool: 'getConfluencePage', args: { cloudId: '{site}', pageId: '{id}', contentFormat: 'markdown' }, fields: PAGE_PLACES },
  ],
  keywords: PAGE_TOOLS,
  // An id given as a number must come back as that number; a link or a short key cannot be compared.
  check: (found: Found, inputs: Inputs) => (isNumeric(inputs.id) && isNumeric(found.id) && found.id.trim() !== inputs.id.trim() ? 'the answer is not the page asked for' : undefined),
}

const WRITTEN_FIELDS = {
  id: { says: 'the page\'s id' },
  link: { says: 'a link a person can open the page by' },
  title: { says: 'its title' },
} as const satisfies Need['fields']

/** Replaces a page's text. */
export const PAGE_UPDATE: Need = {
  id: 'page-update',
  says: 'update a documentation page',
  kind: 'write',
  isList: false,
  inputs: {
    id: 'the page\'s id',
    body: 'the page\'s whole new text, as markdown',
    title: 'its title, when it changes',
    token: 'the token the last read of the page gave, where the tool needs one',
    message: 'a line saying why the page changed',
    site: 'the site or workspace the page is on',
  },
  must: ['id', 'body', 'token'],
  fields: WRITTEN_FIELDS,
  seeds: [
    {
      tool: 'updateConfluenceContent',
      args: { cloudId: '{site}', contentId: '{id}', body: { format: 'markdown', value: '{body}' }, snapshotToken: '{token}', title: '{title}', versionMessage: '{message}' },
      fields: PAGE_PLACES,
    },
    // This server needs no token: the hint serves only a page whose read gave none.
    { tool: 'updateConfluencePage', args: { cloudId: '{site}', pageId: '{id}', body: '{body}', contentFormat: 'markdown', title: '{title}', versionMessage: '{message}' }, fields: PAGE_PLACES },
  ],
  keywords: PAGE_TOOLS,
}

/** Adds a page under a parent page. */
export const PAGE_CREATE: Need = {
  id: 'page-create',
  says: 'add a documentation page',
  kind: 'write',
  isList: false,
  inputs: {
    title: 'the new page\'s title',
    body: 'its text, as markdown',
    parent: 'the id of the page it goes under',
    space: 'the key or id of the space, workspace or folder it goes in',
    site: 'the site or workspace the pages are on',
  },
  must: ['title', 'body', 'parent'],
  fields: WRITTEN_FIELDS,
  seeds: [
    {
      tool: 'createConfluenceContent',
      args: { cloudId: '{site}', parent: { parentContentId: '{parent}' }, contentType: 'page', title: '{title}', body: { format: 'markdown', value: '{body}' } },
      fields: PAGE_PLACES,
    },
    { tool: 'createConfluencePage', args: { cloudId: '{site}', spaceId: '{space}', parentId: '{parent}', title: '{title}', body: '{body}', contentFormat: 'markdown' }, fields: PAGE_PLACES },
  ],
  keywords: PAGE_TOOLS,
}

/** Every page need, for the audit. */
export const PAGE_NEEDS: readonly Need[] = [PAGE_SEARCH, PAGE_SEARCH_IN, PAGE_READ, PAGE_UPDATE, PAGE_CREATE]
