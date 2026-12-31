# tinky-claude-mods

Claude Code mods: plugins that change Claude Code's own interface or behaviour through
function hooks. This repository holds several mods, one folder each.

| Mod | What it does |
| --- | --- |
| [`dispatch-panel`](dispatch-panel/) | A side panel listing dispatched agents and background shells, with their purpose, input and output tokens and duration, in Active and Finished tabs, coloured by what each agent is doing. In the desktop app, expandable cards and a details pane with each agent's brief, steps, files and tokens. |
| [`godmode`](godmode/) | An agentic development loop for any project, solo or with others: a PM main thread files tickets and dispatches dev, review, QA, docs and research agents. It follows the project's own rules (merge conditions, QA, tickets, conventions), set up from two questions and a short summary and kept in a plain-language rules file, and asks before risky actions only if you want it to. Its own side pane, one of four ways to show it is on, lists what waits on you, its tickets and its agents. Being tested; expect changes. |

## Installing on a new machine

The repository is a marketplace (`.claude-plugin/marketplace.json`), so the mods install
from GitHub with no clone.

**1. Add the marketplace.** At a Claude Code prompt:

```
/plugin marketplace add tinkybeatz/tinky-claude-mods
```

**2. Install a mod.** Still at the prompt:

```
/plugin install dispatch-panel@tinky-claude-mods
/plugin install godmode@tinky-claude-mods
```

Pick the **user** scope so it loads in every project. The mod runs at once, with no
restart.

Use the `<mod>@tinky-claude-mods` form. `/plugin install dispatch-panel --marketplace …`
is ignored by some versions, which then search the default marketplace and answer
`Plugin "dispatch-panel" not found`.

**3. Use the fullscreen layout, so the panel docks on the right.** Claude Code draws a
panel on the right only in its fullscreen layout, in a window at least 110 columns
wide. Otherwise the panel sits above the input bar. The layout is chosen when Claude Code
starts, so a mod cannot change it. In a normal terminal, run once:

```sh
echo 'export CLAUDE_CODE_NO_FLICKER=1' >> ~/.zshrc
```

(`~/.bashrc` for bash.) Then open a new terminal window and start `claude`. Every new
window keeps the setting. Inside tmux, Claude Code uses the other layout by default, so
start it outside tmux. A window narrower than 110 columns puts the panel back above the
input bar until it is widened.

**4. Updating.** An installed mod runs the copy made when it was installed. To get a newer
version:

```sh
claude plugin update dispatch-panel@tinky-claude-mods
```

