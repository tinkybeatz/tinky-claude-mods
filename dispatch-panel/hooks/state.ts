import type { DetailsSection, DetailsView, Dispatch } from '../types'

/**
 * Names and defaults both layouts share. The atoms themselves are made in each module that
 * reads or writes them: the validator follows an atom only inside the module that made it.
 */

export const PANE = 'dispatches'
export const TITLE = 'Dispatched'

export const NO_DETAILS: DetailsView = { id: '', listColumns: 0 }
/** The sections open when a details pane is first shown: what it was asked, what it started, what it did. */
export const DEFAULT_SECTIONS: Record<DetailsSection, boolean> = { brief: true, started: true, activity: true, files: false, tokens: false }

/** The details beside a list of 420px are 620px wide in the design: half as wide again as the list. */
const DETAILS_SHARE = 1.5

/** The pane width to ask for while the details are open beside a list of `listColumns`. */
export const widenedFor = (listColumns: number) => listColumns + Math.round(listColumns * DETAILS_SHARE)

export const ENDED: ReadonlySet<string> = new Set(['completed', 'failed', 'killed', 'done'])

export const isRunning = (row: Dispatch) => !ENDED.has(row.status)

/** The footer's name for each rate-limit window; any other kind shows its own name. */
export const LIMIT_NAMES: Readonly<Record<string, string>> = { five_hour: 'Session (5h)', seven_day: 'Week', spend_limit: 'Spend' }

export const limitName = (kind: string) => LIMIT_NAMES[kind] ?? kind.replace(/_/g, ' ')
