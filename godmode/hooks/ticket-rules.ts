import { atom, read, update } from 'claude-code'
import type { EngineInterface, ToolSpec } from 'claude-code'

import type { GodmodeMode, SetupRun, SummaryBlock } from '../types'
import { jiraBoardData, plainError } from './jira'
import type { BoardData, FieldMeta } from './jira'
import { trackerKindOf } from './tickets'
import { claudeDirOf, conventionsDirOf, fingerprintOf, notePath, projectOf, readNote, STORAGE_MODES, writeSharedNote } from './storage'
import type { Answer, Project, StorageMode } from './storage'
import { askGodmode, showingBlock } from './ask-block'

/*
 * The ticket-filing rules (D74, D76, D79): the decisions godmode makes every time it files a
 * Jira ticket, as a fixed checklist kept as a plain conventions file, `ticket-filing.md`,
 * under the same headings. The project's written rules come first (the repo's and Jira's),
 * then the pattern in the team's latest tickets, then the person's answer, godmode's basic
 * template offered first. An item nothing settles is "?" and asked, never guessed. The
 * `ticket_rules` tool shows the person a short summary and saves only on their yes. Every
 * helper that takes `$` is a function declaration.
 */

// The same state as `register.tsx`'s atoms: `validate` reads a state source only from this file.
const isOn = atom({ plugin: 'godmode', key: 'isOn' } as const, false)
const mode = atom({ plugin: 'godmode', key: 'mode' } as const, 'coding' as GodmodeMode)
const setupRun = atom({ plugin: 'godmode', key: 'setupRun' } as const, { consented: [], written: [] } as SetupRun)

/** The rules file's name in the conventions folder. */
export const TICKET_RULES_FILE = 'ticket-filing.md'

/** The setup answer that records where the rules file is, so `update` knows a note without one. */
export const TICKET_RULES_KEY = 'ticketRules'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()

// ---------------------------------------------------------------------------
// Reading a ticket

type Sprint = { name: string; state?: string }

/** One ticket as the checklist reads it: its type, title, parent, fields by name, and sprints. */
export type TicketRow = { type: string; isSubtask: boolean; title: string; parentType?: string; hasParent: boolean; fields: Record<string, unknown>; sprints: Sprint[] }

/** The text of an Atlassian document (`{ type: 'doc', content }`), its text nodes joined. */
const documentText = (value: unknown): string =>
  isRecord(value) ? `${typeof value.text === 'string' ? value.text : ''}${Array.isArray(value.content) ? value.content.map(documentText).join(' ') : ''}` : ''

/** A field's value as text people read: an option's value, a name, a list of them; undefined when empty. */
export const valueText = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'string') return flat(value) === '' ? undefined : flat(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    const parts = value.flatMap(item => valueText(item) ?? [])
    return parts.length === 0 ? undefined : parts.join(', ')
  }
  if (!isRecord(value)) return undefined
  if (value.type === 'doc') return valueText(documentText(value))
  for (const key of ['value', 'name', 'displayName', 'key']) if (typeof value[key] === 'string') return valueText(value[key])
  return undefined
}

/** Sprints in a field's value: `{ name, state }` objects, or bare names; none for anything else. */
const sprintsIn = (value: unknown): Sprint[] => {
  const items = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  return items.flatMap(item => {
    if (typeof item === 'string' && item.trim() !== '') return [{ name: item.trim() }]
    if (!isRecord(item) || typeof item.name !== 'string') return []
    return [{ name: item.name, ...(typeof item.state === 'string' ? { state: item.state.toLowerCase() } : {}) }]
  })
}

/** Whether a value holds sprints with states, as Jira's sprint field does. */
const isSprintValue = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(item => isRecord(item) && typeof item.name === 'string' && typeof item.state === 'string')

/**
 * Custom fields a server maps under `customFields`: by label, each `{ id, value }` (the
 * "Atlassian MCP" server: `"Sprint": { "id": "customfield_10001", "value": [...] }`), by label
 * with the bare value, or as `{ name, value }` rows.
 */
const customFieldsIn = (value: unknown): Record<string, unknown> => {
  const unwrapped = (entry: unknown) => (isRecord(entry) && typeof entry.id === 'string' && entry.id.startsWith('customfield_') && 'value' in entry ? entry.value : entry)
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([label, entry]) => [label, unwrapped(entry)]))
  if (!Array.isArray(value)) return {}
  return Object.fromEntries(
    value.flatMap(row => {
      if (!isRecord(row)) return []
      const name = [row.name, row.label, row.key, row.id].find(part => typeof part === 'string')
      return typeof name === 'string' ? [[name, 'value' in row ? row.value : row]] : []
    }),
  )
}

/**
 * A ticket from a search row, in either server's shape: `fields` with `customfield_*` keys
 * (named from the field metadata), or with custom fields under `customFields` by label. The
 * sprint is the field named Sprint, or any field holding sprints with states.
 */
export const ticketRowOf = (issue: unknown, names: ReadonlyMap<string, string>): TicketRow | undefined => {
  if (!isRecord(issue)) return undefined
  const raw = isRecord(issue.fields) ? issue.fields : issue
  const fields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries({ ...raw, ...customFieldsIn(raw.customFields) })) {
    if (key !== 'customFields') fields[names.get(key) ?? key] = value
  }
  const type = isRecord(fields.issuetype) && typeof fields.issuetype.name === 'string' ? fields.issuetype.name : typeof fields.issuetype === 'string' ? fields.issuetype : undefined
  if (type === undefined) return undefined
  const sprintKey = Object.keys(fields).find(key => /^sprints?$/i.test(key)) ?? Object.keys(fields).find(key => isSprintValue(fields[key]))
  const sprints = sprintKey === undefined ? [] : sprintsIn(fields[sprintKey])
  if (sprintKey !== undefined) delete fields[sprintKey]
  const parent = isRecord(fields.parent) ? fields.parent : undefined
  const parentFields = parent !== undefined && isRecord(parent.fields) ? parent.fields : parent
  const parentType = parentFields !== undefined && isRecord(parentFields.issuetype) && typeof parentFields.issuetype.name === 'string' ? parentFields.issuetype.name : undefined
  return {
    type,
    isSubtask: isRecord(fields.issuetype) && fields.issuetype.subtask === true,
    title: typeof fields.summary === 'string' ? fields.summary : '',
    ...(parentType === undefined ? {} : { parentType }),
    hasParent: parent !== undefined,
    fields,
    sprints,
  }
}

