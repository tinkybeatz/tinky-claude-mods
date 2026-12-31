import { SVG_COLOR } from './desktop-theme'

/** The small drawings of the graphical layout, as SVG documents: sizes are CSS pixels. */

const XMLNS = 'http://www.w3.org/2000/svg'

export const DOT_SIZE = 8
const SHELL_RADIUS = 2
const DIMMED_OPACITY = 0.5

const svg = (width: number, height: number, body: string) =>
  `<svg xmlns="${XMLNS}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`

/** A row's mark: a circle for an agent, a rounded square for a shell, at half strength once the row ended. */
export const dotSvg = (color: string, isShell: boolean, isDimmed: boolean) => {
  const paint = `fill="${color}" fill-opacity="${isDimmed ? DIMMED_OPACITY : 1}"`
  const half = DOT_SIZE / 2
  const shape = isShell
    ? `<rect width="${DOT_SIZE}" height="${DOT_SIZE}" rx="${SHELL_RADIUS}" ${paint}/>`
    : `<circle cx="${half}" cy="${half}" r="${half}" ${paint}/>`
  return svg(DOT_SIZE, DOT_SIZE, shape)
}

/**
 * A limit's bar is as wide as the room between its name and its figure, which no call
 * reports. The drawing is far wider than any pane and is given a height alone: the surface
 * narrows a picture to its slot, and `preserveAspectRatio="none"` lets the bar stretch to
 * the slot instead of shrinking with it. The corner radius across is the one that reads
 * round once narrowed to a typical slot of a quarter of the drawing's width.
 */
export const LIMIT_BAR = { width: 1000, height: 4, radiusX: 8, radiusY: 2 } as const
const LIMIT_TRACK_OPACITY = 0.12
const LIMIT_WARN_PERCENT = 70
const LIMIT_ERROR_PERCENT = 90

const limitColor = (percent: number) => {
  if (percent >= LIMIT_ERROR_PERCENT) return SVG_COLOR.error
  return percent >= LIMIT_WARN_PERCENT ? SVG_COLOR.accent : SVG_COLOR.neutral
}

/** One rate-limit window as a bar: accent as it fills, the error colour when nearly full. */
export const limitBarSvg = (percent: number) => {
  const { width, height, radiusX, radiusY } = LIMIT_BAR
  const filled = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width)
  const round = `rx="${radiusX}" ry="${radiusY}"`
  const track = `<rect width="${width}" height="${height}" ${round} fill="${SVG_COLOR.neutral}" fill-opacity="${LIMIT_TRACK_OPACITY}"/>`
  const bar = filled > 0 ? `<rect width="${filled}" height="${height}" ${round} fill="${limitColor(percent)}"/>` : ''
  return `<svg xmlns="${XMLNS}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${track}${bar}</svg>`
}

export const TOKEN_CHART = { height: 56, barWidth: 8, gap: 4, radius: 2, minBar: 4 } as const
const TOKEN_REST_OPACITY = 0.4

/** One bar with only its top corners rounded, standing on the chart's floor. */
const tokenBar = (x: number, barHeight: number, paint: string) => {
  const { height, barWidth, radius } = TOKEN_CHART
  const top = height - barHeight
  const right = x + barWidth
  const outline = [
    `M${x} ${height}`,
    `V${top + radius}`,
    `Q${x} ${top} ${x + radius} ${top}`,
    `H${right - radius}`,
    `Q${right} ${top} ${right} ${top + radius}`,
    `V${height}`,
    'Z',
  ].join(' ')
  return `<path d="${outline}" ${paint}/>`
}

const chartWidthFor = (count: number) =>
  Math.max(TOKEN_CHART.barWidth, count * (TOKEN_CHART.barWidth + TOKEN_CHART.gap) - TOKEN_CHART.gap)

/**
 * Tokens per minute as bars, the tallest filling the chart and the latest minute in the
 * accent colour. The drawing is always as wide as the most bars a row keeps, whatever it holds now, and
 * is placed with a fixed height. Drawn as an image, a chart sized by its own markup has
 * no height until that image loads, and a chart that grows a bar changes shape once it is
 * wider than its slot: either moved everything under it each time a request ended, which
 * threw the pane's scroll about. `preserveAspectRatio="none"` lets a narrow slot squeeze
 * the bars instead of shrinking the chart's height.
 */
export const tokenChartSvg = (values: readonly number[], mostBars: number) => {
  const { height, barWidth, gap, minBar } = TOKEN_CHART
  const tallest = Math.max(1, ...values)
  const bars = values.map((value, index) => {
    const barHeight = Math.max(minBar, Math.round((value / tallest) * height))
    const isLatest = index === values.length - 1
    const paint = isLatest
      ? `fill="${SVG_COLOR.accent}"`
      : `fill="${SVG_COLOR.neutral}" fill-opacity="${TOKEN_REST_OPACITY}"`
    return tokenBar(index * (barWidth + gap), barHeight, paint)
  })
  const width = chartWidthFor(Math.max(mostBars, values.length))
  return `<svg xmlns="${XMLNS}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${bars.join('')}</svg>`
}
