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

export const LIMIT_BAR = { width: 96, height: 4 } as const
const LIMIT_TRACK_OPACITY = 0.12
const LIMIT_WARN_PERCENT = 70
const LIMIT_ERROR_PERCENT = 90

const limitColor = (percent: number) => {
  if (percent >= LIMIT_ERROR_PERCENT) return SVG_COLOR.error
  return percent >= LIMIT_WARN_PERCENT ? SVG_COLOR.accent : SVG_COLOR.neutral
}

/** One rate-limit window as a bar: accent as it fills, the error colour when nearly full. */
export const limitBarSvg = (percent: number) => {
  const { width, height } = LIMIT_BAR
  const radius = height / 2
  const filled = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width)
  const track = `<rect width="${width}" height="${height}" rx="${radius}" fill="${SVG_COLOR.neutral}" fill-opacity="${LIMIT_TRACK_OPACITY}"/>`
  const bar = filled > 0 ? `<rect width="${filled}" height="${height}" rx="${radius}" fill="${limitColor(percent)}"/>` : ''
  return svg(width, height, track + bar)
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

export const tokenChartWidth = (count: number) =>
  Math.max(TOKEN_CHART.barWidth, count * (TOKEN_CHART.barWidth + TOKEN_CHART.gap) - TOKEN_CHART.gap)

/** Tokens per minute as bars, the tallest filling the chart and the latest minute in the accent colour. */
export const tokenChartSvg = (values: readonly number[]) => {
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
  return svg(tokenChartWidth(values.length), height, bars.join(''))
}
