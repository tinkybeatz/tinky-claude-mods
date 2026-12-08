import type { EngineInterface, ToolInfo } from 'claude-code'

/*
 * Learned rules (D83): godmode's rules about the project's tools are strict, and godmode
 * writes them itself. A need ("read one ticket") says what godmode wants, in no tool's
 * words. A rule says how the tools connected here meet it: which server, which tool, which
 * arguments, and where each field sits in the answer. godmode learns a rule by trying real
 * read-only calls (the hints it ships first, then a model reading whatever is connected),
 * checks it on the real answer, and only then saves it, one file per need. The code applies
 * a saved rule as it is. When the world stops matching it (the tool is gone, the answer
 * moved), godmode learns it again once, says so in one line, and keeps the old rule when it
 * cannot. Nothing here knows a tracker's name. Every helper that takes `$` is a function
 * declaration.
 */

/** What a need is given: the ticket's key, the site, a query. */
export type Inputs = Readonly<Record<string, unknown>>

/** The fields read from one answer or one row, by the need's field names. */
export type Found = Readonly<Record<string, unknown>>

/** One field a need reads: what it is, for the model, and whether an answer without it is no answer. */
export type FieldSpec = { says: string; isRequired?: boolean; kind?: 'text' | 'any' }

/**
 * A hint godmode ships: one way a known server meets a need. `args` is a template: a value
 * that is exactly `"{name}"` becomes that input as it is, and is left out when the input is
 * absent; `"...": "{name}"` spreads an object input. `fields` gives each field's usual
 * places, relative to the ticket (or the row), tried in order. A hint is tried first, never
 * trusted: it becomes a rule only once a real answer bears it out.
 */
export type Seed = {
  tool: string
  args: Readonly<Record<string, unknown>>
  fields?: Readonly<Record<string, readonly string[]>>
  /** Whether this hint suits a server with these tools better than its neighbours do. */
  isPreferred?: (tools: ReadonlySet<string>) => boolean
  /** Facts about the hint the caller reads back from the rule ("newest-first"). */
  tags?: readonly string[]
}

/** Something godmode needs from the project's tools, in no tool's words. */
export type Need = {
  id: string
  /** What it does, to finish "godmode could not ...": "read the ticket". */
  says: string
  kind: 'read' | 'write'
  /** A list of rows, or one thing. */
  isList: boolean
  /** Each input and what it is, for the model. */
  inputs: Readonly<Record<string, string>>
  /** The inputs a rule must have a place for when they are given: dropping one would change what the call means. */
  must?: readonly string[]
  fields: Readonly<Record<string, FieldSpec>>
  seeds: readonly Seed[]
  /** The tools worth showing the model for this need. */
  keywords: RegExp
  /** Why a read answer is not the one asked for, if it is not. */
  check?: (found: Found, inputs: Inputs) => string | undefined
}

export type Path = readonly (string | number)[]

/** A rule godmode learned: how the tools here meet one need, and the answer that proved it. */
export type Rule = {
  need: string
  version: number
  server: string
  tool: string
  args: Readonly<Record<string, unknown>>
  /** Where the thing (or the list of rows) sits in the answer. */
  at: Path
  /** Where each field sits, relative to the thing or to a row. */
  fields: Readonly<Record<string, string>>
  by: 'hint' | 'model'
  tags?: readonly string[]
  evidence: { on: string; inputs: Inputs; sample: string }
}

export const RULE_VERSION = 1

export type Server = { name: string; tools: ReadonlySet<string> }

/**
 * Why a call failed, as the learner needs it: `shape` (the tool or its arguments are not
 * what the rule says), `away` (the server is not connected), or `other` (the tracker's own
 * refusal, a missing ticket, a timeout: nothing a new rule would fix).
 */
export type Fault = 'shape' | 'away' | 'other'