// ---------------------------------------------------------------------------
// The checklist

/** The kinds of work godmode files, and the issue type names that usually mean each. */
const KINDS = [
  { key: 'bug', label: 'Bug', plural: 'Bugs', usual: 'Bug', pattern: /bug|defect|incident/i },
  { key: 'feature', label: 'Feature or change', plural: 'Features and changes', usual: 'Story', pattern: /story|feature|improvement|enhancement|change/i },
  { key: 'chore', label: 'Chore or maintenance', plural: 'Chores', usual: 'Task', pattern: /task|chore|maintenance|tech.?debt/i },
  { key: 'piece', label: 'Piece of a bigger item', plural: 'Pieces of a bigger item', usual: 'Sub-task', pattern: /sub-?task/i },
] as const

type Kind = (typeof KINDS)[number]['key']

/** The kind of work an issue type is; undefined for a type of none, which the checklist leaves out. */
const kindOf = (row: Pick<TicketRow, 'type' | 'isSubtask'>): Kind | undefined => {
  if (row.isSubtask || /sub-?task/i.test(row.type)) return 'piece'
  return KINDS.find(kind => kind.key !== 'piece' && kind.pattern.test(row.type))?.key
}

/**
 * One checklist line: its heading, the item, the answer ("?" when nothing settles it), its
 * source, the question that asks it, and `brief`, the same answer as a phrase for the short
 * summary the person confirms.
 */
export type ChecklistItem = { heading: string; item: string; answer: string; source?: string; question?: string; brief?: string }

/** Where an answer came from: the project's latest tickets, whoever filed them (D79). */
const sourceOf = (count: number) => `from ${count} ticket${count === 1 ? '' : 's'}`

type Count = { value: string; count: number }

const countsOf = (values: readonly string[]): Count[] => {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

/** The most common value when it holds for at least `share` of `total`; undefined otherwise. */
const settled = (values: readonly string[], total: number, share = 0.6) => {
  const [top] = countsOf(values)
  return top !== undefined && top.count >= Math.max(1, Math.ceil(total * share)) ? top : undefined
}

const placementOf = (sprints: readonly Sprint[]) => {
  const states = sprints.flatMap(sprint => sprint.state ?? [])
  if (states.includes('active')) return 'the active sprint'
  if (states.includes('future')) return 'the next sprint'
  if (sprints.length > 0 && states.length === 0) return 'a sprint'
  return sprints.length > 0 ? 'a sprint now closed' : 'the backlog'
}

/** A sprint name's pattern, its numbers as `<n>`: "Web - Cycle 7.2" is "Web - Cycle <n>.<n>". */
const sprintPattern = (name: string) => name.replace(/\d+/g, '<n>')

/** A title's prefix, its numbers as `<n>`: "P3 - Export fails" is "P<n> - ", "[Editor] x" is "[Editor] ". */
const titlePrefix = (title: string) => {
  const found = /^(\[[^\]]{1,24}\]\s*|[A-Za-z0-9]{1,10}\s*[-–:|]\s+)/.exec(title)?.[1]
  return found === undefined ? undefined : found.replace(/\d+/g, '<n>')
}

/** Headings in a description: markdown headings, bold lines, and short lines ending in a colon. */
const headingsOf = (value: unknown): string[] => {
  if (isRecord(value) && value.type === 'doc') {
    const found: string[] = []
    const walk = (node: unknown) => {
      if (!isRecord(node)) return
      if (node.type === 'heading') found.push(flat(documentText(node)))
      if (Array.isArray(node.content)) node.content.forEach(walk)
    }
    walk(value)
    return found.filter(text => text !== '')
  }
  if (typeof value !== 'string') return []
  return value
    .split('\n')
    .map(line => line.trim())
    .flatMap(line => {
      const heading = /^#{1,6}\s+(.+)$/.exec(line)?.[1] ?? /^\*\*(.{2,40})\*\*:?$/.exec(line)?.[1] ?? /^([A-Z][^.:]{1,38}):$/.exec(line)?.[1]
      return heading === undefined ? [] : [flat(heading.replace(/:$/, ''))]
    })
}

/** Text that reads as a template's placeholder. */
const PLACEHOLDER = /\{\{[^}]*\}\}|<[A-Za-z][A-Za-z ]{2,30}>|\[(?:describe|add|insert|enter|fill|your)[^\]]*\]|\bTODO\b|\bfill (?:this|in)\b|\bdelete this\b/i

/** The fields every ticket has, which say nothing about how a team files; the priority is read on purpose. */
const SYSTEM_FIELDS = new Set([
  'summary', 'status', 'issuetype', 'project', 'created', 'updated', 'reporter', 'creator', 'assignee', 'parent', 'labels', 'components', 'description',
  'key', 'id', 'self', 'webUrl', 'statuscategorychangedate', 'lastViewed', 'watches', 'votes', 'workratio', 'resolution', 'resolutiondate', 'issuelinks',
  'subtasks', 'attachment', 'comment', 'worklog', 'timetracking', 'progress', 'aggregateprogress', 'fixVersions', 'versions', 'environment', 'duedate',
  'security', 'timespent', 'timeestimate', 'timeoriginalestimate', 'aggregatetimespent', 'aggregatetimeestimate', 'aggregatetimeoriginalestimate', 'statusCategory', 'Rank',
  // The parent under its older names: the Parent line already says it, and its value is one ticket's own.
  'Epic Link', 'Parent Link',
])

/** The fields godmode always sets itself, which no rule needs to name. */
const GODMODE_SET: readonly string[] = ['summary', 'description', 'issuetype', 'project', 'reporter']

const fieldLabel = (name: string) => (name === 'priority' ? 'Priority' : name)

/**
 * A type's fields: required by Jira (with the usual value where tickets show one), set by
 * habit, or left holding template text; as the file's answer and as the summary's phrase.
 */
