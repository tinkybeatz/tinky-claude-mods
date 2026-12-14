# godmode — build plan

Built from `brainstorm-log.md` (D1–D63, session 1, 2026-10-15), with later decisions
folded in where they change a step: D64–D68 in session 2, and the QA modes of D69–D73 on
2026-11-04 (Step 13), with the build defaults of 2026-11-16. Each step names the
decisions it implements. Where the plan and the log disagree, the log wins.

Target: a Claude Code mod in `tinky-claude-mods/godmode/`, independent of dispatch-panel
(D43), self-contained (D2), working on any stack (D1).

## What godmode is

godmode adapts to the project it is installed in; the project never adapts to godmode.
Every fix and every feature is checked against these four lines before it is built
(D78, D83):

- **It finds what it needs by itself.** It explores the project and the tools connected to
  the session, and asks the person only what it could not find. An answer can be a link, a
  name or a sentence: godmode digs from there.
- **Its rules are strict, and it writes them itself.** What it finds becomes rules saved
  for that project, which the code follows as they are. No tool's name, arguments or answer
  shape is taken for granted: what godmode ships about a tool is a hint, kept only once a
  real answer bears it out.
- **When a rule stops matching, it looks again.** It learns the rule again, says so in one
  line, and keeps the old rule when it cannot.
- **The project's own rules come first, and safety stays in code.** Policy is the
  project's (D78); the asks before risky actions are godmode's and are never learned.

---

## Milestones

| Milestone | What works at the end | Steps |
| --- | --- | --- |
| **M0. Spikes** | Every unverified API assumption is checked | 0 |
| **M1. Minimal loop** | On a set-up toy repo: `/godmode`, markdown tickets, dev and reviewer agents, draft PRs on GitHub, fix rounds, the core hooks | 1, 2, 5, 6, 7 (core) |
| **M2. Setup** | `/godmode` on a fresh repo scans, asks, writes or adopts conventions, and leaves a note | 3, 4 |
| **M3. Full loop** | QA modes, `/godmode try`, Jira and "Other", report, resume, update notice, change-setup | 7 (rest), 13, 5 (Jira, Other), 8, 9, 10, 11 |
| **M4. Ship** | Tests, dogfooding on two unlike repos, README, marketplace entry | 12 |

M1 comes before setup on purpose: the loop is what the conventions serve, so it is
proven first on a repo set up by hand.

## Status (2026-11-16)

- 0.11.0 (2026-12-14), the documentation step (D84, Step 13c): setup finds where the
  documentation lives in the repo and the documenting rules the project states, and writes
  godmode's own rules into the conventions when it states none. After a clean review the
  reviewer records, with `docs_check`, which documents the change made out of date; a
  `stale` check is a fix round, the dev agent updates the documents in the same PR, and
  ready and merge wait until the documentation is current at the PR's commit. Setup asks
  one thing, whether the project keeps documentation outside the code; godmode finds the
  place from a link, a name or a sentence, and after each merge a `godmode:docs` agent
  writes there through godmode's own tools, by rules godmode learned of the page tool
  (D83). Notes from before it keep the step off until `/godmode setup` answers it. Not yet
  run live. Only Confluence, through the Atlassian connectors, has hints; another page tool
  is learned through the model, reads first.
- 0.10.0 (2026-12-08), learned rules (D83): godmode writes its own strict rules about the
  project's tools. Each need of the tracker (read a ticket, search, move, comment, file,
  the account, sites, projects, ticket types and fields) is met by a rule godmode learned
  from the connected tools, checked on a real answer and saved per project; a rule that
  stops matching is learned again once, with one line saying so, and the old rule stays
  when it cannot be. The tool names and shapes godmode ships are hints tried first; a model
  reads whatever else is connected, with read-only calls, and the code checks its answer.
  Setup finds the Jira site, project and statuses itself (a pasted link, a name, the ticket
  keys the repo names) and shows them once; it no longer asks for a project key.
  `/godmode audit` lists the learned rules and checks each read live. This folds in 0.9.3
  (D82): existing tickets are taken into the loop, a recorded ask survives a failed
  action, and "could not read" is never "no such ticket". Not yet run live. Still on fixed
  assumptions: the PR host, CI and protection reads, stack and command detection, the QA
  signals' reads.