export type LearnContext = {
  /** The folder of the rule files. */
  dir: string
  /** The servers to learn on, the preferred one first; read only when a rule must be learned. */
  servers: () => Promise<readonly Server[]>
  /** The server the setup settled on: a rule learned on another one is learned again there. */
  preferred?: string
  /** Inputs every call has (the site). */
  base: Inputs
  /** One call to a server's tool, its answer as data; the context's maker binds the engine. */
  call: (server: string, tool: string, args: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>
  faultOf: (error: unknown) => Fault
  /** Rules read in this context's lifetime. */
  cache: Map<string, Rule>
  model?: string
}

export type Row = { raw: unknown; found: Found }

/** What meeting a need gave: the whole answer, the fields of the one thing, or the rows. */
export type Met = { rule: Rule | undefined; raw: unknown; found: Found; rows: Row[] }

export type MeetOptions = {
  /** A call that has not answered by then fails; a timed need is never learned through the model. */
  timeoutMs?: number
  /** Fields that must be read this time, beyond the required ones; `a|b` asks for either. */
  want?: readonly string[]
  /** Hints of the moment, tried with the need's own. */
  seeds?: readonly Seed[]
}

/** godmode could not meet a need, after learning it again: the message says what and why. */
export class LearnedError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

// ---------------------------------------------------------------------------
// Templates and paths

const PLACEHOLDER = /^\{([A-Za-z][A-Za-z0-9]*)\}$/

const isEmpty = (value: unknown) => value === undefined || (isRecord(value) && Object.keys(value).length === 0)

/** A template with its inputs in place; a part whose input is absent is left out. */
export const render = (template: unknown, inputs: Inputs): unknown => {
  if (typeof template === 'string') {
    const whole = PLACEHOLDER.exec(template)?.[1]
    if (whole !== undefined) return inputs[whole]
    return template.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (kept, name: string) => (inputs[name] === undefined ? kept : String(inputs[name])))
  }
  if (Array.isArray(template)) return template.map(part => render(part, inputs)).filter(part => part !== undefined)
  if (!isRecord(template)) return template
  const out: Record<string, unknown> = {}
  for (const [key, part] of Object.entries(template)) {
    const value = render(part, inputs)
    if (key === '...') Object.assign(out, isRecord(value) ? value : {})
    else if (!isEmpty(value)) out[key] = value
  }
  return out
}

/** The inputs a template has a place for. */
export const placedIn = (template: unknown): Set<string> => {
  const names = new Set<string>()
  const walk = (part: unknown) => {
    if (typeof part === 'string') for (const match of part.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)) names.add(match[1] ?? '')
    else if (Array.isArray(part)) part.forEach(walk)
    else if (isRecord(part)) Object.values(part).forEach(walk)
  }
  walk(template)
  return names
}

const pathOf = (dotted: string): Path => (dotted === '' ? [] : dotted.split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part)))

/** The value at a path; undefined when the answer has nothing there. */
export const valueAt = (value: unknown, path: Path): unknown => {
  let at = value
  for (const part of path) {
    if (Array.isArray(at)) at = typeof part === 'number' ? at[part] : undefined
    else if (isRecord(at)) at = at[String(part)]
    else return undefined
  }
  return at
}

/** A field's value as the need takes it: text for a text field, anything there for the others. */
const taken = (spec: FieldSpec, value: unknown): unknown => {
  if (value === undefined || value === null) return undefined
  if ((spec.kind ?? 'text') === 'any') return value
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : undefined
}

type Places = Readonly<Record<string, readonly string[]>>

/** Each field's places to look: the rule's own first, then every hint's. */
const placesOf = (need: Need, rule?: Pick<Rule, 'fields'>, extra: readonly Seed[] = []): Places =>
  Object.fromEntries(
    Object.keys(need.fields).map(name => {
      const own = rule?.fields[name]
      const hinted = [...need.seeds, ...extra].flatMap(seed => seed.fields?.[name] ?? [])
      return [name, [...new Set([...(own === undefined ? [] : [own]), ...hinted])]]
    }),
  )

/** The fields of one node, and the place each was read from. */
const readNode = (need: Need, node: unknown, places: Places) => {
  const found: Record<string, unknown> = {}
  const from: Record<string, string> = {}
  for (const [name, spec] of Object.entries(need.fields)) {
    for (const place of places[name] ?? []) {
      const value = taken(spec, valueAt(node, pathOf(place)))
      if (value === undefined) continue
      found[name] = value
      from[name] = place
      break
    }
  }
  return { found, from }
}

const missingIn = (need: Need, found: Found, want: readonly string[] = []) =>
  // A wanted entry may name alternatives ("creator|reporter"): one of them read is enough.
  [...Object.entries(need.fields).flatMap(([name, spec]) => (spec.isRequired === true ? [name] : [])), ...want].filter(name => name.split('|').every(part => found[part] === undefined))

