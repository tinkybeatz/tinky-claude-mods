// Turns the plain-data tree a mod draws for the desktop surface into an HTML page.
//
// The rules below are a reading of the desktop app's own renderer (see docs/ui-work.md for
// the version): how a Box, a Text, a Button and an Svg become CSS. They are a copy made by
// hand, so the page shows spacing, nesting, alignment and corner radii closely, and fonts,
// colours and the Markdown element only roughly.

const STEPS = ['xs', 'sm', 'md', 'lg', 'xl']

const THEMES = {
  dark: { bg: '#1F1E1D', text: '#FAF9F5', secondary: '#9C9A92', border: 'rgba(222,220,209,0.15)', ghost: 'rgba(222,220,209,0.08)', fill: 'rgba(255,255,255,0.15)' },
  light: { bg: '#F5F4ED', text: '#141413', secondary: '#73726C', border: 'rgba(31,30,29,0.15)', ghost: 'rgba(31,30,29,0.075)', fill: 'rgba(0,0,0,0.05)' },
}

const THEME_KEYS = {
  text: 'var(--cds-text-primary)',
  inactive: 'var(--cds-text-secondary)',
  subtle: 'var(--cds-text-secondary)',
  claude: 'var(--cds-fill-brand)',
  error: 'var(--cds-text-danger)',
  success: 'var(--cds-text-success)',
  warning: 'var(--cds-text-warning)',
}

const escapeHtml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const colorOf = value => (typeof value === 'string' ? (THEME_KEYS[value] ?? value) : undefined)

const isStep = value => STEPS.includes(value)

/** A spacing value as the app writes it: a step is a token, a number is cells across and half lines down. */
const space = (value, axis, scale) => {
  if (value === undefined) return undefined
  if (isStep(value)) return `var(--cds-${scale}-${value})`
  return axis === 'across' ? `${value}ch` : `calc(${value} * var(--engine-row-unit, .5lh))`
}

const size = (value, unit) => (typeof value === 'number' ? `${value}${unit}` : typeof value === 'string' ? value : undefined)

const sides = (props, name, scale) => {
  const one = (suffix, axis) => space(props[`${name}${suffix}`], axis, scale)
  const all = one('', 'down')
  return [
    all === undefined ? undefined : `${name}:${all} ${one('', 'across')}`,
    [`${name}-top`, one('Top', 'down') ?? one('Y', 'down')],
    [`${name}-bottom`, one('Bottom', 'down') ?? one('Y', 'down')],
    [`${name}-left`, one('Left', 'across') ?? one('X', 'across')],
    [`${name}-right`, one('Right', 'across') ?? one('X', 'across')],
  ].map(rule => (Array.isArray(rule) ? (rule[1] === undefined ? undefined : `${rule[0]}:${rule[1]}`) : rule))
}

const boxStyle = props => {
  const hasBorder = typeof props.borderStyle === 'string' && props.borderStyle !== ''
  const gap = space(props.gap, 'down', 'gap')
  return [
    'display:flex',
    'box-sizing:border-box',
    `flex-direction:${props.flexDirection ?? 'row'}`,
    props.flexGrow === undefined ? undefined : `flex-grow:${props.flexGrow}`,
    props.flexShrink === undefined ? undefined : `flex-shrink:${props.flexShrink}`,
    props.flexWrap === undefined ? undefined : `flex-wrap:${props.flexWrap}`,
    props.alignItems === undefined ? undefined : `align-items:${props.alignItems}`,
    props.alignSelf === undefined ? undefined : `align-self:${props.alignSelf}`,
    props.justifyContent === undefined ? undefined : `justify-content:${props.justifyContent}`,
    gap === undefined ? undefined : `gap:${gap} ${space(props.gap, 'across', 'gap')}`,
    props.columnGap === undefined ? undefined : `column-gap:${space(props.columnGap, 'across', 'gap')}`,
    props.rowGap === undefined ? undefined : `row-gap:${space(props.rowGap, 'down', 'gap')}`,
    ['width', size(props.width, 'ch')],
    ['height', size(props.height, 'lh')],
    ['min-width', size(props.minWidth, 'ch')],
    ['min-height', size(props.minHeight, 'lh')],
    ...sides(props, 'margin', 'gap'),
    // A Box with a border is given this padding unless its own props say otherwise.
    hasBorder ? 'padding:var(--cds-pad-md) var(--cds-pad-lg)' : undefined,
    ...sides(props, 'padding', 'pad'),
    ...(hasBorder
      ? [
          'border:1px solid var(--cds-border)',
          props.borderStyle === 'round' ? 'border-radius:calc(var(--cds-radius) + .25rem)' : 'border-radius:var(--cds-radius)',
          props.borderColor === undefined ? undefined : `border-color:${colorOf(props.borderColor)}`,
        ]
      : []),
    props.backgroundColor === undefined ? undefined : `background-color:${colorOf(props.backgroundColor)}`,
    props.overflow === undefined ? undefined : `overflow:${props.overflow}`,
    props.display === 'none' ? 'display:none' : undefined,
  ]
    .map(rule => (Array.isArray(rule) ? (rule[1] === undefined ? undefined : `${rule[0]}:${rule[1]}`) : rule))
    .filter(rule => rule !== undefined)
    .join(';')
}

