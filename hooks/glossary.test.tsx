import { expect, test } from 'claude-code/testing'

const REPLY = [
  '# Title',
  '',
  'The server exposes an ⟦API|A set of rules two programs use to talk to each other.⟧ and a **⟦cache|A fast copy of data used often.⟧**.',
  '',
  '- a point with `code ⟦no|stays as written⟧`',
  '- another with ⟦latency|The delay between a request and its answer.⟧',
  '',
  // Terms far along a long line, so their cards open leftwards.
  'A long line that pushes the terms towards the right edge of the reply to try the card that opens leftwards: ⟦CDN|A network of servers around the world that keep copies of a site’s files.⟧ and then ⟦DNS|Turns site names into numeric addresses.⟧.',
  '',
  '```js',
  'const x = 1',
  '```',
].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a reply with marked terms draws on ${surface}`, async $ => {
    const ui = await $.ui.mount({
      plugin: 'glossary',
      surface,
      component: 'AssistantMessage',
      props: { text: REPLY, isFirstOfReply: true },
    })

    expect(await ui.find({ type: 'Box' })).toBeDefined()
    await ui.unmount()
  })
}

test('the system prompt gets the instructions', async ($, on) => {
  on('prompt.compose', () => ({
    sections: [{ id: 'intro', text: 'engine', scope: 'shared' as const }],
  }))

  const { sections } = await $.prompt.compose({
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['desktop'],
    tools: [],
    outputStyle: null,
    traits: [],
  })

  expect(sections.some(s => s.id === 'glossary:instructions')).toBe(true)
})

const FOLDER = 'C:/Users/test/Documents/Glossary'

test('known terms and terms to learn stay in sync with their files', async ($, on) => {
  const files: Record<string, string> = {
    [`${FOLDER}/known-terms.txt`]: '# comment\nAPI\n\nlatency\n',
  }
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Users\\test' : undefined }))
  on('store.set', () => ({ value: undefined }))
  on('fs.read', (_, e) => {
    const text = files[e.path.replace(/\\/g, '/')]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files[e.path.replace(/\\/g, '/')] = e.text
    return { value: undefined }
  })
  const lines = (name: string) =>
    (files[`${FOLDER}/${name}`] ?? '').split('\n').filter(l => l && !l.startsWith('#'))
  // The engine stamps origin and presentation on a real run; the test leaves them out.
  const run = (command: string, args: string) =>
    $.command.run({ command, args } as Parameters<typeof $.command.run>[0])

  const { text } = await run('glossary', 'know <cache>, api')
  expect(text).toContain('Terms you know (3): API, latency, cache')
  expect(lines('known-terms.txt')).toEqual(['API', 'latency', 'cache'])

  // Learning a known term moves it from one list to the other.
  await run('glossary-learn', 'latency, kernel')
  expect(lines('known-terms.txt')).toEqual(['API', 'cache'])
  expect(lines('terms-to-learn.txt')).toEqual(['latency', 'kernel'])

  await run('glossary-know', 'kernel')
  expect(lines('terms-to-learn.txt')).toEqual(['latency'])

  await run('glossary-level', 'expert')

  // A file edited by hand wins.
  files[`${FOLDER}/terms-to-learn.txt`] = 'recursion\n'
  const after = await run('glossary', '')
  expect(after.text).toContain('level: expert')
  expect(after.text).toContain('Terms to learn (1): recursion')
})