/** Every record and list in an answer, nearest first, with its path: at most six levels and 3000 nodes. */
const nodesOf = (payload: unknown) => {
  const nodes: { value: unknown; path: Path }[] = []
  const queue: { value: unknown; path: Path }[] = [{ value: payload, path: [] }]
  for (let entry = queue.shift(); entry !== undefined && nodes.length < 3000; entry = queue.shift()) {
    const { value, path } = entry
    if (!isRecord(value) && !Array.isArray(value)) continue
    nodes.push(entry)
    if (path.length >= 6) continue
    const children: [string | number, unknown][] = Array.isArray(value) ? value.slice(0, 20).map((child, index) => [index, child]) : Object.entries(value)
    for (const [key, child] of children) queue.push({ value: child, path: [...path, key] })
  }
  return nodes
}

type Located = { at: Path; fields: Record<string, string>; found: Found; rows: Row[] }

/** Where the one thing sits in an answer: the nearest record whose fields read and that is the one asked for. */
const locateOne = (need: Need, places: Places, payload: unknown, inputs: Inputs, want: readonly string[]): Located | undefined => {
  for (const node of nodesOf(payload)) {
    if (!isRecord(node.value)) continue
    const { found, from } = readNode(need, node.value, places)
    if (missingIn(need, found, want).length > 0 || need.check?.(found, inputs) !== undefined) continue
    return { at: node.path, fields: from, found, rows: [] }
  }
  return undefined
}

const rowsOf = (need: Need, list: readonly unknown[], places: Places) => {
  const read = list.map(raw => ({ raw, ...readNode(need, raw, places) }))
  return read.filter(row => missingIn(need, row.found).length === 0)
}

/** Where the rows sit: the nearest list whose first row reads. */
const locateRows = (need: Need, places: Places, payload: unknown): Located | undefined => {
  for (const node of nodesOf(payload)) {
    if (!Array.isArray(node.value) || node.value.length === 0) continue
    const rows = rowsOf(need, node.value, places)
    const [first] = rows
    if (first === undefined || first.raw !== node.value[0]) continue
    return { at: node.path, fields: first.from, found: {}, rows: rows.map(row => ({ raw: row.raw, found: row.found })) }
  }
  return undefined
}

/** Whether an answer holds any list of records at all: rows godmode may be failing to read. */
const holdsRows = (payload: unknown) => nodesOf(payload).some(node => Array.isArray(node.value) && node.value.some(isRecord))

type Reading = { located: Located; isMoved: boolean; isRicher?: boolean; isProven: boolean } | { why: string }

/**
 * An answer read by a rule's places, or found again when it moved. A list whose place is
 * gone reads as empty only when the answer holds no rows anywhere: rows godmode cannot read
 * are a mismatch, never "none".
 */
const readAnswer = (need: Need, rule: Pick<Rule, 'at' | 'fields'> | undefined, places: Places, payload: unknown, inputs: Inputs, want: readonly string[]): Reading => {
  if (!need.isList) {
    if (rule !== undefined) {
      const { found, from } = readNode(need, valueAt(payload, rule.at), places)
      if (missingIn(need, found, want).length === 0 && need.check?.(found, inputs) === undefined) {
        return { located: { at: rule.at, fields: from, found, rows: [] }, isMoved: false, isRicher: Object.keys(from).some(name => rule.fields[name] !== from[name]), isProven: true }
      }
    }
    const located = locateOne(need, places, payload, inputs, want)
    if (located !== undefined) return { located, isMoved: rule !== undefined, isProven: true }
    const lacking = missingIn(need, readNode(need, valueAt(payload, rule?.at ?? []), places).found, want)
    return { why: `the answer holds no ${lacking.join(' or ') || 'such thing'} where godmode reads it` }
  }
  const list = rule === undefined ? undefined : valueAt(payload, rule.at)
  if (Array.isArray(list)) {
    const rows = rowsOf(need, list, places)
    if (list.length === 0 || rows.length > 0) return { located: { at: rule?.at ?? [], fields: { ...rule?.fields, ...rows[0]?.from }, found: {}, rows }, isMoved: false, isProven: rows.length > 0 }
  }
  const located = locateRows(need, places, payload)
  if (located !== undefined) return { located, isMoved: rule !== undefined, isProven: true }
  if (holdsRows(payload) && (rule !== undefined || Array.isArray(payload))) return { why: 'the answer holds rows godmode cannot read' }
  return { located: { at: rule?.at ?? [], fields: { ...rule?.fields }, found: {}, rows: [] }, isMoved: false, isProven: false }
}

// ---------------------------------------------------------------------------
// The rule files

const ruleFile = (dir: string, need: string) => `${dir}/${need}.json`

const MISSES_FILE = 'misses.json'