const TRUNCATED = ['display:inline-block', 'max-width:100%', 'white-space:pre', 'overflow:hidden', 'text-overflow:ellipsis', 'min-width:0']

/** Inside a Button a Text keeps to the Button's one line: the app gives it no wrapping of its own. */
const textStyle = (props, isInButton) => {
  const wraps = props.wrap === undefined || props.wrap === 'wrap'
  return [
    props.color === undefined ? undefined : `color:${colorOf(props.color)}`,
    props.dimColor === true ? 'color:var(--cds-text-secondary)' : undefined,
    props.backgroundColor === undefined ? undefined : `background-color:${colorOf(props.backgroundColor)}`,
    props.size === undefined ? undefined : `font-size:var(--cds-font-size-${props.size});line-height:var(--cds-leading-${props.size})`,
    props.weight === undefined ? undefined : `font-weight:var(--cds-font-weight-${props.weight})`,
    props.mono === true ? 'font-family:var(--cds-font-mono)' : undefined,
    props.tabular === true ? 'font-variant-numeric:tabular-nums' : undefined,
    props.italic === true ? 'font-style:italic' : undefined,
    props.underline === true ? 'text-decoration:underline' : undefined,
    ...(isInButton ? [] : wraps ? ['white-space:pre-wrap', 'overflow-wrap:anywhere'] : TRUNCATED),
  ]
    .filter(rule => rule !== undefined)
    .join(';')
}

