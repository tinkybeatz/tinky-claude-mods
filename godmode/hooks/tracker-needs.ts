import type { Found, Inputs, Need, Seed } from './learned'

/*
 * What godmode needs from a tracker (D83), in no tracker's words: read a ticket, list
 * tickets, move one, file one, comment, and the few reads the setup makes. Each need ships
 * hints for the Atlassian connectors, the only tracker tested so far: a hint is tried first
 * and becomes a rule only once a real answer bears it out. A server the hints do not fit is
 * learned from its own tools (see `learned.ts`). Only types are imported here.
 */

const TRACKER_TOOLS = /issue|ticket|work[ _-]?item|task|story|bug|jira|tracker|board|backlog|sprint/i

const sameKey = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.trim().toUpperCase() === b.trim().toUpperCase()

/** Where a ticket's fields usually sit on Atlassian's servers, in a single read and in a search row alike. */
const TICKET_PLACES = {
  key: ['key'],
  title: ['fields.summary', 'summary'],
  status: ['fields.status.name', 'fields.status', 'status.name', 'status'],
  statusCategory: ['fields.status.statusCategory.key', 'status.statusCategory.key'],
  creator: ['fields.creator.accountId', 'creator.accountId'],
  reporter: ['fields.reporter.accountId', 'reporter.accountId'],
  created: ['fields.created', 'created'],
} as const satisfies Seed['fields']

const TICKET_FIELDS = {
  key: { says: 'the ticket\'s key or id', isRequired: true },
  title: { says: 'its title' },
  status: { says: 'the name of the status it is in on the board' },
  statusCategory: { says: 'the status\'s category, when the tracker has one (new, indeterminate, done)' },
  creator: { says: 'the account id of who created it' },
  reporter: { says: 'the account id of who reported it' },
  created: { says: 'when it was created' },
} as const satisfies Need['fields']

/** One ticket, by its key: the answer must be that ticket and no other. */
export const TICKET_READ: Need = {
  id: 'ticket-read',
  says: 'read a ticket',
  kind: 'read',
  isList: false,
  inputs: { key: 'the ticket\'s key', site: 'the tracker site the board is on' },
  must: ['key'],
  fields: TICKET_FIELDS,
  seeds: [{ tool: 'getJiraIssue', args: { cloudId: '{site}', issueIdOrKey: '{key}' }, fields: TICKET_PLACES }],
  keywords: TRACKER_TOOLS,
  check: (found: Found, inputs: Inputs) => (sameKey(found.key, inputs.key) ? undefined : 'the answer is not the ticket asked for'),
}

/** The tickets a query finds; the query is in the tracker's own search language. */
export const TICKET_SEARCH: Need = {
  id: 'ticket-search',
  says: 'search the tickets',
  kind: 'read',
  isList: true,
  inputs: {
    query: 'the search, in the tracker\'s query language',
    site: 'the tracker site the board is on',
    fields: 'the fields each row should carry',
    limit: 'the most rows to return',
    view: 'how much of each row to return, where the server has such a setting',
  },
  must: ['query'],
  fields: TICKET_FIELDS,
  seeds: [{ tool: 'searchJiraIssuesUsingJql', args: { cloudId: '{site}', jql: '{query}', fields: '{fields}', maxResults: '{limit}', view: '{view}' }, fields: TICKET_PLACES }],
  keywords: TRACKER_TOOLS,
}

/** The operation Atlassian's generic read runner lists a ticket's transitions under, until its `discover` tool says otherwise. */
export const RUNNER_TRANSITIONS = 'listJiraIssueTransitions'

const TRANSITION_PLACES = { id: ['id'], name: ['name'], to: ['to.name', 'to'] } as const satisfies Seed['fields']

/** A hint for the generic read runner, under the operation name given. */
export const runnerTransitionsSeed = (operation: string): Seed => ({
  tool: 'executeRead',
  args: { cloudId: '{site}', name: operation, inputs: { issueIdOrKey: '{key}' } },
  fields: TRANSITION_PLACES,
})

/** The moves a ticket can make from where it is. */
export const TICKET_TRANSITIONS: Need = {
  id: 'ticket-transitions',
  says: 'list the moves a ticket can make on the board',
  kind: 'read',
  isList: true,
  inputs: { key: 'the ticket\'s key', site: 'the tracker site the board is on' },
  must: ['key'],
  fields: {
    id: { says: 'the move\'s id, as the move call takes it', isRequired: true },
    name: { says: 'the move\'s name' },
    to: { says: 'the name of the status the move leads to' },
  },
  seeds: [{ tool: 'getTransitionsForJiraIssue', args: { cloudId: '{site}', issueIdOrKey: '{key}' }, fields: TRANSITION_PLACES }, runnerTransitionsSeed(RUNNER_TRANSITIONS)],
  keywords: /transition|status|workflow|move|issue|ticket|discover|execute/i,
}