const isRule = (value: unknown): value is Rule =>
  isRecord(value) &&
  typeof value.need === 'string' &&
  typeof value.server === 'string' &&
  typeof value.tool === 'string' &&
  isRecord(value.args) &&
  Array.isArray(value.at) &&
  isRecord(value.fields) &&
  isRecord(value.evidence)

/** One saved rule; undefined when there is none or it cannot be read. */
export async function readRule($: EngineInterface, dir: string, need: string): Promise<Rule | undefined> {
  const text = await $.fs.read(ruleFile(dir, need)).catch(() => undefined)
  if (text === undefined) return undefined
  try {
    const parsed: unknown = JSON.parse(text)
    return isRule(parsed) && parsed.version === RULE_VERSION ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Every saved rule in the folder. */
export async function readRules($: EngineInterface, dir: string): Promise<Rule[]> {
  if (!(await $.fs.exists(dir).catch(() => false))) return []
  const rules: Rule[] = []
  for (const entry of await $.fs.list(dir).catch(() => [])) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json') || entry.name === MISSES_FILE) continue
    const rule = await readRule($, dir, entry.name.slice(0, -5))
    if (rule !== undefined) rules.push(rule)
  }
  return rules.sort((a, b) => a.need.localeCompare(b.need))
}

async function writeRule($: EngineInterface, ctx: LearnContext, rule: Rule) {
  ctx.cache.set(rule.need, rule)
  await $.fs.write(ruleFile(ctx.dir, rule.need), `${JSON.stringify(rule, null, 2)}\n`).catch(() => undefined)
}

async function savedRule($: EngineInterface, ctx: LearnContext, need: Need) {
  const cached = ctx.cache.get(need.id)
  if (cached !== undefined) return cached
  const rule = await readRule($, ctx.dir, need.id)
  if (rule !== undefined) ctx.cache.set(need.id, rule)
  return rule
}

/** How long godmode waits before asking the model again about a need it could not learn. */
export const MISS_HOURS = 24

async function readMisses($: EngineInterface, dir: string): Promise<Record<string, string>> {
  const text = await $.fs.read(`${dir}/${MISSES_FILE}`).catch(() => undefined)
  try {
    const parsed: unknown = text === undefined ? {} : JSON.parse(text)
    return isRecord(parsed) ? Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}
  } catch {
    return {}
  }
}

/** Forgets what godmode could not learn, so the next need is tried afresh (`/godmode audit`). */
export async function forgetMisses($: EngineInterface, dir: string) {
  if (await $.fs.exists(`${dir}/${MISSES_FILE}`).catch(() => false)) await $.fs.write(`${dir}/${MISSES_FILE}`, '{}\n').catch(() => undefined)
}

// ---------------------------------------------------------------------------
// Meeting a need

type Candidate = { server: string; tool: string; args: Readonly<Record<string, unknown>>; by: Rule['by']; rule?: Rule; tags?: readonly string[] }

type Attempt = { met: Met; isProven: boolean; isMoved: boolean; isRicher?: boolean; candidate: Candidate; located: Located } | { fault: Exclude<Fault, 'other'>; why: string; error?: unknown; candidate: Candidate; raw?: unknown }

const sampleOf = (value: unknown) => {
  const text = JSON.stringify(value) ?? ''
  return text.length > 1500 ? `${text.slice(0, 1500)}...` : text
}

const sameCall = (a: Candidate, b: Candidate) => a.server === b.server && a.tool === b.tool && JSON.stringify(a.args) === JSON.stringify(b.args)

/**
 * One call by one candidate, and its answer read. A failure nothing new would fix (the
 * tracker's own refusal, a timeout) is thrown as it is. A write that ran is never a
 * mismatch, whatever its answer reads as: it must not run twice.
 */
async function attempt(ctx: LearnContext, need: Need, candidate: Candidate, inputs: Inputs, places: Places, options: MeetOptions): Promise<Attempt> {
  const args = render(candidate.args, inputs)
  let raw: unknown
  try {
    raw = await ctx.call(candidate.server, candidate.tool, isRecord(args) ? args : {}, options.timeoutMs)
  } catch (error) {
    const fault = ctx.faultOf(error)
    if (fault === 'other') throw error
    return { fault, why: oneLine(messageOf(error)).slice(0, 200), error, candidate }
  }
  const reading = readAnswer(need, candidate.rule, places, raw, inputs, options.want ?? [])
  if ('why' in reading) {
    if (need.kind === 'write') return { met: { rule: candidate.rule, raw, found: {}, rows: [] }, isProven: true, isMoved: false, candidate, located: { at: [], fields: {}, found: {}, rows: [] } }
    return { fault: 'shape', why: reading.why, candidate, raw }
  }
  const { located } = reading
  return { met: { rule: candidate.rule, raw, found: located.found, rows: located.rows }, isProven: reading.isProven || need.kind === 'write', isMoved: reading.isMoved, isRicher: reading.isRicher === true, candidate, located }
}

