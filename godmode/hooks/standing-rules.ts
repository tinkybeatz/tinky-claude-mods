import type { EngineInterface } from 'claude-code'

import type { StandingRules } from './project-rules'
import { claudeDirOf } from './storage'

/*
 * The person's own standing rules (D79): their global CLAUDE.md, the project's CLAUDE.md and
 * CLAUDE.local.md, and the project's `.claude/rules`. Setup reads them before its summary, so
 * a rule of theirs either settles an answer (no AI attribution) or becomes a setup question
 * (commits held for an explicit ask), and nothing is left to clash once setup is done. Read
 * only. Every helper that takes `$` is a function declaration: the engine follows `$` past an
 * import only into those.
 */

/** A rule line that says no: "never", "do not", "must not". */
const REFUSES = /\b(never|no|don'?t|do not|must not|mustn'?t)\b/i

/** What an attribution rule names: a co-author trailer, a "Generated with" line, Claude mentioned. */
const ATTRIBUTION = /co-authored-by|\battribut\w*|generated with|mention(?:s|ing)? (?:of )?claude/i

/** What a commit gate holds: commits, pushes, PRs. */
const WRITES = /\b(git commit|commits?|commit(?:ting)?|push(?:es|ing)?|pull requests?|PRs?)\b/i

/** What it waits for: an explicit ask, a permission, a yes. */
const ASK = /\b(explicit\w*|permission|consent|ask(?:s|ed)?|yes|approv\w*|authori[sz]\w*)\b/i

/** One line, with markdown emphasis and code marks taken off, so `**Never** run \`git commit\`` reads as words. */
const plainLine = (line: string) => line.replace(/[*_`>#]/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * What a set of rule files says about godmode's loop (D79): the first file that forbids AI
 * attribution, and the first that holds commits, pushes or PR writes for an explicit ask.
 */
export const standingRulesIn = (files: readonly { path: string; text: string }[]): StandingRules => {
  const rules: StandingRules = { files: files.map(file => file.path) }
  for (const file of files) {
    for (const raw of file.text.split('\n')) {
      const line = plainLine(raw)
      if (!REFUSES.test(line)) continue
      if (rules.noAttribution === undefined && ATTRIBUTION.test(line)) rules.noAttribution = file.path
      if (rules.commitGate === undefined && WRITES.test(line) && ASK.test(line)) rules.commitGate = file.path
    }
  }
  return rules
}

/** The rule files setup reads, as the person would name them, and where each is on disk. */
async function ruleFilesOf($: EngineInterface, root: string): Promise<{ path: string; at: string }[]> {
  const claudeDir = await claudeDirOf($)
  const files: { path: string; at: string }[] = []
  if (claudeDir !== undefined) files.push({ path: '~/.claude/CLAUDE.md', at: `${claudeDir}/CLAUDE.md` })
  for (const name of ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md']) files.push({ path: name, at: `${root}/${name}` })
  const rules = await $.fs.list(`${root}/.claude/rules`).catch(() => [])
  for (const entry of rules.filter(file => file.kind === 'file' && /\.md$/i.test(file.name))) files.push({ path: `.claude/rules/${entry.name}`, at: `${root}/.claude/rules/${entry.name}` })
  return files
}

/** The person's standing rules that touch godmode's loop, read from their files; a file that cannot be read is left out. */
export async function standingRulesOf($: EngineInterface, root: string): Promise<StandingRules> {
  const read: { path: string; text: string }[] = []
  for (const file of await ruleFilesOf($, root)) {
    const text = await $.fs.read(file.at).catch(() => undefined)
    if (text !== undefined) read.push({ path: file.path, text })
  }
  return standingRulesIn(read)
}