- 0.9.0 (2026-12-02), setup from the project's own word (D79): ticket rules come from written
  rules in the repo or in Jira first, then the pattern in the team's latest tickets (everyone's,
  shown as a few plain sentences to confirm), then the person, godmode's basic ticket template
  offered first, or no rules; setup reads the person's own standing rules before its summary,
  so a rule against AI attribution wins and a rule holding commits for their ask becomes one
  question (agents commit once they say go, dated, or a dialog before each commit, push or PR);
  and setup asks who gives the last review before a merge (a person, godmode's reviewer, or
  none), with godmode's agents never approving nor submitting a GitHub review where a person
  does. Not yet run live.
- 0.8.3 (2026-11-23), the PM starts on its own: a `/godmode` command whose answer leaves the
  PM instructions (switch-on into setup, coding or change-setup, `/godmode setup`, an
  `/godmode audit` with findings, leaving a change-setup) starts the PM's turn with one short
  prompt, sent from a timer right after the command, since the engine refuses
  `$.prompt.submit` from the command's own hook. The instructions stay in the command's
  hidden context, and the prompt hook adds no role reminder to that prompt, so nothing is
  said twice. A command with nothing for the PM (`off`, `report`, `try`, `reset`, `/godmode`
  while on) starts no turn. godmode never stays on where its tools cannot work: a setup
  that does not finish (a question dismissed, the summary's confirm dismissed, the setup
  agent ending or stopped before `setup_finish` saved) turns it off at once, saying
  "Setup didn't finish, so godmode is off"; so does coding or change-setup mode whose note
  is gone (at the next prompt). Off, it injects no role, instructions or per-prompt check,
  and the pane and indicator go. The person's own close of the side pane (a `ui.close`
  with origin `person`; godmode's own close is origin `plugin`) is "godmode off" too,
  ending a change unsaved; the band stands in only for a pane the terminal cannot place.
  The relay of unanswered setup questions through the PM is gone with it: answers the
  person already gave still pass as `given`.
- 0.8.2 (2026-11-23), `/godmode reset`: the person's command that lists every trace godmode
  left in the current project (the setup note and godmode's folders in every storage mode,
  the tracker's side files, the files setup wrote, its `.gitignore` and `.git/info/exclude`
  lines, its store keys and this session's state, a running try, its ticket worktrees and
  their local branches), asks "Wipe all of this?" with Wipe or Cancel, and wipes only on
  Wipe. A worktree with uncommitted or unpushed work is kept and said so. Convention files
  the team already had are never touched: setup now records the files it wrote in the note
  (`written`), and a note from before 0.8.2 has only `project-rules.md` and
  `ticket-filing.md` known as godmode's outside its own folders. In committed storage the
  deletions stay in the working tree for the person to commit. godmode turns off and the
  side pane closes. A project never set up has nothing to wipe.
- 0.8.0 (2026-11-23), godmode follows the project's rules (D78): setup asks two questions
  first, Who (alone or with others) and Care (careful asks before risky actions, not
  careful just acts), after a silent scan that also reads branch protection, CI files,
  how PRs land and the history's attribution habit. They pre-fill every other answer; one
  summary shows each value with its source (scan, a pre-fill, or "?"), only the "?" items
  are asked, each with an answer that leaves no rule, and the person saves or changes
  something. Setup writes `project-rules.md` into the conventions folder from the note,
  again on each save; a hand edit is carried back through change-setup with a yes, and
  its "Your own rules" section is kept. Merge conditions are the project's list
  (approvals from others, green CI, up to date, people's QA; possibly empty), checked live
  on every PR whoever made it; godmode's review, QA agent and fix rounds apply only to its
  own PRs before it marks them ready. A PR godmode did not make has its ticket read live
  from the key in its branch or title, never linked or recorded. Risky actions (merge,
  force-push over pushed work, deleting branches or tickets, closing or approving PRs,
  others' PRs or tickets) ask first under "careful", the person's ask recorded with
  `allow_once` as the yes, and run under "not careful"; ownership is read live with a
  retry, never from a cached failure. The thin main thread refuses only actual work, and
  the person's ask unlocks it for one message. No refusal suggests switching a rule off.
  `update` and `/godmode audit` offer Who and Care to older notes and map their code
  review, QA and CI answers onto the merge conditions, shown on the summary for a yes.
  A fourth on-indicator, the side pane (`pane`), is godmode's own pane (id `godmode`, its
  own state keys), independent of the dispatch panel: the dispatch panel's look (Active
  and Finished tabs, agent and shell cards, usage bars) under a red GODMODE header, with
  godmode's sections when they have content (what waits on the person, the tickets with
  their status, a running try with its link), each agent card naming its role and ticket.
  It opens at every switch-on in any mode, closes on `/godmode off`, falls back to the
  band when it cannot be placed, and stays closed when the person closes it until the next
  switch-on. Tickets come from godmode's own records on each prompt and after each ticket
  change, with no network polling.