const ruleOf = (need: Need, done: Extract<Attempt, { met: Met }>, inputs: Inputs, now: string): Rule => ({
  need: need.id,
  version: RULE_VERSION,
  server: done.candidate.server,
  tool: done.candidate.tool,
  args: done.candidate.args,
  at: done.located.at,
  fields: { ...done.candidate.rule?.fields, ...done.located.fields },
  by: done.candidate.by,
  ...(done.candidate.tags === undefined ? {} : { tags: done.candidate.tags }),
  evidence: { on: now, inputs, sample: sampleOf(need.isList ? done.met.rows[0]?.raw : need.kind === 'write' ? done.met.raw : valueAt(done.met.raw, done.located.at)) },
})

const spelling = (name: string) => name.trim().replace(/[^A-Za-z0-9_-]+/g, '_').toLowerCase()

/** The hints as candidates: per server in order, the ones that suit it first, a tool the server is known to lack left out. */
const hintsFor = (need: Need, servers: readonly Server[], extra: readonly Seed[]): Candidate[] =>
  servers.flatMap(server => {
    const fitting = [...extra, ...need.seeds].filter(seed => server.tools.size === 0 || server.tools.has(seed.tool))
    const suited = fitting.filter(seed => seed.isPreferred?.(server.tools) !== false)
    return [...suited, ...fitting.filter(seed => !suited.includes(seed))].map(seed => ({ server: server.name, tool: seed.tool, args: seed.args, by: 'hint' as const, ...(seed.tags === undefined ? {} : { tags: seed.tags }) }))
  })

/** A given input the rule must carry and has no place for: the call would silently drop it. */
const unplaced = (need: Need, candidate: Candidate, given: Inputs) => {
  const placed = placedIn(candidate.args)
  return (need.must ?? []).find(name => given[name] !== undefined && !placed.has(name))
}

/** No rule could carry one of the inputs given: the caller says what to do about it. */
export class UnplacedInput extends LearnedError {
  constructor(
    message: string,
    readonly input: string,
  ) {
    super(message)
  }
}

/**
 * Meets a need: by its saved rule, else by learning one. A saved rule that no longer
 * matches is learned again once (the hints, then the model), and the new rule replaces it
 * only once a real answer bears it out; the transcript gets one line saying so. When
 * nothing works the old rule stays and a `LearnedError` says what godmode could not do and
 * why. A rule nothing proved (a list that came back empty) is used and not saved.
 */
export async function meet($: EngineInterface, ctx: LearnContext, need: Need, given: Inputs, options: MeetOptions = {}): Promise<Met> {
  const inputs = { ...ctx.base, ...given }
  const extra = options.seeds ?? []
  const saved = await savedRule($, ctx, need)
  const places = placesOf(need, saved, extra)
  const failures: Extract<Attempt, { fault: string }>[] = []
  let lacking: string | undefined
  const finish = async (done: Extract<Attempt, { met: Met }>) => {
    const isRelearned = done.candidate.rule === undefined || done.isMoved
    if ((!isRelearned && done.isRicher !== true) || !done.isProven) return done.met
    const rule = ruleOf(need, done, given, new Date(await $.clock.now()).toISOString().slice(0, 10))
    await writeRule($, ctx, rule)
    if (saved !== undefined && isRelearned) {
      const why = failures[0]?.why ?? 'the answer moved'
      $.ui.log(`godmode: the way it ${need.says} no longer matched (${why}), so it learned it again: ${rule.tool} on ${rule.server}.`)
    }
    return { ...done.met, rule }
  }
  const tryOne = async (candidate: Candidate) => {
    const dropped = unplaced(need, candidate, given)
    if (dropped !== undefined) {
      // A change is not shopped around: the way that suits this server cannot carry what was asked.
      if (need.kind === 'write') throw new UnplacedInput(`godmode knows no way to pass ${dropped} when it ${need.says} here.`, dropped)
      lacking ??= dropped
      return undefined
    }
    const outcome = await attempt(ctx, need, candidate, inputs, places, options)
    if ('met' in outcome) return outcome
    failures.push(outcome)
    return undefined
  }

  // A rule learned on a server the person has since replaced is not followed: the preferred one is learned.
  const isCurrent = saved !== undefined && (ctx.preferred === undefined || spelling(saved.server) === spelling(ctx.preferred))
  if (saved !== undefined && isCurrent) {
    const done = await tryOne({ server: saved.server, tool: saved.tool, args: saved.args, by: saved.by, rule: saved, ...(saved.tags === undefined ? {} : { tags: saved.tags }) })
    if (done !== undefined) return finish(done)
  }
  const isTimed = options.timeoutMs !== undefined
  const known = await ctx.servers()
  const tried = failures.map(failure => failure.candidate)
  const hints = hintsFor(need, known, extra).filter(candidate => !tried.some(done => sameCall(done, candidate)))
  for (const candidate of isTimed ? hints.slice(0, 2) : hints) {
    const done = await tryOne(candidate)
    if (done !== undefined) return finish(done)
  }
  if (!isTimed) {
    const done = await learnByModel($, ctx, need, given, inputs, places, options, failures, known)
    if (done !== undefined) return finish(done)
  }
  const [first] = failures
  if (first === undefined && lacking !== undefined) throw new UnplacedInput(`godmode knows no way to pass ${lacking} when it ${need.says} here.`, lacking)
  // The server's own words come first: the first failure is the preferred way's.
  if (first?.error !== undefined) throw first.error
  throw new LearnedError(`godmode could not ${need.says}: ${first?.why ?? 'no connected tool does it'}.`)
}

