/**
 * What each surface really draws for the values a mod can only name: spacing steps, radii,
 * text sizes and the native button. The layout code reads this table and nothing else, so
 * a new measurement changes the layout in one place. `docs/ui-work.md` at the repo root
 * says how each figure was found and how to refresh it.
 *
 * `status` says how far a column can be trusted:
 * - `read-from-source`: read in the app's own stylesheet and renderer, never seen on screen;
 * - `measured`: measured on a screenshot of the `ui-ruler` pane;
 * - `unmeasured`: nothing known beyond what the API's types state.
 */

export type Step = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

export const STEPS = ['xs', 'sm', 'md', 'lg', 'xl'] as const satisfies readonly Step[]

export type SurfaceMetrics = {
  status: 'read-from-source' | 'measured' | 'unmeasured'
  /** Where the figures come from: an app version, or a screenshot and its date. */
  source: string
  /** `padding*` step names, in pixels. */
  pad: Readonly<Record<Step, number>>
  /** `gap`, `rowGap`, `columnGap` and `margin*` step names, in pixels. */
  gap: Readonly<Record<Step, number>>
  /** What the number 1 is worth as vertical spacing, in pixels. */
  rowPx: number
  /** What the number 1 is worth as horizontal spacing or a width, in pixels: one `0` of the body face. */
  columnPx: number
  /** Corner radius by what draws it, in pixels. A Box without a border has square corners. */
  radius: Readonly<{ plainButton: number; button: number; border: number; roundBorder: number }>
  /** The padding a Box with a border gets when it sets none itself: [vertical, horizontal] pixels. */
  borderedBoxPadding: readonly [number, number]
  borderPx: number
  /** [font size, line height] in pixels for each `Text` size. */
  text: Readonly<Record<'caption' | 'footnote' | 'body' | 'heading' | 'title', readonly [number, number]>>
  /** The native Button: a plain one is one text line tall, any other is a control. */
  button: Readonly<{ height: number; paddingX: number; plainHeight: number; plainPaddingX: number }>
}

const DESKTOP: SurfaceMetrics = {
  status: 'read-from-source',
  source: 'Claude desktop app 20.10192.1: the engine surface stylesheet and renderer in its web bundle, base size, 16px root, a mouse as the pointer',
  pad: { xs: 6, sm: 8, md: 12, lg: 16, xl: 24 },
  gap: { xs: 8, sm: 12, md: 16, lg: 28, xl: 40 },
  rowPx: 10,
  columnPx: 8,
  radius: { plainButton: 6, button: 8, border: 8, roundBorder: 12 },
  borderedBoxPadding: [12, 16],
  borderPx: 1,
  text: { caption: [12, 17], footnote: [13, 17], body: [14, 20], heading: [15, 20], title: [22, 28] },
  button: { height: 28, paddingX: 12, plainHeight: 20, plainPaddingX: 6 },
}

/** A surface that draws a step as character cells: the API's types give the cells, nothing gives pixels. */
const CELLS: SurfaceMetrics = {
  status: 'unmeasured',
  source: "the API's types: a step is cells, across xs and sm 1, md 2, lg 3, xl 4; down xs and sm 0, md and lg 1, xl 2",
  pad: { xs: 8, sm: 8, md: 16, lg: 24, xl: 32 },
  gap: { xs: 8, sm: 8, md: 16, lg: 24, xl: 32 },
  rowPx: 20,
  columnPx: 8,
  radius: { plainButton: 0, button: 0, border: 0, roundBorder: 0 },
  borderedBoxPadding: [0, 0],
  borderPx: 1,
  text: { caption: [14, 20], footnote: [14, 20], body: [14, 20], heading: [14, 20], title: [14, 20] },
  button: { height: 20, paddingX: 8, plainHeight: 20, plainPaddingX: 0 },
}

export const SURFACE_METRICS = {
  desktop: DESKTOP,
  vscode: CELLS,
  mobile: { ...CELLS, source: 'nothing: the phones use their own scale, which no file here states' },
} as const satisfies Record<string, SurfaceMetrics>