- 0.7.2, required human code review (D77): a team question (`humanReview`, with the
  approval count and named reviewers, defaulted from GitHub branch protection when it can
  be read). After godmode's clean review the PR is marked ready and named reviewers are
  requested; the merge waits for the approvals at the PR's current commit (never the
  author's or the person's own, GitHub's `reviewDecision` followed where it exists) and for
  QA. The per-prompt check reports code review. A code-review approval is never a QA pass.
- 0.7.2 (2026-11-23): the ticket-rules scan is a fixed checklist (D76): issue type per kind
  of work, placement and sprint naming, parent, assignee, fields per type (Jira-required,
  habit, template text), title, description template, labels and components when used;
  answered from the person's own tickets first, the team's where theirs say nothing, "?"
  asked, never guessed. The sprint is read from `customFields` by label too. Every
  multi-line text goes out one `$.ui.log` line at a time, and every question on one line.
  Dry-run against the real board before release: on the "Atlassian MCP" server the scan
  reads slim fields first, learns the custom field ids from one ticket per type, then
  reads those fields by key; placement names each type's sprint pattern, and the parent is
  read per type.
- 0.7.1 (2026-11-23): `/godmode audit` (D75) checks the saved setup in place, mid-session
  and after `/reload-plugins`: the answers through the answer rules and live checks (the
  `check` topic's code), drift (stale commands, a missing base branch, conventions files
  gone or edited, missing ticket rules on Jira, a worktree folder that cannot be made),
  what is new since the note's version, and scan suggestions. It reads only; fixes go
  through change-setup on the person's yes. The next prompt after a version change
  suggests it once per version. Also fixed after a live scan failed: every Jira read goes
  through one size guard (a result too large for the session becomes a short typed error,
  never the saved-file notice), the board scan reads only the fields it needs in pages of
  10 and halves a page that is too large, dialogs show errors as one plain sentence with
  long text in a log line above, and a failed scan offers explaining first.