// ---------------------------------------------------------------------------
// Learning through the model

const READ_WORDS: ReadonlySet<string> = new Set(['get', 'list', 'search', 'read', 'fetch', 'find', 'lookup', 'query', 'discover', 'describe', 'view', 'show', 'info', 'whoami'])
const WRITE_WORDS: ReadonlySet<string> = new Set([
  'create', 'add', 'update', 'edit', 'delete', 'remove', 'transition', 'move', 'assign', 'set', 'send', 'post', 'put', 'patch', 'write', 'publish', 'upload',
  'archive', 'close', 'merge', 'invite', 'share', 'destructive', 'comment', 'reply', 'approve', 'submit', 'run', 'trigger', 'start', 'stop', 'cancel',
])

/** Whether a tool only reads, by its name: a reading word in it and no changing one. godmode never tries any other tool to learn. */
export const isReadTool = (name: string) => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).map(word => word.toLowerCase()).filter(word => word !== '')
  return words.some(word => READ_WORDS.has(word)) && !words.some(word => WRITE_WORDS.has(word))
}

type Offered = { server: string; tool: string; says: string }

/** The connected MCP tools worth showing the model for a need: at most 60, each with a line of what it does. */
async function offeredTools($: EngineInterface, need: Need, servers: readonly Server[]): Promise<Offered[]> {
  const tools: unknown = await $.tool.list().catch(() => [])
  if (!Array.isArray(tools)) return []
  const names = new Set(servers.map(server => spelling(server.name)))
  return (tools as ToolInfo[])
    .flatMap(tool => {
      const at = tool.name.lastIndexOf('__')
      if (!tool.mcp || !tool.name.startsWith('mcp__') || at <= 3) return []
      return [{ server: tool.name.slice(5, at), tool: tool.name.slice(at + 2), says: oneLine(tool.description ?? '').slice(0, 160) }]
    })
    // A change goes to the servers the setup knows, never to whatever else is connected; a read may look further when none is known.
    .filter(tool => (names.size === 0 ? need.kind === 'read' : names.has(spelling(tool.server))))
    .filter(tool => need.keywords.test(`${tool.tool} ${tool.says}`) && (need.kind === 'write' || isReadTool(tool.tool)))
    .slice(0, 60)
}

const jsonIn = (text: string): unknown => {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
}

async function askModel($: EngineInterface, ctx: LearnContext, prompt: string): Promise<unknown> {
  const reply = await $.model
    .complete({
      model: ctx.model ?? 'sonnet',
      system: 'You work out how to meet a need with the MCP tools connected to a coding session. Answer with one JSON object and nothing else.',
      prompt,
      maxTokens: 1200,
      timeoutMs: 30_000,
    })
    .catch(() => undefined)
  return reply?.isAnswered === true ? jsonIn(reply.text) : undefined
}