const fieldsOf = (rows: readonly TicketRow[], meta: readonly FieldMeta[]) => {
  const named = rows.map(row => row.fields)
  const required = meta.filter(field => field.isRequired && !field.hasDefault && !GODMODE_SET.includes(field.id)).map(field => field.name)
  const usual = (name: string) => settled(named.flatMap(fields => valueText(fields[name]) ?? []), rows.length)?.value
  const parts = required.map(name => `${name} (required by Jira${usual(name) === undefined ? '' : `, usually ${usual(name)}`})`)
  const briefs = required.map(name => (usual(name) === undefined ? `${name} required, asked each time` : `${name} ${usual(name)}`))
  const templates: string[] = []
  const candidates = [...new Set(named.flatMap(fields => Object.keys(fields)))].filter(name => !SYSTEM_FIELDS.has(name) && !required.includes(name))
  for (const name of candidates) {
    const texts = named.flatMap(fields => valueText(fields[name]) ?? [])
    const repeated = settled(texts, rows.length, 0.4)
    if (texts.some(text => PLACEHOLDER.test(text)) || (repeated !== undefined && repeated.value.length >= 40 && repeated.count >= 2)) {
      templates.push(name)
      continue
    }
    const habit = settled(texts, rows.length)
    if (habit === undefined || habit.value.length > 40) continue
    parts.push(`${fieldLabel(name)} = ${habit.value} (habit, ${habit.count} of ${rows.length})`)
    briefs.push(`${fieldLabel(name)} ${habit.value}`)
  }
  if (templates.length > 0) {
    parts.push(`fill or leave: ${templates.join(', ')} (template text)`)
    briefs.push(`${templates.join(', ')} to fill in`)
  }
  return { answer: parts.length === 0 ? 'none' : parts.join('; '), ...(briefs.length === 0 ? {} : { brief: briefs.join(', ') }) }
}

/** The issue type the tickets settle for a kind of work, and that type's own tickets. */
type Chosen = { type: string; rows: TicketRow[] }

/**
 * Where a type's new tickets go, with the naming pattern of the sprints they go in when one
 * shows ("Web - Cycle <n>.<n>"): a team's active and next sprints are often named apart, so
 * the pattern is read per type and placement, never across the board.
 */
const placementItems = (chosen: readonly Chosen[]): ChecklistItem[] =>
  chosen.map(({ type, rows }) => {
    const where = rows.map(row => placementOf(row.sprints))
    const top = settled(where, where.length)
    if (top === undefined) {
      return { heading: 'Placement', item: type, answer: `? (${countsOf(where).map(entry => `${entry.value} ${entry.count}`).join(', ')})`, question: `Where does a new ${type} go: the active sprint, the next sprint, or the backlog? Name the sprint if it follows a pattern.` }
    }
    const open = rows.filter(row => placementOf(row.sprints) === top.value).flatMap(row => row.sprints.filter(sprint => sprint.state !== 'closed'))
    const pattern = settled(open.map(sprint => sprintPattern(sprint.name)), open.length)
    const example = open.find(sprint => pattern !== undefined && sprintPattern(sprint.name) === pattern.value)?.name
    const named = pattern === undefined || example === undefined ? '' : `, named like "${pattern.value}" (e.g. "${example}")`
    const brief = `in ${top.value}${pattern === undefined || example === undefined ? '' : ` (named like "${pattern.value}")`}`
    return { heading: 'Placement', item: type, answer: `${top.value}${named}`, source: sourceOf(top.count), brief }
  })

/**
 * Whether a type's tickets have a parent, and of which type, read per type: a team's tasks may
 * always sit under an epic while its bugs never do. Which parent is the person's call each
 * time, unless the answer is none.
 */
const parentItems = (chosen: readonly Chosen[]): ChecklistItem[] =>
  chosen.map(({ type, rows }): ChecklistItem => {
    const withParent = rows.filter(row => row.hasParent)
    const parentType = countsOf(withParent.flatMap(row => row.parentType ?? []))[0]?.value ?? 'parent'
    const article = /^[aeiou]/i.test(parentType) ? 'an' : 'a'
    const source = sourceOf(rows.length)
    if (withParent.length >= Math.ceil(rows.length * 0.9)) return { heading: 'Parent', item: type, answer: `${article} ${parentType}; ask the person which one each time`, source, brief: `under ${article} ${parentType} you pick` }
    if (withParent.length === 0) return { heading: 'Parent', item: type, answer: 'none', source, brief: 'no parent' }
    return { heading: 'Parent', item: type, answer: `sometimes ${article} ${parentType} (${withParent.length} of ${rows.length}); ask the person each time`, source, brief: `sometimes under ${article} ${parentType}` }
  })

/** A type's title prefix and description template, when its tickets show one. */
const writingItems = (chosen: readonly Chosen[]): ChecklistItem[] => [
  ...chosen.map(({ type, rows }): ChecklistItem => {
    const prefix = settled(rows.flatMap(row => titlePrefix(row.title) ?? []), rows.length)
    if (prefix !== undefined) return { heading: 'Title', item: type, answer: `starts "${prefix.value}"`, source: sourceOf(prefix.count), brief: `title starts "${prefix.value}"` }
    return rows.length >= 3
      ? { heading: 'Title', item: type, answer: 'no fixed prefix', source: sourceOf(rows.length) }
      : { heading: 'Title', item: type, answer: '?', question: `Does a ${type} title follow a pattern, like a "P3 - " prefix?` }
  }),
  ...chosen.map(({ type, rows }): ChecklistItem => {
    const fields = [...new Set(rows.flatMap(row => Object.keys(row.fields)))].filter(name => /description/i.test(name))
    const found = fields.flatMap(name => {
      const headings = rows.map(row => new Set(headingsOf(row.fields[name])))
      const common = [...new Set(headings.flatMap(set => [...set]))].filter(heading => headings.filter(set => set.has(heading)).length >= Math.ceil(rows.length * 0.6))
      return common.length === 0 ? [] : [{ name: name === 'description' ? 'Description' : name, common }]
    })
    if (found.length > 0) {
      return {
        heading: 'Description',
        item: type,
        answer: found.map(entry => `${entry.name}: ${entry.common.join(', ')}`).join('; '),
        source: sourceOf(rows.length),
        brief: found.map(entry => `${entry.name.toLowerCase()} with ${entry.common.join(' / ')}`).join(', '),
      }
    }
    return rows.length >= 3
      ? { heading: 'Description', item: type, answer: 'free text', source: sourceOf(rows.length) }
      : { heading: 'Description', item: type, answer: '?', question: `Does a ${type} description follow a template, and which headings?` }
  }),
]