const hasTransitionsList = (tools: ReadonlySet<string>) => tools.has('getTransitionsForJiraIssue')

/** Moves a ticket by one of its moves. */
export const TICKET_MOVE: Need = {
  id: 'ticket-move',
  says: 'move a ticket on the board',
  kind: 'write',
  isList: false,
  inputs: { key: 'the ticket\'s key', transitionId: 'the id of the move to make', site: 'the tracker site the board is on' },
  must: ['key', 'transitionId'],
  fields: {},
  seeds: [
    { tool: 'transitionJiraIssue', args: { cloudId: '{site}', issueIdOrKey: '{key}', transition: { id: '{transitionId}' } }, isPreferred: hasTransitionsList },
    { tool: 'transitionJiraIssue', args: { cloudId: '{site}', issueIdOrKey: '{key}', transitionId: '{transitionId}' }, isPreferred: tools => !hasTransitionsList(tools) },
  ],
  keywords: /transition|status|move|issue|ticket/i,
}

/** Comments on a ticket. */
export const TICKET_COMMENT: Need = {
  id: 'ticket-comment',
  says: 'comment on a ticket',
  kind: 'write',
  isList: false,
  inputs: { key: 'the ticket\'s key', body: 'the comment, as markdown', site: 'the tracker site the board is on' },
  must: ['key', 'body'],
  fields: {},
  seeds: [
    { tool: 'addCommentToJiraIssue', args: { cloudId: '{site}', issueIdOrKey: '{key}', commentBody: '{body}' } },
    { tool: 'addOrEditJiraIssueComment', args: { cloudId: '{site}', issueIdOrKey: '{key}', commentBody: '{body}' } },
  ],
  keywords: /comment|issue|ticket/i,
}

/** The tag of a comments rule whose rows come newest first. */
export const NEWEST_FIRST = 'newest-first'

/** A ticket's comments; the caller takes the latest. */
export const TICKET_COMMENTS: Need = {
  id: 'ticket-comments',
  says: 'read a ticket\'s comments',
  kind: 'read',
  isList: true,
  inputs: { key: 'the ticket\'s key', site: 'the tracker site the board is on' },
  must: ['key'],
  fields: {
    body: { says: 'the comment\'s text, in whatever form the tracker gives it', isRequired: true, kind: 'any' },
    author: { says: 'the display name of who wrote it' },
    created: { says: 'when it was written' },
  },
  seeds: [
    {
      tool: 'listJiraIssueComments',
      args: { cloudId: '{site}', issueIdOrKey: '{key}', responseContentFormat: 'markdown', orderBy: '-created', maxResults: 1 },
      fields: { body: ['body'], author: ['author.displayName'], created: ['created'] },
      tags: [NEWEST_FIRST],
    },
    {
      tool: 'getJiraIssue',
      args: { cloudId: '{site}', issueIdOrKey: '{key}', responseContentFormat: 'markdown', fields: ['comment'] },
      fields: { body: ['body'], author: ['author.displayName'], created: ['created'] },
    },
  ],
  keywords: /comment|issue|ticket/i,
}

/**
 * Files a ticket. The two hints are the two shapes Atlassian's servers take: one wants the
 * type as `issueTypeName` and everything optional under `additional_fields`, the other has
 * its own parameters for labels, priority and the sprint.
 */
export const TICKET_CREATE: Need = {
  id: 'ticket-create',
  says: 'file a ticket',
  kind: 'write',
  isList: false,
  inputs: {
    project: 'the project the ticket goes in',
    title: 'the ticket\'s title',
    description: 'its description, as markdown',
    issueType: 'the name of its issue type',
    parent: 'the key of its parent ticket',
    labels: 'its labels, a list of names',
    components: 'its components, a list of { name }',
    priority: 'the name of its priority',
    sprint: 'the sprint it goes in',
    fields: 'further fields, by field id',
    site: 'the tracker site the board is on',
  },
  must: ['project', 'title', 'issueType', 'parent', 'labels', 'components', 'priority', 'sprint', 'fields'],
  fields: { key: { says: 'the new ticket\'s key' } },
  seeds: [
    {
      tool: 'createJiraIssue',
      args: {
        cloudId: '{site}',
        projectKey: '{project}',
        summary: '{title}',
        description: '{description}',
        issueTypeName: '{issueType}',
        parent: '{parent}',
        additional_fields: { labels: '{labels}', components: '{components}', priority: { name: '{priority}' }, '...': '{fields}' },
      },
      fields: { key: ['key', 'issueKey', 'issue.key'] },
      isPreferred: hasTransitionsList,
    },
    {
      tool: 'createJiraIssue',
      args: {
        cloudId: '{site}',
        projectKey: '{project}',
        summary: '{title}',
        description: '{description}',
        issueType: '{issueType}',
        parent: '{parent}',
        labels: '{labels}',
        priority: '{priority}',
        assignToSprint: '{sprint}',
        additional_fields: { components: '{components}', '...': '{fields}' },
      },
      fields: { key: ['key', 'issueKey', 'issue.key'] },
      isPreferred: tools => !hasTransitionsList(tools),
    },
  ],
  keywords: /create|issue|ticket/i,
}