/** The Markdown element is the app's own reply renderer; this stands in for it with paragraphs, lists and code spans only. */
const markdown = text =>
  escapeHtml(text)
    .split(/\n{2,}/)
    .map(block => {
      const lines = block.split('\n')
      const inline = line => line.replace(/`([^`]+)`/g, '<code>$1</code>')
      if (lines.every(line => /^[-*] /.test(line))) return `<ul>${lines.map(line => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>`
      return `<p>${lines.map(inline).join('<br>')}</p>`
    })
    .join('')

const render = (node, isInButton = false) => {
  if (typeof node === 'string') return escapeHtml(node)
  if (node === null || typeof node !== 'object') return ''
  const props = node.props ?? {}
  const inner = (node.children ?? []).map(child => render(child, isInButton || node.type === 'Button')).join('')
  if (node.type === 'Box') return `<div style="${boxStyle(props)}">${inner}</div>`
  if (node.type === 'Text') return `<span style="${textStyle(props, isInButton)}">${inner}</span>`
  if (node.type === 'Button') {
    const flags = [props.plain === true ? 'data-press-plain' : '', props.dimColor === true ? 'data-press-dim' : '', props.variant === 'primary' ? 'data-press-variant="primary"' : '']
    return `<button type="button" ${flags.join(' ')}><span data-press-label>${inner === '' ? escapeHtml(props.label ?? '') : inner}</span></button>`
  }
  if (node.type === 'Svg') {
    const style = ['display:block', 'max-width:100%', 'border:0', size(props.width, 'px') && `width:${props.width}px`, size(props.height, 'px') && `height:${props.height}px`]
    return `<img alt="${escapeHtml(props.alt ?? '')}" style="${style.filter(Boolean).join(';')}" src="data:image/svg+xml,${encodeURIComponent(props.source ?? '')}">`
  }
  if (node.type === 'Markdown') return `<div class="markdown" style="${props.dimColor === true ? 'color:var(--cds-text-secondary)' : ''}">${markdown(props.text ?? '')}</div>`
  return `<div class="unknown">${escapeHtml(node.type)}</div>${inner}`
}

const tokens = (metrics, theme) => {
  const text = Object.entries(metrics.text).map(([name, [font, leading]]) => `--cds-font-size-${name}:${font}px;--cds-leading-${name}:${leading}px`)
  const steps = scale => STEPS.map(step => `--cds-${scale}-${step}:${metrics[scale][step]}px`)
  return [
    ...steps('pad'),
    ...steps('gap'),
    ...text,
    `--cds-radius:${metrics.radius.border}px`,
    `--cds-h-control:${metrics.button.height}px`,
    `--cds-border:${theme.border}`,
    `--cds-text-primary:${theme.text}`,
    `--cds-text-secondary:${theme.secondary}`,
    `--cds-fill-ghost-hover:${theme.ghost}`,
    `--cds-fill-secondary:${theme.fill}`,
    '--cds-fill-brand:#D97757',
    '--cds-text-danger:#D4483B',
    '--cds-text-success:#4C9F70',
    '--cds-text-warning:#C9A82D',
    '--cds-font-weight-regular:400;--cds-font-weight-medium:500;--cds-font-weight-semibold:600;--cds-font-weight-bold:700',
    "--cds-font-mono:ui-monospace,'SF Mono',Menlo,monospace",
  ].join(';')
}

const STYLE = `
body{margin:0;padding:24px;background:#888;font-family:system-ui,'Segoe UI',Roboto,Helvetica,Arial,sans-serif}
h1{font:600 13px system-ui;color:#111;margin:24px 0 8px}
h1:first-child{margin-top:0}
.row{display:flex;gap:24px;align-items:flex-start}
.pane{box-sizing:border-box;overflow:auto;background:var(--pane-bg);color:var(--cds-text-primary);font-size:var(--cds-font-size-body);line-height:var(--cds-leading-body)}
.pane button{font-family:inherit;font-size:var(--cds-font-size-body);line-height:var(--cds-leading-body);font-weight:400;appearance:none;display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:.375rem;box-sizing:border-box;width:fit-content;max-width:100%;min-width:0;margin:0;border:0;padding:0;background:none;color:var(--cds-text-primary);text-align:center;white-space:nowrap;cursor:pointer}
.pane [data-press-label]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:pre}
.pane button:not([data-press-plain]){height:var(--cds-h-control);padding:calc((var(--cds-h-control) - 1lh)/2) var(--cds-pad-md);border-radius:var(--cds-radius);background:var(--cds-fill-secondary)}
.pane button[data-press-plain]{min-height:1lh;padding:0 var(--cds-pad-xs);border-radius:calc(var(--cds-radius) - 2px)}
.pane button[data-press-plain]:hover{background:var(--cds-fill-ghost-hover)}
.pane button[data-press-dim]{color:var(--cds-text-secondary)}
.pane button[data-press-dim]:hover{color:var(--cds-text-primary)}
.pane .markdown p,.pane .markdown ul{margin:0 0 .5em}
.pane .markdown :last-child{margin-bottom:0}
.pane .markdown ul{padding-left:1.25em}
.pane .markdown code{font-family:var(--cds-font-mono);font-size:.92em;background:var(--cds-fill-ghost-hover);border-radius:4px;padding:0 .25em}
.pane .unknown{outline:1px dashed red}
`

/**
 * One page with every scene, in a dark and a light pane each as wide and as tall as the
 * scene says: `columns` cells across and `rows` text lines down, as the app sizes a pane.
 */
export const page = (scenes, metrics, title) => {
  const pane = (scene, name) => {
    const theme = THEMES[name]
    const width = scene.columns * metrics.columnPx
    const height = scene.rows * metrics.text.body[1]
    return `<div class="pane" style="--pane-bg:${theme.bg};${tokens(metrics, theme)};width:${width}px;max-height:${height}px">${render(scene.tree)}</div>`
  }
  const blocks = scenes.map(scene => `<h1>${escapeHtml(scene.name)} (${scene.columns} cells × ${scene.rows} lines)</h1><div class="row">${pane(scene, 'dark')}${pane(scene, 'light')}</div>`)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${blocks.join('')}</body></html>`
}