/** Labels and components, only when the tickets actually use them. */
const tagItems = (rows: readonly TicketRow[]): ChecklistItem[] =>
  (['labels', 'components'] as const).flatMap(key => {
    const used = rows.filter(row => valueText(row.fields[key]) !== undefined)
    if (used.length === 0 || used.length < Math.ceil(rows.length * 0.3)) return []
    const values = countsOf(used.flatMap(row => (valueText(row.fields[key]) ?? '').split(', '))).slice(0, 4).map(entry => entry.value)
    return [{ heading: 'Labels and components', item: key === 'labels' ? 'Labels' : 'Components', answer: values.join(', '), source: sourceOf(used.length) }]
  })

const ASSIGNEE: ChecklistItem = { heading: 'Assignee', item: 'Assignee', answer: 'you, unless you say otherwise', source: 'godmode\'s default' }

/**
 * The checklist (D76, D79): the decisions godmode makes each time it files a Jira ticket, each
 * answered from the project's latest tickets, whoever filed them, each with its source; an item
 * nothing settles is "?". Counts of issue types across the board are never part of it.
 */
export const checklistOf = (data: Pick<BoardData, 'team' | 'typeFields'>): ChecklistItem[] => {
  const names = new Map<string, string>()
  for (const meta of Object.values(data.typeFields)) for (const field of meta) names.set(field.id, field.name)
  const rows = data.team.flatMap(issue => ticketRowOf(issue, names) ?? [])
  const chosen: Chosen[] = []
  const types = KINDS.map((kind): ChecklistItem => {
    const matching = rows.filter(row => kindOf(row) === kind.key)
    const top = countsOf(matching.map(row => row.type))[0]
    if (top === undefined) return { heading: 'Issue type', item: kind.label, answer: '?', question: `Which issue type does a ${kind.label.toLowerCase()} get?` }
    if (!chosen.some(entry => entry.type === top.value)) chosen.push({ type: top.value, rows: matching.filter(row => row.type === top.value) })
    return { heading: 'Issue type', item: kind.label, answer: top.value, source: sourceOf(top.count) }
  })
  return [
    ...types,
    ...placementItems(chosen),
    ...parentItems(chosen),
    ASSIGNEE,
    ...chosen.map(({ type, rows: typed }): ChecklistItem => ({ heading: 'Fields', item: type, ...fieldsOf(typed, data.typeFields[type] ?? []), source: sourceOf(typed.length) })),
    ...writingItems(chosen),
    ...tagItems(rows),
  ]
}

/** At least this many tickets, with at least one kind of work settled, make a pattern worth showing. */
const PATTERN_MIN = 3

/** Whether the tickets show a pattern clear enough to confirm, rather than ask how to file. */
const isClearPattern = (items: readonly ChecklistItem[], tickets: number) => tickets >= PATTERN_MIN && items.some(item => item.heading === 'Issue type' && item.answer !== '?')

const BASIC_SOURCE = 'godmode\'s basic template'

/**
 * godmode's basic ticket template (D79), for a project with no written rules and no clear
 * pattern: the project's own issue type for each kind of work where it has one, the backlog,
 * no parent unless named, only the fields Jira requires, and a short title and a description
 * of what, why and how to tell it is done.
 */
export const basicChecklist = (types: readonly string[]): ChecklistItem[] => [
  ...KINDS.map((kind): ChecklistItem => {
    const own = types.find(type => (kind.key === 'piece' ? /sub-?task/i.test(type) : kind.pattern.test(type) && !/sub-?task/i.test(type)))
    return { heading: 'Issue type', item: kind.label, answer: own ?? kind.usual, source: own === undefined ? 'Jira\'s usual name' : 'the project\'s issue types' }
  }),
  { heading: 'Placement', item: 'Placement', answer: 'the backlog', source: BASIC_SOURCE },
  { heading: 'Parent', item: 'Parent', answer: 'none, unless you name one', source: BASIC_SOURCE },
  ASSIGNEE,
  { heading: 'Fields', item: 'Fields', answer: 'only what Jira requires; ask the person for each required value', source: BASIC_SOURCE },
  { heading: 'Title', item: 'Title', answer: 'short and specific, no prefix', source: BASIC_SOURCE },
  { heading: 'Description', item: 'Description', answer: 'What, Why, Acceptance criteria (a checklist)', source: BASIC_SOURCE },
]

/** One checklist line, as saved: "item: answer (source)". */
export const checklistLine = (item: ChecklistItem) => `- ${item.item}: ${item.answer}${item.source === undefined ? '' : ` (${item.source})`}`

const isOpenItem = (item: ChecklistItem) => item.answer.startsWith('?')

const pluralOf = (label: string) => KINDS.find(kind => kind.label === label)?.plural ?? label

/**
 * The checklist as the person confirms it (D79): a few plain sentences, one per issue type with
 * what goes with it, then the other items, then what is asked next. The full checklist goes in
 * the rules file, which the last line names.
 */
export const summaryLinesOf = (items: readonly ChecklistItem[], intro: string, path: string) => {
  const kinds = new Map<string, string[]>()
  for (const item of items) if (item.heading === 'Issue type' && !isOpenItem(item)) kinds.set(item.answer, [...(kinds.get(item.answer) ?? []), pluralOf(item.item)])
  const briefsOf = (type: string) => items.flatMap(item => (item.item === type && item.heading !== 'Issue type' && item.brief !== undefined ? [item.brief] : []))
  const hasBriefs = [...kinds.keys()].some(type => briefsOf(type).length > 0)
  const typeLines = hasBriefs
    ? [...kinds].map(([type, plurals]) => [`${plurals.join(' and ')}: ${type}`, ...briefsOf(type)].join(', '))
    : kinds.size === 0
      ? []
      : [`Issue types: ${[...kinds].map(([type, plurals]) => `${type} for ${plurals.join(' and ').toLowerCase()}`).join(', ')}`]
  const others = items.filter(item => item.heading !== 'Issue type' && !kinds.has(item.item) && !isOpenItem(item)).map(item => `${item.item}: ${item.answer}`)
  const open = items.filter(isOpenItem).map(item => (item.item === item.heading ? item.heading.toLowerCase() : `${item.heading.toLowerCase()} for ${item.heading === 'Issue type' ? item.item.toLowerCase() : item.item}`))
  return [
    intro,
    ...[...typeLines, ...others].map(line => `${line}.`),
    ...(open.length === 0 ? [] : [`Asked next: ${open.join('; ')}.`]),
    `Every detail goes in ${path}.`,
  ]
}