Then restart Claude Code (or run `/reload-plugins` in an open session). `/plugin` →
**Installed** also has **Update now**. Since 0.8.0, godmode's setup starts with two questions,
alone or with others, and careful or not, then shows one summary of what it found and
pre-filled, with where each value came from, and asks only what is left. A PR merges on the
conditions the project sets (approvals, green CI, QA, or none), checked live on every PR,
and the rules are kept in plain language in `project-rules.md`, which you can edit. Older
setups keep working; `/godmode setup` offers the two questions and maps the old answers
for your yes. godmode shows that it is on with its own side pane by default, or with a mode
label, a hint tag or a band (what waits on you, its tickets, a running try, its agents and shells);
change it with `/godmode setup`. Since 0.9.2, the setup summary and the other lists godmode
asks you to confirm show in that side pane, with a short head in the question's dialog,
instead of many lines above the prompt. While godmode's side pane is up, the dispatch panel steps
aside, and it comes back afterwards.
Since 0.9.0, setup also asks who gives the last review before a PR merges: a person (godmode's
reviewer reviews first and posts its findings as a PR comment, then a person approves on
GitHub; godmode never approves), godmode's reviewer, or no review. It reads your own standing
rules (your global `CLAUDE.md`, the project's `CLAUDE.md`, `CLAUDE.local.md` and
`.claude/rules`) first, so a rule of yours against AI attribution wins, and a rule that holds
commits for your explicit ask becomes one setup question instead of a clash afterwards. Ticket
rules come from the project's own word first: written rules in the repo or in Jira, then the
pattern in the team's latest tickets, shown as a few plain sentences to confirm, then your
answer, with a basic ticket template offered first.
Since 0.9.1, ticket branches follow the project's own naming, as a pattern such as
`{KEY}-{slug}` (`PROJ-123-short-description`): setup reads it from a commit hook that takes
the ticket key out of the branch, a doc that states it, or the shape of the team's recent
branches, and asks only when none shows one. godmode treats as its own only the branches it
recorded making. `/godmode setup` (topic `branches`) changes the pattern.
Since 0.10.0, godmode writes its own rules about the tools a project uses instead of
shipping them: how it calls the tracker and where each field sits in the answer is learned
from the tools connected to your session, checked on a real answer and saved for the
project, then learned again by itself when a tool or an answer changes (one line in the
transcript says so). Setup finds the Jira site, project and statuses itself, from a link
you paste, a name you say, or the ticket keys your branches and commits already use, and
shows what it found once; it no longer asks for a project key. `/godmode audit` lists the
learned rules and checks each read against the tracker.
Since 0.11.0, a documentation step ends each of godmode's PRs. Setup finds where the
project's documentation lives (docs folders, READMEs, API descriptions, decision records)
and the documenting rules it states, without asking; where the project states none,
godmode writes its own into the conventions and follows those. After its review passes,
godmode's reviewer lists each document the change made out of date and why, the dev agent
updates them in the same PR, and the PR is marked ready only once the documentation is
current at its commit. Setup asks one thing: whether the project keeps documentation
outside the code for godmode to keep up to date (pages in a tool such as Confluence,
technical or not). Paste a link, name the place, or say no; godmode finds the rest and
shows it once. After each merge it writes there by itself, logs one line per page with its
link, and never deletes a page; a write that fails blocks nothing. A project set up before
0.11.0 keeps the step off until `/godmode setup` (topic `docs`) turns it on. Confluence,
through the Atlassian connectors, is the only page tool tried so far.
Jira is the only ticket tracker godmode works with for now. The learning itself is general,
but the instructions it digs with (how to find the connector, how to search, how statuses
map) are written for Jira; another tracker could be read but not written to. More trackers
are planned.
After a godmode update, `/godmode audit` checks
each project's saved setup against the new version and the project as it is now, in the
open session; it changes nothing until you pick the fixes. `/godmode reset` wipes every
trace godmode left in a project (its note, the files its setup wrote, its ignore lines, its
records, a running try, and the worktrees it made that hold no unpushed work) after listing
them and asking once; your own files, commits, branches, PRs, tickets and the team's
conventions are never touched, and in committed storage the deletions are left for you to
commit.

### When it does not work

| What you see | Why | Fix |
| --- | --- | --- |
| `/plugin` → **Errors**: `Failed to load hooks from …/hooks.json` … `expected record, received undefined` | This machine's Claude Code has mods switched off, so it reads `hooks.json` in the older hooks format | Run `claude -p "Reply with the single word ok." --model haiku` once so Claude Code refreshes its settings, then quit and restart it. If the error stays, the logged-in account does not have mods yet. `claude update` if the version is old. |
| `Plugin "dispatch-panel" not found in … marketplace` | The marketplace was not added, or the `--marketplace` flag was ignored | Steps 1 and 2 above, with the `@tinky-claude-mods` form. |
| Adding the marketplace is refused | An organization's managed settings restrict marketplaces | An admin has to allow it. |
| The panel is above the input bar | Main-screen layout, tmux, or a narrow window | Step 3. |
| Some features never react (on a work login) | Where an organization manages Claude Code, some hooks of plugins a person installs are skipped | An admin lists the plugins in the managed settings. |

### From a local clone (developing)

To run a mod straight from a clone, so every edit is picked up: add its folder to
`CLAUDE_CODE_PLUGIN_DIRS` in the `env` block of `~/.claude/settings.json`. Separate
several folders with `:`.

