import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { DetailsSection, DetailsView, Dispatch, DispatchTab, UsageLimit } from '../types'
import { drawDetails } from './desktop-details'
import { drawGlance, drawList } from './desktop-list'
import type { ListView } from './desktop-list'
import { mastersOf } from './desktop-model'
import type { Handlers } from './desktop-parts'
import { DEFAULT_SECTIONS, NO_DETAILS, PANE, TITLE, isRunning, widenedFor } from './state'
import { descendantsOf, dropFinishedTrees } from './tree'

/** The Pane's render input on every surface that draws with pixels, not terminal cells. */
export type GraphicalPaneInput = RenderInput<'Pane', 'desktop' | 'vscode' | 'mobile'>

/** The desktop's minimized form of a pane; older engine types do not name it, so it is compared as a string. */
const PLACEMENT_WIDGET = 'widget'
/** Narrower than this beside the list, the details are unreadable, so they take the list's place. */
const MIN_DETAILS_COLUMNS = 30
const CLOSE_LABEL = { split: 'Close', replace: 'Back' } as const
/** Above the prompt a pane is as tall as its tree, so there is no height to fill; the same holds for a minimized one. */
const SEATS_WITHOUT_HEIGHT: ReadonlySet<string> = new Set(['inline', PLACEMENT_WIDGET])
const NO_BRIEF = ''

// The atoms are made here, not imported: the validator follows a read or an update only to an atom of the same file.
const dispatches = atom({ plugin: 'dispatch-panel', key: 'dispatches' } as const, [] as Dispatch[])
const now = atom({ plugin: 'dispatch-panel', key: 'now' } as const, 0)
const tab = atom({ plugin: 'dispatch-panel', key: 'tab' } as const, 'active' as DispatchTab)
const limits = atom({ plugin: 'dispatch-panel', key: 'limits' } as const, [] as UsageLimit[])
const expanded = atom({ plugin: 'dispatch-panel', key: 'expanded' } as const, {} as Record<string, boolean>)
const details = atom({ plugin: 'dispatch-panel', key: 'details' } as const, NO_DETAILS)
const sections = atom({ plugin: 'dispatch-panel', key: 'sections' } as const, DEFAULT_SECTIONS)
const wholeBrief = atom({ plugin: 'dispatch-panel', key: 'wholeBrief' } as const, NO_BRIEF)
const startedOpen = atom({ plugin: 'dispatch-panel', key: 'startedOpen' } as const, {} as Record<string, boolean>)

/**
 * A surface's pane widths as last drawn: `list` with the details closed, `widened` with
 * them open. No `$` call reports a width, and each attached surface has its own.
 */
type Widths = { list?: number; widened?: number }
const widthsBySurface = new Map<string, Widths>()

/**
 * Remembers the list's width. Just after the details close, the pane is drawn once more
 * at its widened width before the host narrows it; taking that for the list's width would
 * make every opening wider than the one before, so a width is taken only once it moved.
 */
const rememberWidth = (surface: string, isDetailsOpen: boolean, columns: number) => {
  const known = widthsBySurface.get(surface) ?? {}
  if (isDetailsOpen) widthsBySurface.set(surface, { ...known, widened: columns })
  else if (columns !== known.widened) widthsBySurface.set(surface, { list: columns })
}

// Every function that takes `$` is a declaration: in a file the hook imports, the validator follows `$` only into one.

/** Asks the host for a width. It may refuse, or a width the person dragged may win: the layout then draws for the width it gets. */
function askWidth($: EngineInterface, columns: number) {
  return $.ui.open({ id: PANE, title: TITLE, columns }).then(
    () => undefined,
    () => undefined,
  )
}

/** Opens a row's details. From another row's details the pane is already wide, so only the row changes. */
async function openDetails($: EngineInterface, surface: string, id: string) {
  const open = (await read($, details)) ?? NO_DETAILS
  // A row is listed in the details of every row above it, and starts closed in each.
  if (open.id !== id) await update($, startedOpen, () => ({}))
  if (open.id !== '') {
    await update($, details, () => ({ id, listColumns: open.listColumns }))
    return
  }
  const columns = widthsBySurface.get(surface)?.list ?? 0
  await update($, details, () => ({ id, listColumns: columns }))
  if (columns > 0) await askWidth($, widenedFor(columns))
}

