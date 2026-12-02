import type { EngineInterface } from 'claude-code'

import type { Answer } from './storage'

/*
 * The PM's role for the main thread (D63, D64). `agents/pm.md` is written like the other
 * role prompts, but the PM is the main thread, never a dispatched agent: the module hides
 * its agent type and hands its body to the main thread through the channels that run on
 * every kind of account, `command.run`'s context when `/godmode` switches on and
 * `prompt.submit`'s context after a setup and as a one-line reminder on each prompt.
 * `prompt.compose`, which an organisation's security plugin can pass over, is not used.
 */

/** The PM's agent type, hidden from the model's list of agents. */
export const PM_AGENT = 'godmode:pm'

/** A role file's body: the text after its front matter. */
export const bodyOf = (text: string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()

/**
 * A role file's body with `${CLAUDE_PLUGIN_ROOT}` made the plugin's folder. The engine
 * expands it in an agent's prompt and a skill's body, but not in a file a hook reads.
 */
export const expandRoot = (text: string, root: string) => text.split('${CLAUDE_PLUGIN_ROOT}').join(root.replace(/[\\/]+$/, ''))

/**
 * The model the PM's main loop runs on while godmode is on (D74): Fable, by the alias the
 * engine takes in a `turn.step` rewrite. The agents it dispatches run on lighter tiers.
 */
export const PM_MODEL = 'fable'

/** The PM's model when Fable is unavailable to this session (D74). */
export const PM_FALLBACK_MODEL = 'opus'

/**
 * An API error that says the model itself cannot be used here (not found, not allowed, not
 * on this plan). Overload, rate limits, network and server errors never match: those clear
 * on their own and must not move the PM off Fable.
 */
const MODEL_UNAVAILABLE =
  /model_not_found|oauth_org_not_allowed|not_found_error|\b(invalid|unknown|unsupported) model\b|\b(model|fable)\b[^\n]{0,80}\b(not (available|allowed|found|supported|enabled)|unavailable|does not exist|is not accessible|no access|not have access|access denied)/i

/**
 * What a Fable step's outcome says about Fable (D74): `unavailable` for an error naming the
 * model as unusable, thrown or given as a response with no message; `works` once a response
 * arrived; `unknown` for anything else (an ordinary error, no request made).
 */
export const fableOutcome = (outcome: { error: string } | { stopReason: string | null; answer: string }): 'unavailable' | 'works' | 'unknown' => {
  if ('error' in outcome) return MODEL_UNAVAILABLE.test(outcome.error) ? 'unavailable' : 'unknown'
  if (outcome.stopReason !== null) return 'works'
  return MODEL_UNAVAILABLE.test(outcome.answer) ? 'unavailable' : 'unknown'
}

/** Whether a resolved model already is the PM's: an alias or a full id naming Fable. */
export const isPmModel = (model: string) => /fable/i.test(model)

/** The one line each prompt carries while godmode is on in coding mode, so the role survives compaction. */
export const pmReminder = (root: string) =>
  `godmode is on: you are its PM. Keep this thread for talking, tickets and dispatch; agents do the work. If your role is no longer in view, read ${root.replace(/[\\/]+$/, '')}/agents/pm.md.`

/** The PM's role, ready for the main thread; undefined when the file cannot be read. */
export async function pmRoleOf($: EngineInterface) {
  const text = await $.fs.read(`${$.plugin.root}/agents/pm.md`).catch(() => undefined)
  if (text === undefined || bodyOf(text) === '') return undefined
  return expandRoot(bodyOf(text), $.plugin.root)
}

/** The four QA modes (D69): people test the PR, people test on staging, the QA agent tests, or no QA. */
export const QA_MODES = ['human-pr', 'human-staging', 'bot', 'none'] as const

export type QaMode = (typeof QA_MODES)[number]

/** What each mode means for the PM, until `agents/pm.md` gives the flow per mode (Step 13.4). */
const QA_MODE_MEANING: Readonly<Record<QaMode, string>> = {
  'human-pr': 'people test the PR before merge; it is not marked ready until QA passed',
  'human-staging': 'people test on staging after merge; the ticket waits in qa until they close it',
  bot: 'QA is on: a godmode:qa agent tests each visible change after a clean review',
  none: 'QA is off: a clean review goes straight to ready',
}

const modeIn = (value: Answer | undefined) => QA_MODES.find(qaMode => qaMode === value)

/**
 * The project's QA mode from the note's shared answers (D69): the `qaMode` answer setup
 * records. A note written before the four modes holds QA on or off (D34) instead: on
 * reads as `bot`, off or no answer as `none`, so an update never breaks a project.
 */
export const qaModeOf = (answers: Readonly<Record<string, Answer>>): QaMode => {
  const recorded = modeIn(answers.qaMode)
  if (recorded !== undefined) return recorded
  if (answers.qa === true) return 'bot'
  return modeIn(answers.qa) ?? 'none'
}

/**
 * The pass signals setup can add in the human modes (D70); being told always counts and
 * is not among them. `ticket-status`: the ticket moved to the board's pass status (Jira
 * or Other). `pr-approval`: an approval on the PR from the named people (GitHub, `human-pr`).
 * `pr-merged`: someone merged the PR outside godmode while its ticket waited in qa (GitHub,
 * `human-pr`), as testers who merge what they passed do.
 */
export const QA_SIGNALS = ['ticket-status', 'pr-approval', 'pr-merged'] as const

export type QaSignal = (typeof QA_SIGNALS)[number]

/** The signals a `qaSignals` answer names, comma-joined as setup records them. */
export const qaSignalsOf = (answers: Readonly<Record<string, Answer>>): QaSignal[] => {
  const named = String(answers.qaSignals ?? '').split(',').map(part => part.trim())
  return QA_SIGNALS.filter(signal => named.includes(signal))
}

const textOf = (value: Answer | undefined) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/** How people test, in a human mode: the bot pass first (D71), the board's waiting status and the pass signals (D70). */
const humanQaDetails = (answers: Readonly<Record<string, Answer>>) => {
  const waiting = textOf(answers.qaWaitStatus)
  const signals = qaSignalsOf(answers).map(signal => {
    if (signal === 'ticket-status') return `the ticket moved to "${textOf(answers.qaPassStatus) ?? 'no status named yet'}"`
    if (signal === 'pr-approval') return `a PR approval from ${textOf(answers.qaApprovers) ?? 'nobody named yet'}`
    return 'the PR merged by someone outside godmode while its ticket waits in qa'
  })
  return [
    `The QA agent tests first: ${answers.qaBotFirst === true ? 'yes' : 'no'}.`,
    ...(waiting === undefined ? [] : [`Waiting-for-QA status: "${waiting}".`]),
    `Pass signals: ${['being told', ...signals].join(', ')}.`,
  ].join(' ')
}

/** The line that tells the PM the QA mode, on a coding-mode `/godmode` and in the setup report. */
export const qaModeLine = (answers: Readonly<Record<string, Answer>>) => {
  const qaMode = qaModeOf(answers)
  const line = `QA mode: ${qaMode} (${QA_MODE_MEANING[qaMode]}).`
  return qaMode === 'human-pr' || qaMode === 'human-staging' ? `${line} ${humanQaDetails(answers)}` : line
}

/**
 * What the person's answer on commits means for the PM and the dev agents (D79): their standing
 * yes, given in setup, to commits, pushes and draft PRs once they say go on a ticket; or the
 * dialog godmode shows before each one. Undefined when they gave no answer (no rule of theirs held it).
 */
export const commitWritesLine = (writes: { mode: string; since?: string } | undefined) => {
  if (writes?.mode === 'on-go') {
    const since = writes.since === undefined ? '' : ` on ${writes.since}`
    return `Commits and PRs: the person gave their explicit yes in godmode's setup${since}: in this project, once they say go on a ticket, godmode's agents commit, push and open draft PRs for it without asking again. That yes is their own words for those writes in this loop; it covers nothing else (approving, merging and the other risky actions keep their own rules).`
  }
  if (writes?.mode === 'ask') return 'Commits and PRs: the person asked to be asked each time. godmode shows them a dialog before every commit, push or PR; on "not now", stop and report the change instead.'
  return undefined
}

/** Who gives the last review, for the PM (D79). */
export const reviewLine = (review: string) => {
  if (review === 'person') {
    return 'Code review: a person gives the last review. godmode\'s reviewer reviews each of godmode\'s PRs first and posts its findings as a PR comment; fix rounds run until it is clean; then the PR waits for a person\'s approval on GitHub, checked live. godmode never approves a PR, never submits a GitHub review, and never counts its own reviewer as that approval.'
  }
  if (review === 'none') return 'Code review: none before a merge. godmode does not start its reviewer on its own PRs; dispatch one only when the person asks for a review.'
  return 'Code review: godmode\'s reviewer gives the last review, clean at the PR\'s current commit, before the project\'s merge conditions.'
}