```json
"env": {
  "CLAUDE_CODE_PLUGIN_DIRS": "~/Documents/GAEL/AI/tinky-claude-mods/dispatch-panel"
}
```

New sessions load the mod, and a session reloads it when its files change. A session
that was already running when the setting changed does not pick it up.

For one session only:

```sh
claude --plugin-dir ~/Documents/GAEL/AI/tinky-claude-mods/dispatch-panel
```

Do not install the same mod from the marketplace and from a clone at once.

## dispatch-panel

The panel opens by itself in a terminal at least 144 columns wide, docked on the right in
the fullscreen layout (see step 3 above). Elsewhere, open it with `/dispatches`.

While `godmode` is on in the same session with its side pane as the indicator, the panel
closes itself, since godmode's pane lists the same agents and shells. It comes back when
godmode turns off or switches to another indicator, unless you had closed it yourself.
`/dispatches` still opens it meanwhile.

| Command | Effect |
| --- | --- |
| `/dispatches` | Opens the panel. |
| `/dispatches active` / `finished` | Opens the panel on that tab. |
| `/dispatches clear` | Drops finished rows. |
| `/dispatches clear all` | Drops every row, active ones included. |
| `/dispatches width <columns>` | Sets the panel's width, remembered across sessions. |

While the panel has focus, `a` and `f` switch tabs.

In each tab, rows are grouped into an **Agents** section and a **Shells** section; click a
section's header to collapse or expand it.

Only work the main thread started gets a card of its own. An agent or shell that a
dispatched agent started is listed inside that agent's card as an indented line (`├` and
`└`, one step deeper per level), with its own status mark, activity tag (`[shell]` for a
shell) and duration. The card stays in Active while anything in it still runs, and its
token line adds `sub in` and `out`, the tokens of every agent listed inside it. An
agent counts as finished once it hands back its result (the engine marks it `idle`),
and returns to Active if a message wakes it again. A teammate that is `idle` is waiting
for a message, not done, so it stays in Active with a `◌` mark.

Each row's title is its purpose (the description the agent or shell was given), followed by
its activity tag and how long it has run. Below it, an agent's type appears only when it is
not a catch-all one (`general-purpose`, `claude`), such as `Explore` or `Plan`. Agents also
show what they have consumed: `in`, the input tokens of all their requests added up
(cache reads and writes included, since each request sends the whole context again), and
`out`, all the output tokens they have generated.