/** The person's own account on the tracker. */
export const ACCOUNT_READ: Need = {
  id: 'account-read',
  says: 'read your account on the tracker',
  kind: 'read',
  isList: false,
  inputs: {},
  fields: { id: { says: 'the account id of the person signed in', isRequired: true } },
  seeds: [{ tool: 'atlassianUserInfo', args: {}, fields: { id: ['accountId', 'account_id', 'user.accountId'] } }],
  keywords: /user|account|whoami|myself|profile|\bme\b/i,
}

/** The tracker sites this connection reaches. */
export const SITES_LIST: Need = {
  id: 'tracker-sites',
  says: 'list the tracker sites you can reach',
  kind: 'read',
  isList: true,
  inputs: {},
  fields: { id: { says: 'the site\'s id, as the other calls take it', isRequired: true }, name: { says: 'the site\'s name' }, url: { says: 'the site\'s address' } },
  seeds: [{ tool: 'getAccessibleAtlassianResources', args: {}, fields: { id: ['id', 'cloudId'], name: ['name'], url: ['url'] } }],
  keywords: /site|resource|workspace|organi[sz]ation|cloud|instance/i,
}

/** The projects (boards) the person can see on a site. */
export const PROJECTS_LIST: Need = {
  id: 'tracker-projects',
  says: 'list the projects you can see on the tracker',
  kind: 'read',
  isList: true,
  inputs: { site: 'the tracker site' },
  fields: { key: { says: 'the project\'s key, the prefix of its tickets\' keys', isRequired: true }, name: { says: 'the project\'s name' } },
  seeds: [{ tool: 'getVisibleJiraProjects', args: { cloudId: '{site}' }, fields: { key: ['key'], name: ['name'] } }],
  keywords: /project|board|space|discover|execute/i,
}

/** The kinds of ticket a project has. */
export const ISSUE_TYPES_LIST: Need = {
  id: 'ticket-types',
  says: 'list a project\'s ticket types',
  kind: 'read',
  isList: true,
  inputs: { project: 'the project\'s key', site: 'the tracker site' },
  must: ['project'],
  fields: { name: { says: 'the type\'s name', isRequired: true }, id: { says: 'the type\'s id' } },
  seeds: [{ tool: 'getJiraProjectIssueTypesMetadata', args: { cloudId: '{site}', projectIdOrKey: '{project}' }, fields: { name: ['name'], id: ['id'] } }],
  keywords: /issue ?type|ticket ?type|metadata|project|discover|execute/i,
}

/** The fields one kind of ticket has, and which it requires. */
export const TYPE_FIELDS_LIST: Need = {
  id: 'ticket-type-fields',
  says: 'list the fields of a ticket type',
  kind: 'read',
  isList: true,
  inputs: { project: 'the project\'s key', typeId: 'the ticket type\'s id', requiredOnly: 'true for the required fields alone', site: 'the tracker site' },
  must: ['project', 'typeId'],
  fields: {
    id: { says: 'the field\'s id', isRequired: true },
    name: { says: 'the field\'s name' },
    isRequired: { says: 'whether a ticket must set it', kind: 'any' },
    hasDefault: { says: 'whether the tracker fills it when it is left out', kind: 'any' },
    defaultValue: { says: 'what the tracker fills in', kind: 'any' },
  },
  seeds: [
    {
      tool: 'getJiraIssueTypeMetaWithFields',
      args: { cloudId: '{site}', projectIdOrKey: '{project}', issueTypeId: '{typeId}', requiredFieldsOnly: '{requiredOnly}' },
      fields: { id: ['fieldId', 'key'], name: ['name'], isRequired: ['required'], hasDefault: ['hasDefaultValue'], defaultValue: ['defaultValue'] },
    },
  ],
  keywords: /field|metadata|issue ?type|discover|execute/i,
}

/** Every need godmode has of a tracker, for the audit. */
export const TRACKER_NEEDS: readonly Need[] = [
  TICKET_READ,
  TICKET_SEARCH,
  TICKET_TRANSITIONS,
  TICKET_MOVE,
  TICKET_COMMENT,
  TICKET_COMMENTS,
  TICKET_CREATE,
  ACCOUNT_READ,
  SITES_LIST,
  PROJECTS_LIST,
  ISSUE_TYPES_LIST,
  TYPE_FIELDS_LIST,
]