/** The rules file, under the checklist's headings, so a hand edit is easy and the PM reads it the same way. */
export const checklistFile = (items: readonly ChecklistItem[], project: string, how: string) => {
  const headings = [...new Set(items.map(item => item.heading))]
  return [
    '# Ticket filing',
    '',
    `How godmode files a ticket in Jira project ${project}: ${how}. Edit any line. "?" means ask the person.`,
    '',
    ...headings.flatMap(heading => [`## ${heading}`, '', ...items.filter(item => item.heading === heading).map(checklistLine), '']),
    '## When nothing fits',
    '',
    '- Ask the person how to file the ticket, then add the rule (`ticket_rules`).',
    '',
  ].join('\n')
}

/** The checklist when the person answers it themselves, under the same headings. */
const EXPLAINED: readonly ChecklistItem[] = [
  ...KINDS.map(kind => ({ heading: 'Issue type', item: kind.label, answer: '?', question: `Which issue type does a ${kind.label.toLowerCase()} get?` })),
  { heading: 'Placement', item: 'Placement', answer: '?', question: 'Where does each new ticket go: the active sprint, the next sprint, or the backlog? Name the sprint if it follows a pattern.' },
  { heading: 'Parent', item: 'Parent', answer: '?', question: 'Does a new ticket need a parent (an epic or a story), and how is it chosen?' },
  { heading: 'Fields', item: 'Fields', answer: '?', question: 'Which fields does each type need, with which usual values (a team, a priority, a flag)?' },
  { heading: 'Title', item: 'Title', answer: '?', question: 'Does a title follow a pattern, like a "P3 - " prefix on bugs?' },
  { heading: 'Description', item: 'Description', answer: '?', question: 'Does a description follow a template, and which headings?' },
  { heading: 'Labels and components', item: 'Labels and components', answer: '?', question: 'Which labels or components does a ticket get, if any?' },
]

// ---------------------------------------------------------------------------
// Written conventions (D79): the project's own word comes before any pattern

/** A written source of ticket-filing rules: where it is, and its text. */
export type Written = { where: string; text: string }

/** Files that may hold a section on filing tickets; only that section is read. */
const SECTION_FILES: readonly string[] = ['CONTRIBUTING.md', '.github/CONTRIBUTING.md', 'docs/CONTRIBUTING.md', 'AGENTS.md', 'CLAUDE.md']

/** Folders of issue templates, every file of which is a written rule. */
const TEMPLATE_DIRS: readonly string[] = ['.github/ISSUE_TEMPLATE', '.gitlab/issue_templates']

/** Folders whose files are read when their name is about filing tickets. */
const DOC_DIRS: readonly string[] = ['docs', 'doc', 'docs/conventions', 'docs/process', '.github']

const FILING_NAME = /ticket|jira|filing|issue[-_ ]?template/i

/** A heading about filing tickets; a bare "issues" (known issues, troubleshooting) is left out. */
const FILING_HEADING = /\b(tickets?|jira|issue tracker|issue templates?|filing|bug reports?)\b/i

/** godmode's own files, which are never the project's written rules. */
const GODMODE_FILES: readonly string[] = [TICKET_RULES_FILE, 'ticket-template.md', 'project-rules.md']

/** The most text kept from one source, and the most sources: enough to state rules, never a whole document. */
const WRITTEN_CAP = 3_000
const WRITTEN_MAX = 6