- 0.7.0 (2026-11-23), after the first live test (D74): one answer-rule table for every
  setup answer, at save and at read, with a `check` topic in `/godmode setup`; setup checks
  Jira, `gh` and `package.json` before saving and reports what was saved; the Atlassian
  MCP server's wrapped site list is read; QA free text maps to signals and `pr-merged` is
  a signal; the permission tiers are gone (free writes, controlled actions unlocked by the
  person's ask through `allow_once`, an approval setting); the PM starts the app when
  asked; the PM runs on Fable (Opus when Fable is unavailable) and agents on per-role floors;
  a Jira ticket is the person's own when godmode filed it or their account created it;
  Jira ticket-filing rules are learned from a board scan the person confirms, or from
  their words, kept as `ticket-filing.md`, and followed by `ticket_create`.
  Not yet run live.
- Built: M0 (`spikes.md`), M1 (0.1.0 to 0.4.0) and M2 (0.5.0).
- M3 is built and reviewed: Step 13 (the QA modes, every part from 13.0 to 13.7), Step
  7's fix-round limit, Step 5's Jira and Other backends, and Steps 8, 9, 10 and 11. The
  order under "What comes next" is done.
- D69–D73 replaced QA on or off with four QA modes. The questions they left are settled
  by build defaults, in the log's entry "QA modes: build defaults (2026-11-16)". They are
  not decisions, and Gael can overrule any of them.
- Left, in order: the parts of Step 12 that ship it (the version bump, the marketplace
  entry and the README), then the first full live test (`LIVE-TEST.md`), then the rest
  of M4 (the dogfooding), and last Step 14.
- Known limits:
  - context7 connects in every session, even while godmode is off. A server the manifest
    lists joins each session at its start and the API cannot defer it, so godmode only
    refuses its tools while off.
  - `plugin.json` has no `privacyPolicyUrl` yet: context7 links no privacy policy of its
    own.
  - `/godmode try` does not run on Windows: it needs `/bin/sh` and process groups.
  - On resume, telling that a dev agent stopped to ask the person something is a
    heuristic, read from the agent's last report.

## What comes next (M3 order)

Each item says what it waits on. Tests come with each item, not at the end.

0. **13.0** tell the PM the project's QA mode. It waits on nothing, and goes first because
   it fixes a gap 0.5.0 already has.
1. **Spike 10**: can hook code call the Jira tools. It waits on nothing, and its answer
   shapes 13.6 and the Jira backend.
2. **13.1** setup answers and types, and **13.2** the `qa` ticket status. Neither waits
   on the other.
3. **13.3** loop gating per QA mode, after 13.1 and 13.2.
4. **Step 7's rest**: the stop after too many fix rounds (D56), after 13.3, since a
   human QA fail counts towards it (build default).
5. **13.4** the PM and QA agent briefs, after 13.3.
6. **13.5** the prompt-hook check, after 13.2; then **13.6** the signals, after 13.3 and
   13.5.
7. **13.7** the staging fix ticket, after 13.6.
8. **Step 5's Jira and Other backends**, after spike 10 and 13.2: they map the `qa`
   status and read the pass status (D70).
9. **Step 8**: `/godmode report` with the tickets waiting on QA (D70), after 13.6; and
   resume, which must not restart a ticket waiting in `qa`.
10. **Step 9**, `/godmode try`. It waits on nothing; bot QA starts the app the same way.
11. **Step 11**, change-setup, after 13.1, so a project can change its QA mode later.
12. **Step 10**, context7. It waits on nothing.

Then M4 (Step 12), and last, Step 14: make the GitHub page pretty.

---

## Step 0 — Spikes (verify before building)

Each is a small throwaway mod or a grep in the API types. Record the answers in
`.claude/rules/knowledge.md`.

1. A plugin can ship `skills/`, `agents/` and `.mcp.json` next to its hooks module, and
   they load together (needed by D2, D40, D41).
2. `$.agent.register(spec)`: which fields an agent type takes (prompt, tools, model), and
   whether a spawn's model can be set per dispatch (D39, D62).
3. `prompt.compose`: adding the PM's role to the main thread's system prompt only while
   godmode is on (D12, D63).
4. `tool.call`: telling the main thread (no `agentId`) from agents, and answering with
   deny or ask (D18, D63). Whether "ask me" can be expressed by a hook or needs the
   engine's own permission prompt.
5. `$.tool.register`: tools the model can call, for the ticket tools (D24).
6. `$.process.run`: running `git` and `gh` from the mod's code, for the contention sweep
   and verdict checks (D38, D47).
7. `agent.spawn` rewrite: adding the held-files list and worktree path to a dev brief
   (D38).
8. Whether `dependencies` installs a dependency automatically (no longer needed since
   D43; note the answer only).
9. (Run during Step 3, see `spikes.md`.) Whether a subagent can ask the person, and how
   an agent the mod spawns runs.
10. (For D73, not run yet.) Whether hook code can call the Jira tools: the Atlassian
    connector's tools from a `prompt.submit` hook, for instance through `$.tool.call`,
    and the same for an "Other" tracker reached through a connector. The answer decides
    whether the prompt hook reads a Jira ticket's status itself or tells the PM to check
    it.

## Step 1 — Skeleton (D12, D27, D44, D45, D46)

- `plugin.json`, `hooks/hooks.json`, `hooks/register.tsx`, `types/index.d.ts`.
- Commands: `/godmode` (on; no effect when already on), `/godmode setup`, `/godmode off`,
  `/godmode report`, `/godmode try <ticket>`.
- Session state: `isOn`, `mode` (`setup` | `change-setup` | `coding`).
- Switching on is quiet (D46).
- Tests: each command's effect on state.

## Step 2 — Storage and the setup note (D19, D20, D60, D61, D62)

- Three storage modes: committed, in-repo gitignored, outside the repo (`~/.claude/`).
  Gitignored mode adds its paths to `.gitignore`.
- Project identity, so the note is found in every mode (repo's first commit; folder path
  without git — an implementation detail per D20).
- The note: godmode version, answers, storage mode, conventions files and a fingerprint
  of each.
- On `/godmode`: no note means setup mode; a note means coding mode; an edited
  conventions file is re-checked alone; an older godmode version prints the one-line
  update notice (D60).
- Committed mode splits shared and personal files (D61); the shared part holds minimum
  models per role (D62).
- Tests: each mode reads back its own note; fingerprints catch an edit; the version
  notice.

## Step 3 — Setup mode (D3, D8, D9, D14, D15, D18, D23, D29, D32, D34, D54, D59)

- Runs in a **setup agent** (Opus, D33, D39) so the main thread stays clean.
- **Scan first** (D29): language and stack, build, test and start commands, git and git
  host, existing conventions files (`CLAUDE.md`, `AGENTS.md`, `.claude/rules`, standards,
  ADRs), whether there is a runnable UI.
- No git: refuse and offer `git init`; git with no reachable PR host: local branches
  (D54).
- **Questionnaire** (multiple choice, AskUserQuestion): only the gaps, plus permissions
  preset (D18), storage (D19), tracker None / Jira / Other (D23), attribution (D15), QA
  on or off (default on only with a runnable UI, D34). Never asks about reference repos
  (D59). D69 replaces the QA on or off question with four QA modes (Step 13.1).
- **Conventions** (D3, D30, D31, D32): none → write the preset for the scanned stack;
  solid → adopt as they are and fill missing required pieces; weak → show what would
  change and why in a line or two, wait for yes, improve in place.
- Writes the note (step 2).
- **Built in 0.5.0** (see the log's "Step 3, setup mode, as built"): `/godmode` with no
  note tells the PM, through its reply's hidden context, to dispatch `godmode:setup`
  (a mod-spawned agent runs non-interactive, spike 9). The agent works through five
  godmode tools: `setup_scan`, `setup_questionnaire` (asks through `$.ui.ask`, since a
  subagent has no AskUserQuestion), `setup_confirm`, `setup_write_preset`,
  `setup_finish`. The scan is code (`hooks/scan.ts`); the questions are data
  (`hooks/questionnaire.ts`), including `gitHost` when `origin` is not a reachable
  GitHub and the on-indicator (D68). Templates are read by listing `templates/required`,
  `templates/optional` and `templates/presets/<stack>/` at run time; stack notes fill
  `{{languageNotes}}` and `{{testingNotes}}`. The PM's role from `agents/pm.md` reaches
  the main thread as context (D64), and its agent type is hidden.

## Step 4 — Bundled content (D2, D30, D31, D40, D42)

Copied in and generalised; nothing depends on Gael's skills being installed.

- **Role prompts** (`agents/`): PM, dev, reviewer, setup, researcher, QA (D33). From the
  reference loop's agent definitions and PM rules, with every project-specific part
  removed.
- **Convention templates**, required: agent rules (`AGENTS.md` + short `CLAUDE.md`),
  coding standards per language, git workflow (from `multi-claude-workflow.md`), testing
  rules (red-check, extend before adding), quality gates, review checklist (standards +
  spec), ticket template (the reference loop's `write-ticket` shape), PR template, decisions log.
- **Optional templates**: project map and glossary, security rules, knowledge file, docs
  style, design conventions (UI only).
- **Skills** generalised from skills-tinky: `claude-md-architect` (add AGENTS.md support,
  stack-neutral templates), `standard-maker`, `adr-writer`, `change-advisor`;
  `test-writer` made multi-language; the design suite only for UI projects.
- **ponytail** text with its MIT notice; **karpathy-skills** not copied (no licence) —
  godmode's own rules cover the same pitfalls (D42).
- Text rules for judgement work (D38): writing tickets, reviewing, fix-round briefs,
  red-checking, classifying red CI, when to ask Gael, delegating from the main thread.

## Step 5 — Ticket layer (D10, D23, D24, D25, D50)

- Four tools: create, move, list, comment. The PM and agents use only these.
- Backends:
  - **None**: one markdown file per ticket in `tickets/`, ids `T-1`, `T-2`, …, a short
    header (status todo / doing / review / done, blocked by, branch, PR, visible change),
    done tickets moved to `tickets/done/`; list reads headers only. D69 adds a `qa`
    status between review and done (Step 13.2).
  - **Jira**: through the Atlassian connector. It also maps godmode's `qa` status onto
    the board and reads the pass status setup asked for (D70); whether a hook can call
    it is spike 10.
  - **Other**: the mapping found at setup (connector or CLI), saved in the note; if
    unreachable, say what is missing, never fall back silently. The same `qa` status
    and pass status apply.
- Tests: the markdown backend end to end; a fake backend for routing.

## Step 6 — Git host layer (D54, D55)

- PR actions: open draft, review comment, mark ready, merge, list open PRs and their
  files.
- Backends: GitHub through `gh`; Other through the mapping found at setup (`glab`, a
  connector); local branches when no host is reachable (review on the branch, no PR).

## Step 7 — Loop hooks (D35, D36, D37, D38, D47, D48, D53, D56, D58, D62, D63, D66)

Every block says why and what unblocks it; every rule is a setting (D37).

- **Permissions**: the four presets gate tool calls; attribution setting (D15, D18).
  "Ask me" asks the person directly with `$.ui.ask`, never through Claude Code's own
  permission check (D66).
- **Thin main thread** (D63): the PM may talk, use ticket tools, dispatch and run quick
  status checks; heavier work is blocked with "dispatch a researcher or a shell".
- **Dispatch**: only tickets Gael said go for; the PM confirms which it understood
  (D52); agent cap 5 (D58); minimum models (D62).
- **Contention**: the mod lists every open PR's files and adds them to the dev brief
  (D47); an edit to a held file is blocked mid-work (D48); a dev agent cannot edit
  outside its worktree.
- **Flow** (D35): draft PR opened → review starts automatically → fix rounds until
  clean, each re-reviewed at the new commit → QA if the ticket's "visible change" is yes
  → fixes if needed (reviewer re-checks changed lines, QA re-tests what it flagged) →
  ready for Gael. Since D69 this is the `bot` QA mode; the other three modes are in
  Step 13.3.
- **Fix-round limit**: after 3 on one ticket, stop and ask (D56). A human QA fail
  counts too (build default).
- **Merge**: PRs always drafts; no ready or merge without a clean verdict at the PR's
  current commit; auto-merge off unless Gael says so (D53). In `human-pr`, also no
  ready before QA passes (D69, Step 13.3).
- M1 needs: permissions, thin main thread, dispatch, contention, drafts, review start,
  verdict-at-commit. The rest lands in M3.

## Step 8 — Report, resume, update notice (D44, D57, D60)

- `/godmode report`: setup check, open PRs and their files, tickets ready to build, two
  or three suggested next. Since D70, also the tickets waiting on QA and the latest
  signal for each, read the same way as the prompt-hook check (Step 13.5).
- Resume on `/godmode`: tickets in progress matched with worktrees, branches and PRs;
  one line per resumed ticket. A ticket waiting in `qa` is not in progress: it restarts
  no dev work and gets no resume line, and `/godmode` shows no QA results (D46, D57); the
  next prompt's line and the report carry them (build defaults).
- Update notice from the note's version (step 2).

## Step 9 — `/godmode try` (D49)

- Starts the ticket's worktree with the project's start command on a free port and
  gives the link; skipped when the project has nothing to run.
- Bot QA starts the app the same way (the start command, a free port), so the two can
  share that code.

## Step 10 — context7 (D41)

- Shipped as a connection the plugin sets up (pending spike 0.1).

## Step 11 — Change-setup mode (D21, D22)

- `/godmode setup` opens a conversation; the main thread applies the change (e.g. adding
  Jira after two months) to settings and conventions, then updates the note.
- Changing the QA mode or its signals goes through here too (D69). What happens to
  tickets already in `qa` when the mode changes: they leave `qa` only with a recorded
  pass, whatever the new mode (build default).

## Step 12 — Ship

- `claude plugin validate`, `claude plugin test`, `tsc`, per the repo's `CLAUDE.md`.
- Dogfood on two unlike repos: a small non-web project (e.g. a Python CLI) and a web
  app. Then a repo with existing conventions, to exercise adopt and improve-in-place.
  At least one of them runs in a human QA mode, to exercise the wait on QA (D69–D73).
- README section, marketplace entry, version 1.0.0. The README recommends installing
  dispatch-panel too (D43).

## Step 13 — QA modes (D69, D70, D71, D72, D73)

QA is one of four modes per repo, asked at setup: `human-pr`, `human-staging`, `bot` and
`none` (D69). This replaces QA on or off (D34). It is part of M3, in the order under
"What comes next". Each part names the build defaults it follows, from the log's entry
"QA modes: build defaults (2026-11-16)". They are not decisions; Gael can overrule any.

0. **Tell the PM the QA mode.** First, and a fix for a gap that exists in 0.5.0: on a
   coding-mode `/godmode` the PM gets `agents/pm.md` but never the project's QA answer,
   so after the setup session it cannot know whether QA is on. Add a "QA mode: X" line
   to the coding-mode context and to the setup report (`register.tsx`, `role.ts`). Until
   13.1 lands, X reads the old on/off answer as `bot` or `none`. Waits on nothing.
1. **Setup answers and types.** Replace the `qa` on/off question with D69's order: human
   QA first, then where the humans test (on the PR or on staging), or else whether a bot
   QA is needed. In the human modes, also ask whether a bot pass runs first (D71) and
   which pass signals to watch besides being told: a ticket moved to the board's pass
   status (its exact name) and a PR approval from named QA people or a team (D70). The
   scan's runnable-UI finding only suggests the defaults. The answers go into the note
   and its types. The mode is shared, since it replaces D61's shared "QA on or off".
   Default: the bot pass, the pass status and the named people are shared, like the
   mode. With Jira or Other, setup also asks the board's "waiting for QA" status, offering
   its statuses when it can read them. The board-status signal is not offered with
   tracker None, and the PR-approval signal only on GitHub.
   **Projects set up before D69 must keep working.** Their note holds `qa: true` or
   `false`; the code reads `true` as `bot` and `false` as `none`, so an update never
   breaks a project, and a test loads a note written by 0.5.0. The update notice (D60)
   then offers the new questions; nothing changes until Gael says yes. Applying them
   needs change-setup (Step 11), so until that is built the notice can only be answered
   by a full setup again.
2. **The `qa` ticket status.** Add `qa` between `review` and `done` in the ticket tools,
   the markdown header and the tools' schemas (D69). A ticket in `qa` stays in
   `tickets/`, not `tickets/done/`, and the default list shows it. Waits on nothing.
3. **Loop gating per mode.** Waits on 1 and 2. After a clean review, and the bot pass
   when it is on:
   - `human-pr`: the ticket moves to `qa`; `gh pr ready` and merge are refused until a
     QA pass is recorded; a fail starts a fix round (D69, D70);
   - `human-staging`: the merge stays allowed on Gael's go (D53), and after it the ticket
     goes to `qa`, not `done` (D69);
   - `bot`: Step 7's flow (D35);
   - `none`: straight to ready.
   Defaults: Gael's word is recorded as a `qaResult` field (passed or failed, at the PR's
   commit) that only the main thread sets with `ticket_move`, like `ready`; a pass holds
   only at that commit; a ticket with no visible change skips human QA too (D36); a human
   fail counts towards the fix-round limit; a ticket leaves `qa` only with a recorded
   pass, whatever the mode.
4. **The PM and QA agent briefs.** Waits on 3. `agents/pm.md` gets the flow per mode;
   `agents/qa.md` also covers the pass before the human testers (D71); a text rule says
   what the PM does with the prompt-hook line, including checking Jira itself when the
   hook cannot (D73). Default: after a human fail, review re-checks the changed lines,
   the bot pass (when on) re-tests what the testers flagged, then the ticket goes back to
   `qa`, and the PM tells the testers what failed and what changed.
5. **The prompt-hook check (D73).** Waits on 2. On each prompt, the `prompt.submit` hook
   reads the tickets in `qa` from the ticket store, never from the PM's memory, and adds
   one fresh line per ticket, so compaction cannot lose it. The first version says
   "still waiting" only. Defaults: with Jira or Other, godmode keeps its own list of the
   tickets it moved to `qa`, in the personal settings, and the hook reads that; each
   ticket's answer is kept 5 minutes on disk, each `gh` call stops after 3 seconds, and
   at most 10 tickets are checked per prompt, the rest reading "still waiting, not
   checked".
6. **Signals.** Waits on 3 and 5. Being told by Gael always counts (D70). The hook reads
   what it can reach itself: a PR approval from the named people through `gh`, and a
   markdown ticket's status from disk. A Jira status depends on spike 10: either the
   hook reads it, or its line tells the PM to check (D73). A fail starts a fix round in
   `human-pr`, and part 7 in `human-staging`. Defaults: a fail is a "changes requested"
   review from the named people, or the ticket moved out of the waiting status to
   anything but the pass status, with the tester's latest comment as the reason (none:
   the PM asks Gael); check here that GitHub takes a review on a draft PR, and if not,
   setup drops the PR signal from `human-pr`; the PR signal exists only on GitHub; in
   `human-staging` an approval on the merged PR is ignored; the PM's Jira check goes
   through the ticket list tool, which D63 already allows.
7. **The staging fix ticket (D72).** Waits on 2 and 6. A fail after the merge opens a
   new ticket that links the original and carries the tester's reason. Defaults: it waits
   for Gael's go like any ticket (D52), and the PM tells Gael it filed it; it goes
   through the repo's QA mode like any ticket; the original stops being watched once the
   fix ticket is filed, and closes when the fix ticket passes QA.
8. **Tests**, written with each part: the questionnaire for each answer; the `qa` status
   in the markdown backend; the gate per mode (ready refused in `human-pr` without a
   pass or at a later commit than the pass, merge allowed in `human-staging`); the prompt
   line from a ticket store on disk, with `gh` answered beneath the plugin; a fail
   opening a linked ticket that is not marked ready.

---

## Step 13b — Learned rules for the remaining areas (after D83)

D83 made godmode learn its own rules about the tools a project uses (learn, check on a real
answer, save, learn again when it stops matching). Only the ticket tracker works that way
so far, and only Jira. Still to convert, each to the same mechanism:

- **More ticket trackers.** The digging instructions are written for Jira: finding the
  connector, the search language, the status mapping. Another tracker can be read but not
  written to. Each tracker gets its own instructions; the mechanism stays shared.
- **The PR host.** godmode assumes GitHub through the `gh` command line for every PR read
  and write.
- **CI and branch protection.** Where the checks live and how protection is read are fixed.
- **Command detection.** The test, build and start commands are found from fixed places per
  stack, as are the commit hooks and branch names.
- **QA signals.** How a QA pass or fail is recognised (labels, comments, statuses) is fixed.
- **Custom fields in the ticket-rules scan.**

---

## Step 13c — Documentation check at the end of a loop (D84)

Built in 0.11.0; not yet run live. After the review passes and before the merge, a
documentation step runs on every ticket.

- **Where the docs are.** Setup finds where the project keeps its documentation (in the
  repo, a wiki, a page tool) by itself and saves it as a learned rule. It asks only when it
  finds none.
- **The documenting rules.** godmode follows the project's own documenting rules when it
  finds some (a docs guide, a contributing section, the shape the existing pages share).
  When it finds none, it writes its own rules into its conventions and follows those, as it
  does for every other area.
- **The check.** The step compares the change with the documentation and lists what is now
  out of date and why.
- **The update.** A dev agent writes the updates into the same PR, following the
  documenting rules. The reviewer reads them like the rest of the change.
- **Outside the repo.** A project may keep documentation outside the code, in a page tool
  such as Confluence, and it may not be technical (implementation notes, for example).
  Setup asks whether the project has such documentation and wants godmode to keep it up to
  date, and in which tool. These pages cannot go into the PR, so godmode writes the updates
  straight into that tool, by itself, following the documenting rules.

How it is built:

- `hooks/docs.ts` finds the documentation and its rules, holds the step's settings and
  records, and says what a gate still waits on. `hooks/docs-step.ts` serves the four tools:
  `docs_check` (the reviewer), and `docs_pages`, `docs_publish` and `docs_done` (the docs
  agent). `hooks/page-needs.ts` and `hooks/docs-pages.ts` reach the page tool through
  learned rules, and find the place at setup.
- The check counts only at the commit it was made at, like a verdict, so the documentation
  update is reviewed and checked again at its own commit.
- Still to do: hints for page tools other than Confluence; the report's line for a failed
  outside write; a PR host other than GitHub for "has it merged".

---

## Step 14 — Make the GitHub page pretty (last step)

An idea of Gael's, not a decision yet: once godmode works end to end, give its GitHub
page something visual that explains it at a glance.

- Counted already: a diagram of the whole loop (idea, ticket, go, dev, draft PR, review,
  fix rounds, QA, ready, merge), drawn for the README.
- Before building anything, invite Gael to reflect on what else would be nice on the
  page (for example a short screen recording, a picture of the panel and the indicator,
  a "what you get" section). Decide together, one point at a time.

---

## Risks

- **Hook gaps** (spike 0.4): settled. "Ask me" is expressed by a hook: godmode's
  `tool.call` hook asks the person itself with `$.ui.ask` and never returns a `tool.check`
  "ask", which auto mode could approve without them (D66). godmode writes no Claude Code
  permission settings. Still open: one interactive check of how a subagent's question
  shows in a live session.
- **Content weight**: `senior-dev` is about 39k words; bundle only what the roles read.
- **Stack coverage**: coding standards and test rules need a language-neutral base plus
  per-language notes; start with the languages the dogfood repos use.
- **Thin main thread too strict** (D63): the "couple of files" threshold is a setting to
  tune during dogfooding.
- **A slow prompt** (D73): the QA check runs on every prompt, so each waiting ticket's
  `gh` call adds to the wait before the model answers. 13.5's defaults bound it.
