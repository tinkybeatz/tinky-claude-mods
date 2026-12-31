import { expect, test } from 'claude-code/testing'

const props = { title: 'Ruler', isFocused: false, bodyColumns: 60, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 40 }, view: {} }

for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
  test(`the ruler draws every step, border, text size and button on ${surface}`, async $ => {
    const pane = await $.ui.mount({ plugin: 'ui-ruler', surface, component: 'Pane', requestId: 'ui-ruler', props })

    for (const label of ['gap xs', 'gap xl', 'gap 0.4', 'padding md', 'round, no padding set', 'single, padding 0', 'title', 'Button plain']) {
      expect(await pane.find({ type: 'Text', text: label }), label).toBeDefined()
    }
    expect(await pane.find({ key: 'primary' })).toBeDefined()
  })
}

test('the terminal is told the ruler is for surfaces drawn with pixels', async $ => {
  const pane = await $.ui.mount({ plugin: 'ui-ruler', surface: 'terminal', component: 'Pane', requestId: 'ui-ruler', props })

  expect(await pane.find({ text: /drawn with pixels/ })).toBeDefined()
})
