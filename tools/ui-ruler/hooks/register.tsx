import type { ElementTable, Register, RenderElement, Space } from 'claude-code'

/**
 * A pane of rulers. No call tells a mod what a spacing step, a border or a button measures
 * on a surface, so this draws each one beside a label and a 100px reference: one screenshot,
 * measured once, gives the table a layout reads (`docs/ui-work.md` says where it goes).
 * Development only: it is not in the marketplace, and is loaded with `--plugin-dir`.
 */

const PANE = 'ui-ruler'
const COMMAND = 'ui-ruler'
const STEPS = ['xs', 'sm', 'md', 'lg', 'xl'] as const
const NUMBERS = [0.4, 1, 2] as const
const TEXT_SIZES = ['caption', 'footnote', 'body', 'heading', 'title'] as const
const BORDERS = ['single', 'round', 'bold', 'double'] as const
/** A colour that shows on a light and on a dark pane alike: every measured edge is the edge of this fill. */
const INK = '#D97757'
const WASH = '#D9775733'
const REFERENCE_PX = 100
const BLOCK_PX = 16

type Kit = Pick<ElementTable<'desktop'>, 'Box' | 'Text' | 'Button' | 'Svg'>

const block = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${INK}"/></svg>`

/** A square of known pixels: the space between two of them, or around one, is what gets measured. */
const mark = ({ Svg }: Kit) => <Svg source={block(BLOCK_PX, BLOCK_PX)} alt="" width={BLOCK_PX} height={BLOCK_PX} />

const labelled = ({ Box, Text }: Kit, label: string, sample: RenderElement) => (
  <Box flexDirection="row" alignItems="center" gap={2}>
    <Box width={22} flexShrink={0}>
      <Text size="footnote" mono>
        {label}
      </Text>
    </Box>
    {sample}
  </Box>
)

const section = ({ Box, Text }: Kit, title: string, rows: RenderElement[]) => (
  <Box flexDirection="column" gap={1}>
    <Text weight="semibold">{title}</Text>
    {rows}
  </Box>
)

const gapRow = (kit: Kit, value: Space) => {
  const { Box } = kit
  return labelled(
    kit,
    `gap ${value}`,
    <Box flexDirection="row" gap={2}>
      <Box flexDirection="row" gap={value}>
        {mark(kit)}
        {mark(kit)}
      </Box>
      <Box flexDirection="column" gap={value}>
        {mark(kit)}
        {mark(kit)}
      </Box>
    </Box>,
  )
}

const padRow = (kit: Kit, value: Space) => {
  const { Box } = kit
  return labelled(
    kit,
    `padding ${value}`,
    <Box flexDirection="row" backgroundColor={WASH} padding={value}>
      {mark(kit)}
    </Box>,
  )
}

const borderRows = (kit: Kit, style: string) => {
  const { Box } = kit
  return [
    labelled(
      kit,
      `${style}, no padding set`,
      <Box flexDirection="row" borderStyle={style}>
        {mark(kit)}
      </Box>,
    ),
    labelled(
      kit,
      `${style}, padding 0`,
      <Box flexDirection="row" borderStyle={style} padding={0} backgroundColor={WASH}>
        {mark(kit)}
      </Box>,
    ),
  ]
}

const buttonRows = (kit: Kit) => {
  const { Button, Box } = kit
  const press = () => undefined
  const beside = (button: RenderElement) => (
    <Box flexDirection="row" alignItems="center" backgroundColor={WASH}>
      {button}
      {mark(kit)}
    </Box>
  )
  return [
    labelled(kit, 'Button plain', beside(<Button key="plain" plain label="Plain" onPress={press} />)),
    labelled(kit, 'Button', beside(<Button key="default" label="Default" onPress={press} />)),
    labelled(kit, 'Button primary', beside(<Button key="primary" variant="primary" label="Primary" onPress={press} />)),
  ]
}

const draw = (kit: Kit, surface: string, bodyColumns: number, bodyRows: number) => {
  const { Box, Text, Svg } = kit
  return (
    <Box flexDirection="column" gap={2} padding={2}>
      <Text size="footnote">{`ui-ruler on ${surface}: ${bodyColumns} cells by ${bodyRows} lines. Each square is ${BLOCK_PX}px; the bar under this line is ${REFERENCE_PX}px.`}</Text>
      <Svg source={block(REFERENCE_PX, 4)} alt="" width={REFERENCE_PX} height={4} />
      {section(kit, 'Gap, across then down', [...STEPS, ...NUMBERS].map(value => gapRow(kit, value)))}
      {section(kit, 'Padding', [...STEPS, ...NUMBERS].map(value => padRow(kit, value)))}
      {section(kit, 'Borders', BORDERS.flatMap(style => borderRows(kit, style)))}
      {section(
        kit,
        'Width and height as numbers',
        [1, 10].map(cells =>
          labelled(kit, `width ${cells}, height 1`, <Box width={cells} height={1} backgroundColor={INK} />),
        ),
      )}
      {section(
        kit,
        'Text sizes, on a wash as tall as the line',
        TEXT_SIZES.map(size =>
          labelled(
            kit,
            size,
            <Box flexDirection="row" backgroundColor={WASH}>
              <Text size={size}>Hxg 0123456789</Text>
            </Box>,
          ),
        ),
      )}
      {section(kit, 'Buttons, beside a square', buttonRows(kit))}
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: COMMAND, description: 'Open the pane of rulers that measures what this surface draws' })
    return next(e)
  })

  on('command.run', { command: COMMAND }, async $ => {
    await $.ui.open({ id: PANE, title: 'Ruler' })
    return { text: 'The ruler pane is open. Take a screenshot of it at 100% zoom and measure it as docs/ui-work.md says.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    if (e.surface === 'terminal') {
      const { Text } = $.ui.resolve(e)
      return <Text>The ruler measures surfaces drawn with pixels. Open this session in the desktop app.</Text>
    }
    return draw($.ui.resolve(e), e.surface, e.props.bodyColumns, e.props.scroll.bodyRows)
  })
}
