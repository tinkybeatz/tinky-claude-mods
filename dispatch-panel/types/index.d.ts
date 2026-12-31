export type DispatchKind = 'agent' | 'shell'

export type DispatchTab = 'active' | 'finished'

/** One thing an agent did, kept in its step log: a tool call, a spawn, its hand-back. */
export type DispatchStep = {
  /** When the step began, on the session clock, in milliseconds. */
  at: number
  /** What it did, as the action phrase reads ("editing totals.ts"). */
  text: string
}

/** What an agent did to a file: `new` when its Write created the file. */
export type FileTouchKind = 'read' | 'edit' | 'new'

/** One file an agent's tool calls read, edited or created; one entry per path, the strongest kind kept. */
export type FileTouch = {
  path: string
  kind: FileTouchKind
}

/** The tokens an agent used during one minute of its run. */
export type TokenSample = {
  /** Whole minutes since the agent started, from 0. */
  minute: number
  /** Input and output tokens of the requests that ended in that minute. */
  tokens: number
}

/** The expandable sections of the details pane. */
export type DetailsSection = 'brief' | 'started' | 'activity' | 'files' | 'tokens'

/**
 * The details pane of the graphical layout: which row it shows, and how it sits.
 * `listColumns` is the list's width as drawn before the details opened, the width asked
 * back on close; 0 when it was never measured, and the details then replace the list.
 */
export type DetailsView = {
  /** The row whose details are open; empty when the pane is closed. */
  id: string
  listColumns: number
}

export type Dispatch = {
  id: string
  kind: DispatchKind
  /** Agent type (`Explore`, `general-purpose`) or `bash`. */
  label: string
  /** The Agent call's description, or the Bash call's description or command. */
  purpose: string
  status: string
  startedAt: number
  endedAt?: number
  /** Input tokens the agent has sent across all its requests, cache reads and writes included; absent for shells. */
  inputTokens?: number
  /** Output tokens the agent has generated across all its requests; absent for shells. */
  outputTokens?: number
  /** The prompt the agent was started with, cut to `MAX_BRIEF` characters; the classifier reads its start. */
  brief?: string
  /** A shell's command line, cut to `MAX_COMMAND` characters; absent for agents. */
  command?: string
  /** The model the agent runs on, as the spawn resolved it, then as its requests name it. */
  model?: string
  /** The agent's latest steps, oldest first, at most `MAX_STEPS`. */
  steps?: DispatchStep[]
  /** How many steps were dropped from the front of `steps` to keep it capped. */
  droppedSteps?: number
  /** The files its tool calls touched, in first-touch order, at most `MAX_FILES`. */
  files?: FileTouch[]
  /** How many files were dropped from the front of `files` to keep it capped. */
  droppedFiles?: number
  /** Tokens per minute for its latest minutes, oldest first, at most `MAX_TOKEN_SAMPLES`. */
  tokenSamples?: TokenSample[]
  /** What the agent is doing, one of the activity labels; absent until classified. */
  activity?: string
  /** True once classification was tried, so a failed attempt is not repeated. */
  isClassified?: boolean
  /** What a running agent is doing right now ("reading register.tsx", "committing"). */
  action?: string
  /** The agent that started this agent or shell; absent when the main thread did. */
  parentId?: string
}

/** One of the account's rate-limit windows, as the last API response reported it. */
export type UsageLimit = {
  /** `five_hour`, `seven_day`, or a gateway's `spend_limit`. */
  kind: string
  /** How much of the window is used, 0 to 100. */
  percentUsed: number
  /** When the window resets, as an ISO 8601 timestamp. */
  resetsAt?: string
}

/** How godmode shows that it is on; only `pane`, its own side pane, makes this panel step aside. */
export type GodmodeIndicator = 'mode' | 'hint' | 'band' | 'pane'

declare module 'claude-code' {
  interface PluginState {
    'dispatch-panel': {
      dispatches: Dispatch[]
      now: number
      tab: DispatchTab
      isSized: boolean
      /** Which sections the person collapsed, by kind. */
      collapsed: Record<DispatchKind, boolean>
      /** The cards and rows the person opened in the graphical layout, by row id. */
      expanded: Record<string, boolean>
      /** The details pane of the graphical layout. */
      details: DetailsView
      /** Which sections of the details pane are open. */
      sections: Record<DetailsSection, boolean>
      /** The row whose brief the person asked to see whole; empty when none. A long brief opens cut short. */
      wholeBrief: string
      /**
       * The rows the person opened in place in the details' list of started agents and
       * shells, by row id. Emptied when the details close or turn to another row: a row is
       * listed in the details of each row above it, and opens closed in each.
       */
      startedOpen: Record<string, boolean>
      /** The account's rate-limit windows, drawn as bars in the footer; empty off a subscription. */
      limits: UsageLimit[]
      /** True while the pane is closed because godmode's side pane is up, so that pane going brings it back. */
      isHiddenForGodmode: boolean
    }
    /**
     * The two values of godmode's that this panel reads, `isOn` and `indicator`: while godmode
     * is on with its side pane as the indicator, that pane lists what this one does, so this
     * one steps aside. Declared here, not as a dependency, so the panel installs and loads
     * without godmode.
     */
    godmode: {
      isOn: boolean
      indicator: GodmodeIndicator
    }
  }
}