const briefOf = (need: Need, inputs: Inputs, offered: readonly Offered[], failures: readonly Extract<Attempt, { fault: string }>[]) =>
  [
    `godmode needs to ${need.says}.`,
    `Inputs it has: ${Object.entries(need.inputs).map(([name, says]) => `{${name}} (${says})${inputs[name] === undefined ? '' : ` = ${JSON.stringify(inputs[name])}`}`).join('; ')}.`,
    need.kind === 'read'
      ? `From the answer it reads${need.isList ? ', for each row' : ''}: ${Object.entries(need.fields).map(([name, spec]) => `${name} (${spec.says}${spec.isRequired === true ? ', required' : ''})`).join('; ')}.`
      : 'This call changes something, so it is made once: name the tool and arguments most likely to be right.',
    'Tools connected now (server | tool | what it does):',
    ...offered.map(tool => `${tool.server} | ${tool.tool} | ${tool.says}`),
    ...(failures.length === 0 ? [] : ['Already tried, and failed:', ...failures.slice(0, 6).map(failure => `${failure.candidate.server} ${failure.candidate.tool} ${JSON.stringify(failure.candidate.args)}: ${failure.why}`)]),
    'To call a tool, reply {"server": "...", "tool": "...", "args": {...}}. In args write an input as "{name}" (for example "{key}") wherever its value goes, so the same call works for other values.',
    ...(need.kind === 'read' ? ['Only tools that read: never one that creates, changes or deletes anything.'] : []),
  ].join('\n')

const answerBrief = (need: Need, raw: unknown) =>
  [
    `The call answered (cut to 6000 characters): ${(JSON.stringify(raw) ?? String(raw)).slice(0, 6000)}`,
    need.isList
      ? 'Reply {"at": ["path", "to", "the", "list"], "fields": {"name": "path.inside.one.row"}} saying where the list of rows sits (path parts from the top of the answer; a number is a list index) and where each field sits inside a row (dotted).'
      : 'Reply {"at": ["path", "to", 0], "fields": {"name": "path.inside.it"}} saying where the thing sits (path parts from the top of the answer; a number is a list index) and where each field sits inside it (dotted).',
    'If this answer does not hold what godmode needs, reply with another call instead: {"server": "...", "tool": "...", "args": {...}}.',
  ].join('\n')

const callIn = (reply: unknown, offered: readonly Offered[]): Candidate | undefined => {
  if (!isRecord(reply) || typeof reply.server !== 'string' || typeof reply.tool !== 'string') return undefined
  const { server, tool } = reply
  const known = offered.find(entry => spelling(entry.server) === spelling(server) && entry.tool === tool)
  return known === undefined ? undefined : { server: known.server, tool: known.tool, args: isRecord(reply.args) ? reply.args : {}, by: 'model' }
}

const placesIn = (reply: unknown): Pick<Rule, 'at' | 'fields'> | undefined => {
  if (!isRecord(reply) || !Array.isArray(reply.at) || !isRecord(reply.fields)) return undefined
  const at = reply.at.filter((part): part is string | number => typeof part === 'string' || typeof part === 'number')
  return { at, fields: Object.fromEntries(Object.entries(reply.fields).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) }
}

/** The most turns one model lesson takes: each is a call the model named, or its reading of an answer. */
const LESSON_TURNS = 4

/** How long one lesson may take in all: past it, the turn in hand is the last. */
const LESSON_MS = 60_000

/**
 * Learns a need from whatever is connected: the model names a tool and its arguments from
 * the tool list, godmode makes the call (a read only reads; a write is the write asked for,
 * made once), reads the answer by the hints' places or by the places the model names, and
 * keeps going on a failure, four turns at most. Every answer is checked by the code, never
 * taken on the model's word. A need that could not be learned is not tried again for a day.
 */