/** Closes the details that are open now and asks the list's width back. */
async function closeDetails($: EngineInterface) {
  const open = (await read($, details)) ?? NO_DETAILS
  if (open.id === '') return
  // Only the details read above are closed: a press may have opened another row's meanwhile.
  await update($, details, current => (current?.id === open.id ? NO_DETAILS : (current ?? NO_DETAILS)))
  const isClosed = ((await read($, details)) ?? NO_DETAILS).id === ''
  if (isClosed) await update($, startedOpen, () => ({}))
  if (isClosed && open.listColumns > 0) await askWidth($, open.listColumns)
}

/** Drops the finished trees, and with them the details of a row that went and the open marks of rows that no longer exist. */
async function clearFinished($: EngineInterface) {
  await update($, dispatches, rows => dropFinishedTrees(rows ?? [], isRunning))
  const kept = new Set(((await read($, dispatches)) ?? []).map(row => row.id))
  await update($, expanded, open => Object.fromEntries(Object.entries(open ?? {}).filter(([id]) => kept.has(id))))
  const open = (await read($, details)) ?? NO_DETAILS
  if (!kept.has(open.id)) await closeDetails($)
}

const flip = <K extends string>(state: Record<K, boolean>, key: K): Record<K, boolean> => ({ ...state, [key]: state[key] !== true })

function handlersFor($: EngineInterface, surface: string): Handlers {
  return {
    showTab: shown => () => update($, tab, () => shown),
    clear: () => clearFinished($),
    toggle: id => () => update($, expanded, open => flip<string>(open ?? {}, id)),
    openDetails: id => () => openDetails($, surface, id),
    closeDetails: () => closeDetails($),
    toggleSection: (section: DetailsSection) => () => update($, sections, open => flip(open ?? DEFAULT_SECTIONS, section)),
    // One id, not a set: another row's brief opens cut short again, as a brief does the first time.
    toggleBrief: id => () => update($, wholeBrief, shown => (shown === id ? NO_BRIEF : id)),
    toggleStarted: id => () => update($, startedOpen, open => flip<string>(open ?? {}, id)),
  }
}

/** The details share the pane with the list only when the pane is wide enough for the list at its old width and readable details. */
const isSplit = (open: DetailsView, columns: number) =>
  open.listColumns > 0 && columns >= open.listColumns + MIN_DETAILS_COLUMNS

export async function renderGraphical($: EngineInterface, e: GraphicalPaneInput) {
  const kit = $.ui.resolve(e)
  const rows = (await read($, dispatches)) ?? []
  const at = (await read($, now)) ?? 0
  const open = (await read($, details)) ?? NO_DETAILS
  const masters = mastersOf(rows)
  const placement: string = e.props.placement
  if (placement === PLACEMENT_WIDGET) return drawGlance(kit, masters)

  const columns = e.props.bodyColumns
  // The body's height in text lines: the one height a tree can be told to fill.
  const paneRows = SEATS_WITHOUT_HEIGHT.has(placement) ? undefined : e.props.scroll.bodyRows
  rememberWidth(e.surface, open.id !== '', columns)
  const handlers = handlersFor($, e.surface)
  const shown = rows.find(row => row.id === open.id)
  // A row dropped while its details were open draws as the list; the tick closes the details and asks the width back.
  const view: ListView = {
    masters,
    at,
    tab: (await read($, tab)) ?? 'active',
    limits: (await read($, limits)) ?? [],
    expanded: (await read($, expanded)) ?? {},
    detailsId: shown?.id ?? '',
  }
  if (shown === undefined) return drawList(kit, { ...view, rows: paneRows }, handlers)

  const isBesideList = isSplit(open, columns)
  const { Box } = kit
  const pane = drawDetails(
    kit,
    {
      row: shown,
      rows,
      at,
      isMaster: masters.tree.rootIdOf(shown) === shown.id,
      inside: descendantsOf(masters.tree, shown.id),
      sections: (await read($, sections)) ?? DEFAULT_SECTIONS,
      isBriefWhole: ((await read($, wholeBrief)) ?? NO_BRIEF) === shown.id,
      startedOpen: (await read($, startedOpen)) ?? {},
      closeLabel: isBesideList ? CLOSE_LABEL.split : CLOSE_LABEL.replace,
    },
    handlers,
  )
  if (!isBesideList) return pane
  return (
    // Stretched, so the list is as tall as the pane and its footer sits at the bottom beside details of any length.
    <Box flexDirection="row" alignItems="stretch" {...(paneRows === undefined ? {} : { minHeight: paneRows })}>
      {pane}
      {drawList(kit, { ...view, columns: open.listColumns }, handlers)}
    </Box>
  )
}