The panel's footer shows the account's usage limits as bars, one per window the last
API response reported (`Session (5h)`, `Week`, or a gateway's spend limit), each with
the percentage used and the time until it resets. A bar is green, then yellow from 70%
and red from 90%. Off a subscription, or before the first response, no window has a
reading and the footer is hidden.

A running agent's card ends with a strip naming what it is doing right now, read from
its latest tool call: `reading register.tsx`, `running tests`, `committing`,
`updating Jira`, and `thinking` between calls. Shell commands are matched against a
list of known ones (git, gh, test runners, linters, …); any other command shows the
description the agent gave it.

Each agent's colour shows what it is doing, not its type: a `general-purpose` agent
writing code and one updating Jira get different colours. When an agent starts, a small
fast model reads its type, description and the start of its prompt, and picks one
activity (one model call per agent). A description that names its activity outright
("Update PROD-4882 in Jira", "Open a PR for the fix") is coloured at once, with no model
call, and the model cannot overrule it. The card shows that activity's short tag in
brackets after the agent's type, such as `general-purpose [research]`, so two agents
share a colour only when they do the same kind of work. The activities, tags and
colours are in [`dispatch-panel/hooks/kinds.ts`](dispatch-panel/hooks/kinds.ts).

| Activity | Tag | Colour |
| --- | --- | --- |
| writing or changing code | `code` | blue |
| reviewing or testing | `review` | red |
| updating tickets (Jira, issues) | `jira` | cyan |
| git, branches or pull requests | `git` | pink |
| searching or researching | `research` | yellow |
| planning or designing | `plan` | green |
| writing docs or text | `docs` | white |
| configuring or setting up | `setup` | purple |
| analysing data | `data` | lime |
| something else | `other` | orange |

Shells, and agents not classified yet (the first second or so), are slate grey and
have no tag.

A failed row keeps its activity's border and shows a red `✗`.

A background shell's row ends when its completion notification arrives, with the status
that notification reports (done, failed or killed), including shells an agent started.

Known limit: workflow agents are not listed.


### In the desktop app

Where the pane is drawn with pixels instead of terminal cells (the Claude desktop app, and
the VS Code and mobile surfaces through the same code), the panel has a second layout.
The terminal layout is unchanged.

- **The list.** One card per agent or shell the main thread started, with its title, what
  it is doing now, and one line of duration, model (by its family name and version, `Opus 5.6`), tokens in
  and out, and how many agents and shells are inside it. Click the title to expand the
  card into the tree of everything it started, at any depth; a `+` or `−` at the end of the
  title's row says which way it is. Click a row of the tree for a short drawer: what it is
  doing now, its last two steps, and **Open full details**. The Active and Finished tabs
  are kept, and the usage-limit rows sit at the bottom of the pane while the cards fit
  above them. A list longer than the pane scrolls as a whole, the usage rows with it: the
  desktop app has no region that scrolls by itself.
- **The details.** The card's **Details**, or a drawer's **Open full details**, opens a
  second region: the path from the main thread, the title, chips (status, duration, model,
  activity, tokens), what it is doing now, then sections that open and close: the brief it
  was given, the agents and shells it started, its step log,
  the files it read, edited or created, and its tokens per minute with totals. The brief
  is drawn as markdown; one longer than 320 characters opens as its first lines, with
  **Show all**. A card of the list shows every section, and its totals add what everything
  it started used. A shell shows its command and its steps.
- **The agents and shells it started.** Each is a row with its title, its activity tag and
  duration, and a `+` or `−`. Click the title or the mark to open the row in place; several
  can be open at once. An open row shows what it is doing now (or how it ended), its last
  three steps, one line with its model, tokens in and out, the files it changed and read
  and what it started itself (for a shell, its command), and **Open full details**, which
  opens that row's own details. A row started by one of these rows is indented under it.
  The open rows close again when the details close or turn to another row.
- **Width.** Opening the details asks the app to widen the pane toward the conversation,
  the list keeping its width, and closing asks the width back. Where the app does not
  grant it, the details take the list's place and the control reads **Back**.
- **Minimized.** As a widget the pane shows one line, the active and finished counts.

To draw this, the panel keeps more of each agent: its brief (the first 2,000 characters
of its prompt), its last 30 steps, up to 40 files its tool calls touched, its tokens per
minute for the last 30 minutes with a request, and its model. A shell keeps the first 600
characters of its command.

The desktop elements take no pixel sizes, and the app sizes a spacing step differently as
a gap and as a padding. What each step, border, text size and button measures there is
kept in one table,
[`dispatch-panel/hooks/surface-metrics.ts`](dispatch-panel/hooks/surface-metrics.ts), and
[`dispatch-panel/hooks/desktop-theme.ts`](dispatch-panel/hooks/desktop-theme.ts) looks the
design's 4, 8, 12 and 16 up in it. [`docs/ui-work.md`](docs/ui-work.md) says where the
figures come from, how to refresh them, and how to preview the layout without the app.
Text and accent colours follow the app's theme; activity colours are mid-tones that read
on light and dark.

## Developing

Each mod is a folder with `.claude-plugin/plugin.json`, `hooks/hooks.json`, its hooks
module and, when it keeps state, a `types/index.d.ts` contract. From a mod's folder:

```sh
claude plugin validate .
claude plugin test .
tsc -p .
```

`tsc -p .` needs the type declarations the engine lays in `.claude-plugin/types/` when it
loads the mod; they are generated, so they are not committed.