async function learnByModel(
  $: EngineInterface,
  ctx: LearnContext,
  need: Need,
  given: Inputs,
  inputs: Inputs,
  places: Places,
  options: MeetOptions,
  failures: Extract<Attempt, { fault: string }>[],
  servers: readonly Server[],
): Promise<Extract<Attempt, { met: Met }> | undefined> {
  // A write the tracker itself refused is not re-tried in other words: only an unknown tool or shape is.
  if (need.kind === 'write' && failures.length === 0) return undefined
  const offered = await offeredTools($, need, servers)
  if (offered.length === 0) return undefined
  const misses = await readMisses($, ctx.dir)
  const now = await $.clock.now()
  const missed = misses[need.id]
  if (missed !== undefined && now - Date.parse(missed) < MISS_HOURS * 3_600_000) return undefined

  let prompt = briefOf(need, inputs, offered, failures)
  let last: { candidate: Candidate; raw: unknown } | undefined
  for (let turn = 0; turn < LESSON_TURNS && (await $.clock.now()) - now < LESSON_MS; turn += 1) {
    const reply = await askModel($, ctx, prompt)
    if (reply === undefined) break
    const named = placesIn(reply)
    if (named !== undefined && last !== undefined) {
      const reading = readAnswer(need, named, placesOf(need, named), last.raw, inputs, options.want ?? [])
      if (!('why' in reading) && reading.isProven) {
        const { located } = reading
        return { met: { rule: undefined, raw: last.raw, found: located.found, rows: located.rows }, isProven: true, isMoved: false, candidate: last.candidate, located }
      }
      prompt = `${briefOf(need, inputs, offered, failures)}\nThose places did not read: ${'why' in reading ? reading.why : 'no row was read'}.\n${answerBrief(need, last.raw)}`
      continue
    }
    const candidate = callIn(reply, offered)
    if (candidate === undefined) {
      prompt = `${briefOf(need, inputs, offered, failures)}\nYour last reply named no tool from the list. Name one exactly as listed.`
      continue
    }
    if (failures.some(failure => sameCall(failure.candidate, candidate))) break
    const dropped = unplaced(need, candidate, given)
    if (dropped !== undefined) {
      prompt = `${briefOf(need, inputs, offered, failures)}\nYour last call had no place for {${dropped}}: write "{${dropped}}" in args where its value goes.`
      continue
    }
    let outcome: Attempt
    try {
      outcome = await attempt(ctx, need, candidate, inputs, places, options)
    } catch (error) {
      // The tracker's own refusal of a call the model named: for a write it is the answer; a read tries another.
      if (need.kind === 'write') throw error
      outcome = { fault: 'shape', why: oneLine(messageOf(error)).slice(0, 200), candidate }
    }
    if ('met' in outcome) {
      if (outcome.isProven) return outcome
      break
    }
    failures.push(outcome)
    if (need.kind === 'write' && outcome.fault !== 'shape') break
    last = outcome.raw === undefined ? last : { candidate, raw: outcome.raw }
    prompt = outcome.raw === undefined ? briefOf(need, inputs, offered, failures) : `${briefOf(need, inputs, offered, failures)}\n${answerBrief(need, outcome.raw)}`
  }
  await $.fs.write(`${ctx.dir}/${MISSES_FILE}`, `${JSON.stringify({ ...misses, [need.id]: new Date(now).toISOString() }, null, 2)}\n`).catch(() => undefined)
  return undefined
}

// ---------------------------------------------------------------------------
// The audit

/** One learned rule as the audit found it. */
export type RuleCheck = { need: string; says: string; how: string; state: 'holds' | 'relearned' | 'stale' | 'unchecked'; detail: string }

/**
 * Every saved rule checked against the world as it is (`/godmode audit`): a read is made
 * again with the inputs that proved it, and learned again when it no longer matches; a
 * write is never made to check it, so it is listed with the day it last worked.
 */
export async function auditRules($: EngineInterface, ctx: LearnContext, needs: readonly Need[]): Promise<RuleCheck[]> {
  await forgetMisses($, ctx.dir)
  const checks: RuleCheck[] = []
  for (const rule of await readRules($, ctx.dir)) {
    const need = needs.find(candidate => candidate.id === rule.need)
    const how = `${rule.tool} on ${rule.server}`
    if (need === undefined) continue
    if (need.kind === 'write') {
      checks.push({ need: need.id, says: need.says, how, state: 'unchecked', detail: `a change, so not tried; it last worked on ${rule.evidence.on}` })
      continue
    }
    try {
      const met = await meet($, ctx, need, rule.evidence.inputs)
      const isSame = met.rule !== undefined && met.rule.tool === rule.tool && met.rule.server === rule.server && JSON.stringify(met.rule.at) === JSON.stringify(rule.at)
      checks.push({ need: need.id, says: need.says, how: met.rule === undefined ? how : `${met.rule.tool} on ${met.rule.server}`, state: isSame ? 'holds' : 'relearned', detail: isSame ? `checked on ${rule.evidence.on}'s sample` : `it used ${how} before` })
    } catch (error) {
      checks.push({ need: need.id, says: need.says, how, state: 'stale', detail: oneLine(messageOf(error)).slice(0, 200) })
    }
  }
  return checks
}

/** A fresh context's cache. */
export const newCache = () => new Map<string, Rule>()