/** The section under a heading about filing tickets, down to the next heading of its level or higher; undefined when none. */
export const filingSectionIn = (text: string) => {
  const lines = text.split('\n')
  const start = lines.findIndex(line => /^#{1,4}\s/.test(line) && FILING_HEADING.test(line))
  if (start === -1) return undefined
  const level = /^(#+)/.exec(lines[start] ?? '')?.[1]?.length ?? 1
  const end = lines.findIndex((line, index) => index > start && new RegExp(`^#{1,${level}}\\s`).test(line))
  return lines.slice(start, end === -1 ? undefined : end).join('\n').trim()
}

/** A description template Jira holds for an issue type, as its field's default value. */
const jiraTemplatesIn = (typeFields: Readonly<Record<string, FieldMeta[]>>): Written[] =>
  Object.entries(typeFields).flatMap(([type, meta]) => {
    const field = meta.find(entry => entry.id === 'description')
    const text = field?.defaultValue === undefined ? undefined : typeof field.defaultValue === 'string' ? field.defaultValue.trim() : headingsOf(field.defaultValue).map(heading => `## ${heading}`).join('\n')
    return text === undefined || text === '' ? [] : [{ where: `Jira's description template for ${type}`, text }]
  })

/** The written ticket-filing rules the repo and Jira hold (D79): issue templates, filing docs, a filing section of a conventions file, Jira's description templates. */
async function writtenRulesOf($: EngineInterface, place: Place, typeFields: Readonly<Record<string, FieldMeta[]>>): Promise<Written[]> {
  const root = place.project.root
  const found: Written[] = []
  const read = async (relative: string) => (await $.fs.read(`${root}/${relative}`).catch(() => undefined))?.trim()
  const isGodmodes = (relative: string) => GODMODE_FILES.some(name => relative.endsWith(`/${name}`) || relative === name)
  for (const dir of TEMPLATE_DIRS) {
    const entries = await $.fs.list(`${root}/${dir}`).catch(() => [])
    for (const entry of entries.filter(file => file.kind === 'file' && /\.(md|ya?ml)$/i.test(file.name))) {
      const text = await read(`${dir}/${entry.name}`)
      if (text !== undefined && text !== '') found.push({ where: `${dir}/${entry.name}`, text })
    }
  }
  for (const dir of DOC_DIRS) {
    const entries = await $.fs.list(`${root}/${dir}`).catch(() => [])
    for (const entry of entries.filter(file => file.kind === 'file' && /\.md$/i.test(file.name) && FILING_NAME.test(file.name))) {
      const relative = `${dir}/${entry.name}`
      if (isGodmodes(relative) || found.some(written => written.where === relative)) continue
      const text = await read(relative)
      if (text !== undefined && text !== '') found.push({ where: relative, text })
    }
  }
  for (const file of SECTION_FILES) {
    const text = await read(file)
    const section = text === undefined ? undefined : filingSectionIn(text)
    if (section !== undefined && section !== '') found.push({ where: `${file} ("${flat(section.split('\n')[0] ?? '').replace(/^#+\s*/, '')}")`, text: section })
  }
  found.push(...jiraTemplatesIn(typeFields))
  return found.slice(0, WRITTEN_MAX).map(written => ({ ...written, text: written.text.length > WRITTEN_CAP ? `${written.text.slice(0, WRITTEN_CAP)}\n[cut]` : written.text }))
}

const HEADINGS_LINE = '## Issue type, ## Placement, ## Parent, ## Assignee, ## Fields, ## Title, ## Description, ## Labels and components'

/** The written rules handed to the model to turn into the rules file; the tickets' pattern only fills what they leave open. */
const writtenToModel = (project: string, written: readonly Written[], pattern: string | undefined) =>
  [
    `Written ticket-filing rules were found for ${project}. They are the project's own word, so they win over any pattern in the tickets:`,
    ...written.map(entry => `- ${entry.where}`),
    `Write ticket-filing.md from them, one line per item under these headings: ${HEADINGS_LINE}. Keep their wording where it is a rule. Mark "?" what they leave open${pattern === undefined ? '' : '; the pattern read from the team\'s latest tickets, below, may fill such a gap, and its line then says "(from the team\'s tickets)"'}.`,
    'Then call ticket_rules with `rules` (the whole file), `summary` (a few plain sentences, one per line: one per kind of ticket with its issue type, where it goes and what it needs, then anything else) and `source` (where the rules came from, in a short phrase). godmode shows the person the summary and saves on their yes.',
    ...written.flatMap(entry => ['', `--- ${entry.where}`, entry.text]),
    ...(pattern === undefined ? [] : ['', '--- The pattern in the team\'s latest tickets (fills gaps only)', pattern]),
  ].join('\n')

// ---------------------------------------------------------------------------
// The tool

/** The `ticket_rules` tool: read, learn or change how tickets are filed in the project's Jira. */
export const TICKET_RULES_TOOL: ToolSpec & { name: 'ticket_rules' } = {
  name: 'ticket_rules',
  description:
    'The project\'s Jira ticket-filing rules (ticket-filing.md), a checklist: issue type per kind of work, placement, parent, assignee, fields, title, description, labels and components. With no arguments while coding: answers the rules as they stand; read them before every ticket_create on Jira, and ask the person for any "?" item. With no arguments in setup or in /godmode setup: learns the rules, in this order: written rules in the repo or in Jira; else the pattern in the team\'s latest tickets, which the person confirms; else it asks the person, offering godmode\'s basic ticket template first. With `rules` (the whole file, same headings), `summary` (plain sentences for the person) and `source`: shows the summary to the person and saves the rules on their yes. Use it when the person gives a new filing rule ("from now on bugs go in the next sprint"): read the rules, change that line, call it with the whole file.',
  inputSchema: {
    type: 'object',
    properties: {
      rules: { type: 'string', description: 'The whole rules file, under the checklist headings.' },
      summary: { type: 'string', description: 'The rules in a few plain sentences, one per line, shown to the person instead of the file.' },
      source: { type: 'string', description: 'Where the rules came from, in a short phrase (a file, Jira\'s templates, the person\'s words).' },
    },
  },
  isDeferred: false,
}

type Place = { project: Project; dir: string; answers: Readonly<Record<string, Answer>>; isSetup: boolean }

/** Where the rules go and the answers that reach Jira: the setup run's in setup mode, the note's otherwise. */
async function placeOf($: EngineInterface, current: GodmodeMode): Promise<Place | string> {
  const project = await projectOf($)
  const claudeDir = await claudeDirOf($)
  if (current === 'setup') {
    const answers = (await read($, setupRun)).answers ?? {}
    const storage = answers.storage
    if (!STORAGE_MODES.includes(storage as StorageMode)) return 'Run setup_questionnaire first: the storage answer says where the rules go.'
    const dir = conventionsDirOf(project, storage as StorageMode, claudeDir)
    return dir === undefined ? 'No home folder to keep the rules outside the repo.' : { project, dir, answers, isSetup: true }
  }
  const found = await readNote($, project)
  if (found.status !== 'found') return 'godmode is not set up in this project yet, so it has no ticket rules.'
  const dir = conventionsDirOf(project, found.shared.storage, claudeDir)
  if (dir === undefined) return 'No home folder holds this project\'s conventions.'
  return { project, dir, answers: { ...found.shared.answers, ...(found.personal?.answers ?? {}) }, isSetup: false }
}

/** The rules file's path as the person reads it. */
const rulesPathOf = (place: Place) => notePath(place.project, `${place.dir}/${TICKET_RULES_FILE}`)

/** Asks one question, on one line; undefined when nobody could answer. */
async function ask($: EngineInterface, question: string, options: string[], header: string): Promise<string | undefined> {
  try {
    return await askGodmode($, question, { options, header })
  } catch {
    return undefined
  }
}

const DETAIL_LINE = /^Every detail goes in (.+?)\.?$/

/**
 * Ticket rules as a shown summary (D81): each sentence a line of its own, "Asked next" marked
 * open, and the file named in the last sentence as where the detail is.
 */
export const ticketBlockOf = (title: string, lines: readonly string[]): Omit<SummaryBlock, 'shownIn'> => {
  const kept = lines.map(line => line.trimEnd()).filter(line => line.trim() !== '')
  const detail = kept.map(line => DETAIL_LINE.exec(line)?.[1]).find(path => path !== undefined)
  const [intro, ...rest] = kept
  const rows = rest.filter(line => !DETAIL_LINE.test(line)).map(line => ({ area: '', text: line, ...(line.startsWith('Asked next:') ? { isOpen: true } : {}) }))
  return {
    title,
    sections: [{ ...(intro === undefined ? {} : { heading: intro }), rows }],
    ...(detail === undefined ? {} : { detail }),
    lines: [...kept],
  }
}

const NOBODY = 'godmode could not ask the person (a headless run, or the question was dismissed). Nothing was saved. Ask them the ticket-filing checklist in plain words, then call ticket_rules with `rules`.'

/** Records the rules' place in the setup run, or in the note with the conventions it fingerprints. */
async function recordRules($: EngineInterface, place: Place, value: string, path?: string): Promise<string | undefined> {
  if (place.isSetup) {
    await update($, setupRun, run => ({
      ...run,
      answers: { ...(run.answers ?? {}), [TICKET_RULES_KEY]: value },
      written: path === undefined ? run.written : [...run.written.filter(entry => entry.path !== path), { template: TICKET_RULES_FILE, path }],
    }))
    return undefined
  }
  const found = await readNote($, place.project)
  if (found.status !== 'found') return 'the setup note could not be read, so it was not recorded there. Run `/godmode audit`.'
  const print = path === undefined ? undefined : await fingerprintOf($, place.project, value)
  const kept = found.shared.conventions.filter(file => file.path !== value)
  const conventions = [...kept, ...(print === undefined ? [] : [{ path: value, fingerprint: print }])]
  await writeSharedNote($, found.dir, { ...found.shared, answers: { ...found.shared.answers, [TICKET_RULES_KEY]: value }, conventions })
  return undefined
}

/** Writes the rules file and records it: in the setup run, or straight into the note's conventions with a new fingerprint. */
async function writeRules($: EngineInterface, place: Place, rules: string): Promise<string> {
  const path = `${place.dir}/${TICKET_RULES_FILE}`
  const relative = notePath(place.project, path)
  await $.fs.write(path, `${rules.trim()}\n`)
  const problem = await recordRules($, place, relative, path)
  if (problem !== undefined) return `Saved ${relative}, but ${problem}`
  return place.isSetup ? `Saved ${relative}. setup_finish adds it to the conventions the loop follows.` : `Saved ${relative}, and it is among the conventions the loop follows. Follow it from the next ticket on.`
}

/** The answer that records a project the person files tickets in with no rules. */
export const NO_TICKET_RULES = 'none'

/** The person keeps no filing rules: recorded, so neither setup nor an update asks again. */
async function keepNoRules($: EngineInterface, place: Place): Promise<string> {
  const problem = await recordRules($, place, NO_TICKET_RULES)
  return `The person keeps no ticket-filing rules${problem === undefined ? '' : `, but ${problem}`}. godmode files with the setup's default issue type and asks the person where a ticket goes when it is not clear.`
}

const SAVE = 'Save'
const CORRECT = 'Correct it'

const toModel = (said: string, draft: string) =>
  [
    'The person corrected the ticket rules, in their words:',
    `"${said.trim()}"`,
    'Rewrite the rules below with their corrections (theirs win; keep what they did not correct; an item still unknown stays "?"), then call ticket_rules with `rules` holding the whole file and `summary` in a few plain sentences; godmode shows the summary to them and saves on their yes.',
    '',
    draft,
  ].join('\n')

/** Shows the rules (their summary when there is one) and saves them on the person's yes; a correction goes back to the model. */
async function saveRules($: EngineInterface, place: Place, rules: string, summary?: readonly string[]): Promise<string> {
  const shown = summary === undefined || summary.length === 0 ? ['The ticket rules to save:', ...rules.split('\n')] : summary
  const { answer, said } = await showingBlock($, ticketBlockOf('Ticket rules to save', shown), async () => {
    const answer = await ask($, 'Save these ticket rules?', [SAVE, CORRECT], 'Ticket rules')
    if (answer !== CORRECT) return { answer }
    return { answer, said: await ask($, 'What should change? Type it under Other.', ['Save them as they are', 'Not yet'], 'Ticket rules') }
  })
  if (answer === undefined) return NOBODY
  if (answer === SAVE) return writeRules($, place, rules)
  if (answer === CORRECT) {
    if (said === undefined) return NOBODY
    if (said === 'Save them as they are') return writeRules($, place, rules)
    if (said === 'Not yet') return 'The person did not save these rules. Ask what to change, then call ticket_rules with the new `rules`.'
    return toModel(said, rules)
  }
  return toModel(answer, rules)
}

const ASK_EACH_TIME = 'Ask me each time'
const LEAVE_OUT = 'Leave it out'

/** Asks each item with a question in turn: the person types the answer, or picks "ask me each time" or "leave it out". Undefined when nobody could answer. */
async function askItems($: EngineInterface, items: readonly ChecklistItem[]): Promise<ChecklistItem[] | undefined> {
  const answered: ChecklistItem[] = []
  for (const item of items) {
    const { question, ...rest } = item
    if (question === undefined) {
      answered.push(rest)
      continue
    }
    const said = await ask($, `${question} Type it under Other.`, [ASK_EACH_TIME, LEAVE_OUT], 'Ticket rules')
    if (said === undefined) return undefined
    if (said === LEAVE_OUT) continue
    answered.push({ ...rest, answer: said === ASK_EACH_TIME ? 'ask the person each time' : flat(said), source: 'your answer' })
  }
  return answered
}

/** The person answers the checklist themselves, item by item; resolves the tool's answer. */
async function explain($: EngineInterface, place: Place, project: string): Promise<string> {
  const items = await askItems($, EXPLAINED)
  if (items === undefined) return NOBODY
  if (items.length === 0) return 'The person left every item out: nothing was saved. `/godmode setup` with topic `tickets` asks again.'
  return saveRules($, place, checklistFile(items, project, 'the person answered the checklist'), summaryLinesOf(items, `Ticket rules for ${project}, from your answers:`, rulesPathOf(place)))
}

/** godmode's basic template, shown as a summary and saved on the person's yes. */
async function useBasic($: EngineInterface, place: Place, project: string, types: readonly string[]): Promise<string> {
  const items = basicChecklist(types)
  return saveRules($, place, checklistFile(items, project, BASIC_SOURCE), summaryLinesOf(items, `godmode's basic ticket template for ${project}:`, rulesPathOf(place)))
}

const BASIC = 'Use a basic ticket template'
const DESCRIBE = 'Describe it'
const TRY_AGAIN = 'Try the scan again'
const NO_RULES = 'No rules: file freely'
const ITEM_BY_ITEM = 'Answer item by item'

/** The person describes how tickets are filed, in their own words; the model writes the rules from them. */
async function describe($: EngineInterface, place: Place, project: string, types: readonly string[]): Promise<string> {
  const said = await ask($, `Describe how tickets are filed in ${project}: issue types, where they go, required fields, title and description. Type it under Other.`, [BASIC, ITEM_BY_ITEM], 'Ticket rules')
  if (said === undefined) return NOBODY
  if (said === BASIC) return useBasic($, place, project, types)
  if (said === ITEM_BY_ITEM) return explain($, place, project)
  return toModel(said, checklistFile(basicChecklist(types), project, `the person's description, over ${BASIC_SOURCE}`))
}

/**
 * Nothing written and no clear pattern (D79): says why in one plain sentence, and asks how to
 * file, godmode's basic template first; another scan is offered once when the scan failed.
 */
async function askHowToFile($: EngineInterface, place: Place, project: string, why: string, types: readonly string[], retry?: () => Promise<string>): Promise<string> {
  const options = [BASIC, DESCRIBE, ...(retry === undefined ? [] : [TRY_AGAIN]), NO_RULES]
  // The reason is cut, never the question: a dialog shows a long text cut off.
  const reason = why.length > 150 ? `${why.slice(0, 147)}...` : why
  const answer = await ask($, `${reason.replace(/\.$/, '')}. How should godmode file tickets in ${project}?`, options, 'Ticket rules')
  if (answer === undefined) return NOBODY
  if (answer === TRY_AGAIN && retry !== undefined) return retry()
  if (answer === NO_RULES) return keepNoRules($, place)
  if (answer === DESCRIBE) return describe($, place, project, types)
  if (answer === BASIC) return useBasic($, place, project, types)
  return toModel(answer, checklistFile(basicChecklist(types), project, `the person's words, over ${BASIC_SOURCE}`))
}

/** The tickets' pattern, as a short summary the person confirms; then each "?" item is asked, and the rules saved. */
async function confirmPattern($: EngineInterface, place: Place, data: BoardData, items: readonly ChecklistItem[]): Promise<string> {
  const how = `read from the team's latest ${data.team.length} tickets`
  const found = ticketBlockOf(`How tickets are filed in ${data.project}`, summaryLinesOf(items, `How tickets are filed in ${data.project}, ${how}:`, rulesPathOf(place)))
  const { seen, fixes } = await showingBlock($, found, async () => {
    const seen = await ask($, `Is this how tickets are filed in ${data.project}? Items "asked next" come right after.`, ['Yes', CORRECT, BASIC], 'Ticket rules')
    if (seen !== CORRECT) return { seen }
    return { seen, fixes: await ask($, 'What should change? Type it under Other.', ['Keep it as it is', ITEM_BY_ITEM], 'Ticket rules') }
  })
  if (seen === undefined) return NOBODY
  const draft = checklistFile(items, data.project, `${how}, then confirmed by the person`)
  if (seen === BASIC) return useBasic($, place, data.project, data.types)
  if (seen === CORRECT) {
    if (fixes === undefined) return NOBODY
    if (fixes === ITEM_BY_ITEM) return explain($, place, data.project)
    if (fixes !== 'Keep it as it is') return toModel(fixes, draft)
  } else if (seen !== 'Yes') return toModel(seen, draft)
  const answered = await askItems($, items)
  if (answered === undefined) return NOBODY
  return writeRules($, place, checklistFile(answered, data.project, `${how}, then confirmed by the person`))
}

/**
 * Learns the ticket-filing rules (D79), the project's own word first: the written rules in the
 * repo and in Jira, handed to the model to write up; else the pattern in the team's latest
 * tickets, confirmed as a short summary; else the person is asked, godmode's basic template
 * first.
 */
async function learnRules($: EngineInterface, place: Place, tries = 1): Promise<string> {
  const project = typeof place.answers.jiraProject === 'string' ? place.answers.jiraProject : 'the project'
  const data = await jiraBoardData($, place.answers)
  const written = await writtenRulesOf($, place, typeof data === 'string' ? {} : data.typeFields)
  const items = typeof data === 'string' ? [] : checklistOf(data)
  if (written.length > 0) return writtenToModel(typeof data === 'string' ? project : data.project, written, items.length === 0 ? undefined : checklistFile(items, project, 'the pattern in the team\'s latest tickets'))
  if (typeof data === 'string') return askHowToFile($, place, project, plainError(data), [], tries < 2 ? () => learnRules($, place, tries + 1) : undefined)
  if (data.team.length === 0) return askHowToFile($, place, data.project, `${data.project} has no tickets yet and no written rules`, data.types)
  if (!isClearPattern(items, data.team.length)) return askHowToFile($, place, data.project, `godmode found no written rules and no clear pattern in ${data.project}'s ${data.team.length} latest tickets`, data.types)
  return confirmPattern($, place, data, items)
}

const linesOf = (text: string) => text.split('\n').map(line => line.trim()).filter(line => line !== '')

/** Serves `ticket_rules` (D74, D76, D79): the main thread in any mode, the setup agent in setup mode. */
export async function serveTicketRules($: EngineInterface, e: { agentId?: string } & Record<string, unknown>) {
  if ((await read($, isOn)) !== true) return { deny: 'godmode is off, so it keeps no ticket rules. The person switches it on with `/godmode`.' }
  const current = await read($, mode)
  if (e.agentId !== undefined && current !== 'setup') return { deny: 'Only the PM changes the ticket rules. Report the rule you need to the PM. Nothing was saved.' }
  const place = await placeOf($, current)
  if (typeof place === 'string') return { deny: place }
  if (trackerKindOf(String(place.answers.tracker ?? '')) !== 'jira') return { deny: 'Ticket rules are for a Jira tracker; this project files tickets elsewhere.' }
  const rules = typeof e.rules === 'string' ? e.rules.trim() : ''
  if (rules !== '') {
    const summary = typeof e.summary === 'string' ? linesOf(e.summary) : []
    const source = typeof e.source === 'string' && e.source.trim() !== '' ? e.source.trim() : undefined
    const shown = summary.length === 0 ? undefined : [source === undefined ? 'The ticket rules:' : `The ticket rules, from ${source}:`, ...summary, `Every detail goes in ${rulesPathOf(place)}.`]
    return { result: await saveRules($, place, rules, shown) }
  }
  if (current === 'coding') {
    const text = await $.fs.read(`${place.dir}/${TICKET_RULES_FILE}`).catch(() => undefined)
    if (text !== undefined) return { result: `The ticket-filing rules (${TICKET_RULES_FILE}):\n\n${text}` }
    const none = place.answers[TICKET_RULES_KEY] === NO_TICKET_RULES
    return {
      result: none
        ? 'The person keeps no ticket-filing rules: file with the setup\'s default issue type, and ask the person where a ticket goes when it is not clear.'
        : 'This project has no ticket rules yet: file with the setup\'s default issue type, and ask the person where a ticket goes when it is not clear. `/godmode setup` with topic `tickets` learns the rules.',
    }
  }
  return { result: await learnRules($, place) }
}
