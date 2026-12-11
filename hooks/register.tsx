import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { GlossaryLevel, GlossarySettings } from '../types'

// Claude writes a difficult term as ⟦term|definition⟧; the reply is drawn with
// the term colored and the definition in a card that floats above it on hover.
const OPEN = '⟦'
const CLOSE = '⟧'
const MARKER = /⟦([^⟧|\n]+)\|([^⟧\n]*)⟧/g
const OPEN_MARKER = /⟦([^⟧|\n]*)(\|[^⟧\n]*)?$/

const DEFAULTS: GlossarySettings = { isOn: true, level: 'intermediate', known: [] }
const STORE_KEY = 'settings'
const TERM_COLOR = 'suggestion'
// The card has colors of its own, so it reads the same on a light or dark theme.
const CARD_BACKGROUND = '#2b2a27'
const CARD_TEXT = '#f5f4ef'
const CARD_ACCENT = '#8ab4ff'
const CARD_WIDTH = 48

type LineStyle = { isHeading: boolean; isQuote: boolean }

const settings = atom({ plugin: 'glossary', key: 'settings' } as const, DEFAULTS, {
  shape: 'settings-1',
})

const LEVELS: Record<GlossaryLevel, string> = {
  beginner:
    'a beginner with no technical background: mark every technical term, acronym or piece of jargon',
  intermediate:
    'someone who knows everyday computer words but not specialist jargon: mark specialist terms, acronyms and jargon',
  expert: 'an expert: mark only rare, highly specialized or field-specific terms',
}

function instructions(s: GlossarySettings): string {
  const known = s.known.slice(0, 300)
  const toLearn = (s.toLearn ?? []).slice(0, 300)

  return [
    '# Glossary markup (glossary mod)',
    `The person reading your replies is ${LEVELS[s.level]}.`,
    `In the prose you write to the person, wrap each term they might not know as ${OPEN}term|short definition${CLOSE}. Their interface draws only the term, colored, and shows the definition when they hover it, so the sentence must read naturally with the markup removed.`,
    'Rules:',
    '- The definition is in the language of the conversation, in plain words, at most about 25 words, with no markdown and no "|" or "⟧" inside it.',
    '- Mark only the first occurrence of a term in each reply. Do not overdo it: usually 0 to 6 terms per reply, never everyday words.',
    '- Use the markup only in your chat text to the person: never inside code blocks, inline code, tables, commands, tool inputs, file contents, commit messages, or anything written to a file or sent elsewhere.',
    known.length > 0
      ? `- The person already knows these terms; never mark them: ${known.join(', ')}.`
      : '',
    toLearn.length > 0
      ? `- The person is learning these terms: whenever you use one, or a close form of it, always mark it, even where it would otherwise seem too common to mark (still once per reply): ${toLearn.join(', ')}.`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}

function stripMarkers(text: string): string {
  return text.replace(MARKER, '$1').replace(OPEN_MARKER, '$1')
}

function hash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) | 0
  }

  return (h >>> 0).toString(36)
}

// ---- Parsing --------------------------------------------------------------

type Piece =
  | { kind: 'text'; s: string; bold?: boolean; italic?: boolean; code?: boolean }
  | { kind: 'term'; term: string; definition: string; bold?: boolean }

const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(⟦[^⟧|\n]+\|[^⟧\n]*⟧)|(\[[^\]\n]+\]\([^)\n]+\))|((?<![*\w])\*[^*\s\n][^*\n]*?\*(?![*\w]))/g

function inlinePieces(line: string, bold = false): Piece[] {
  const pieces: Piece[] = []
  let last = 0
  for (const m of line.matchAll(INLINE)) {
    const i = m.index ?? 0
    if (i > last) {
      pieces.push({ kind: 'text', s: line.slice(last, i), bold })
    }
    const [whole, code, strong, term, link, emphasis] = m
    if (code) {
      pieces.push({ kind: 'text', s: code.slice(1, -1), code: true, bold })
    } else if (strong) {
      pieces.push(...inlinePieces(strong.slice(2, -2), true))
    } else if (term) {
      const [t, ...rest] = term.slice(1, -1).split('|')
      pieces.push({ kind: 'term', term: (t ?? '').trim(), definition: rest.join('|').trim(), bold })
    } else if (link) {
      pieces.push({ kind: 'text', s: link.slice(1, link.indexOf('](')), bold })
    } else if (emphasis) {
      pieces.push({ kind: 'text', s: emphasis.slice(1, -1), italic: true, bold })
    } else {
      pieces.push({ kind: 'text', s: whole, bold })
    }
    last = i + whole.length
  }
  if (last < line.length) {
    pieces.push({ kind: 'text', s: line.slice(last).replace(OPEN_MARKER, '$1'), bold })
  }

  return pieces
}

type Block = { kind: 'markdown'; text: string } | { kind: 'lines'; lines: string[] }

function hasMarkers(line: string): boolean {
  return /⟦[^⟧|\n]+\|[^⟧\n]*⟧/.test(line.replace(/`[^`\n]+`/g, ''))
}

// Splits the reply at blank lines, keeping fenced code whole. A block with a
// marker outside inline code is drawn line by line; the rest as Markdown.
function blocks(text: string): Block[] {
  const raw: { lines: string[]; isFence: boolean }[] = []
  let current: string[] = []
  let fence: string | null = null
  const flush = (isFence = false) => {
    if (current.length > 0) raw.push({ lines: current, isFence })
    current = []
  }

  for (const line of text.split('\n')) {
    const opening = /^\s*(```+|~~~+)/.exec(line)
    if (fence !== null) {
      current.push(line)
      if (opening && (opening[1] ?? '').startsWith(fence)) {
        flush(true)
        fence = null
      }
    } else if (opening) {
      flush()
      fence = opening[1] ?? '```'
      current.push(line)
    } else if (line.trim() === '') {
      flush()
    } else {
      current.push(line)
    }
  }
  flush(fence !== null)

  return raw.map(({ lines, isFence }) => {
    const isTable = lines.some(l => l.trimStart().startsWith('|'))
    if (isFence || isTable || !lines.some(hasMarkers)) {
      return { kind: 'markdown', text: isFence ? lines.join('\n') : stripMarkers(lines.join('\n')) }
    }

    return { kind: 'lines', lines }
  })
}

// ---- Term lists and their files -------------------------------------------

// Each list also lives in a text file the person can open and edit: the file
// wins over the stored list whenever the two differ.
type List = 'known' | 'toLearn'

const FILES: Record<List, { name: string; header: string }> = {
  known: {
    name: 'known-terms.txt',
    header: '# Terms I know: Claude never highlights them.',
  },
  toLearn: {
    name: 'terms-to-learn.txt',
    header: '# Terms I want to learn: Claude always highlights them.',
  },
}

function header(list: List): string {
  return [
    FILES[list].header,
    '# One per line. You can edit this file by hand:',
    '# changes apply from your next message to Claude.',
    '',
  ].join('\n')
}

async function folder($: EngineInterface): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'

  return `${home.replace(/\\/g, '/')}/Documents/Glossary`
}

async function filePath($: EngineInterface, list: List): Promise<string> {
  return `${await folder($)}/${FILES[list].name}`
}

function unique(terms: string[]): string[] {
  const seen = new Set<string>()

  return terms.filter(t => {
    const key = t.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function without(terms: string[], removed: string[]): string[] {
  const lower = new Set(removed.map(t => t.toLowerCase()))

  return terms.filter(t => !lower.has(t.toLowerCase()))
}

async function readFile($: EngineInterface, list: List): Promise<string[] | null> {
  try {
    const text = await $.fs.read(await filePath($, list))

    return unique(
      text
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(l => l !== '' && !l.startsWith('#')),
    )
  } catch {
    return null
  }
}

async function writeFile($: EngineInterface, list: List, terms: string[]): Promise<void> {
  try {
    await $.fs.write(await filePath($, list), `${header(list)}${terms.join('\n')}\n`)
  } catch {
    // Unwritable folder: the list stays in the store all the same.
  }
}

function listOf(s: GlossarySettings, list: List): string[] {
  return s[list] ?? []
}

async function save($: EngineInterface, change: (s: GlossarySettings) => GlossarySettings, isWritingFiles = true) {
  const next = await update($, settings, change)
  await $.store.set(STORE_KEY, next)
  if (isWritingFiles) {
    await writeFile($, 'known', listOf(next, 'known'))
    await writeFile($, 'toLearn', listOf(next, 'toLearn'))
  }

  return next
}

async function sync($: EngineInterface): Promise<GlossarySettings> {
  let s = await read($, settings)
  for (const list of ['known', 'toLearn'] as const) {
    const fromFile = await readFile($, list)
    if (fromFile === null) {
      await writeFile($, list, listOf(s, list))
    } else if (fromFile.join('\n') !== listOf(s, list).join('\n')) {
      s = await save($, current => ({ ...current, [list]: fromFile }), false)
    }
  }

  return s
}

// ---- Commands -------------------------------------------------------------

const SUBCOMMANDS: readonly { verb: string; description: string; hint?: string }[] = [
  { verb: 'learn', description: 'Glossary: always highlight these terms', hint: 'term, term…' },
  { verb: 'know', description: 'Glossary: stop highlighting these terms', hint: 'term, term…' },
  {
    verb: 'forget',
    description: 'Glossary: remove these terms from the ones you know',
    hint: 'term, term…',
  },
  {
    verb: 'level',
    description: 'Glossary: how much to highlight',
    hint: 'beginner | intermediate | expert',
  },
  { verb: 'on', description: 'Glossary: turn term highlighting on' },
  { verb: 'off', description: 'Glossary: turn term highlighting off' },
]

function describe(s: GlossarySettings, filesFolder: string): string {
  const known = listOf(s, 'known')
  const toLearn = listOf(s, 'toLearn')

  return [
    `Glossary ${s.isOn ? 'on' : 'off'} · level: ${s.level}`,
    `Terms you know (${known.length}): ${known.length ? known.join(', ') : 'none'}`,
    `Terms to learn (${toLearn.length}): ${toLearn.length ? toLearn.join(', ') : 'none'}`,
    `Files folder: ${filesFolder}`,
    '',
    'Commands:',
    '  /glossary-on   ·   /glossary-off',
    '  /glossary-level beginner | intermediate | expert',
    '  /glossary-learn term, term…    always highlight it',
    '  /glossary-know term, term…     never highlight it again',
    '  /glossary-forget term, term…   remove it from "known", back to normal',
  ].join('\n')
}

// ---- Hooks ----------------------------------------------------------------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const stored = (await $.store.get(STORE_KEY)) as Partial<GlossarySettings> | undefined
    if (stored && typeof stored === 'object') {
      await update($, settings, () => ({ ...DEFAULTS, ...stored }))
    }
    await sync($)
    await $.command.register({
      name: 'glossary',
      description: 'Glossary status, term lists and command guide',
      argumentHint: '[on|off|level <l>|learn <t>|know <t>|forget <t>]',
    })
    // One command per action, so typing /glossary lists them all.
    for (const sub of SUBCOMMANDS) {
      await $.command.register({
        name: `glossary-${sub.verb}`,
        description: sub.description,
        ...(sub.hint ? { argumentHint: sub.hint } : {}),
      })
    }

    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const result = await next(e)
    const s = await sync($)
    if (!s.isOn) {
      return result
    }

    return {
      ...result,
      sections: [
        ...result.sections,
        { id: 'glossary:instructions', text: instructions(s), scope: 'session' as const },
      ],
    }
  })

  on('command.run', async ($, e, next) => {
    const sub = SUBCOMMANDS.find(c => e.command === `glossary-${c.verb}`)
    if (e.command !== 'glossary' && !sub) {
      return next(e)
    }
    const words = sub ? `${sub.verb} ${e.args}` : e.args
    const [verb = '', ...rest] = words.trim().split(/\s+/)
    const argument = rest.join(' ').trim()
    const terms = argument
      .split(',')
      .map(t => t.trim().replace(/^<\s*/, '').replace(/\s*>$/, ''))
      .filter(Boolean)
    let s = await sync($)
    let message = ''

    switch (verb.toLowerCase()) {
      case '':
        break
      case 'on':
        s = await save($, c => ({ ...c, isOn: true }))
        message = 'Glossary turned on.'
        break
      case 'off':
        s = await save($, c => ({ ...c, isOn: false }))
        message = 'Glossary turned off: Claude will not mark new terms.'
        break
      case 'level': {
        const level = argument.toLowerCase() as GlossaryLevel
        if (!(level in LEVELS)) {
          message = 'Unknown level: use beginner, intermediate or expert.'
          break
        }
        s = await save($, c => ({ ...c, level }))
        message = `GlossaryLevel set to ${level}.`
        break
      }
      case 'know':
        if (terms.length === 0) {
          message = 'Give the term: /glossary-know term'
          break
        }
        // A known term is learned: it leaves the list to learn.
        s = await save($, c => ({
          ...c,
          known: [...c.known, ...without(terms, c.known)],
          toLearn: without(listOf(c, 'toLearn'), terms),
        }))
        message = `No longer highlighting: ${terms.join(', ')}.`
        break
      case 'learn':
        if (terms.length === 0) {
          message = 'Give the term: /glossary-learn term'
          break
        }
        s = await save($, c => ({
          ...c,
          known: without(c.known, terms),
          toLearn: [...listOf(c, 'toLearn'), ...without(terms, listOf(c, 'toLearn'))],
        }))
        message = `Always highlighting: ${terms.join(', ')}.`
        break
      case 'forget':
        s = await save($, c => ({ ...c, known: without(c.known, terms) }))
        message = `Back to normal: ${terms.join(', ')}.`
        break
      default:
        message = `Unknown command: ${verb}.`
    }

    return {
      text: [message, describe(s, await folder($))].filter(Boolean).join('\n\n'),
      isTextDisplayOnly: true as const,
    }
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const { text } = e.props
    if (!text.includes(OPEN)) {
      return next(e)
    }
    if (e.props.isSummary) {
      return next({ ...e, props: { ...e.props, text: stripMarkers(text) } })
    }

    const s = await read($, settings)
    const known = new Set(s.known.map(t => t.toLowerCase()))
    const { Box, Text, Markdown } = $.ui.resolve(e)
    const base = `g${hash(e.requestId)}`
    let n = 0
    const columns = Math.max(20, e.viewport?.columns ?? 80)
    // The room a row of the reply has, in cells. The terminal's are exact; the
    // desktop app's reply is narrower than its viewport and its font is not
    // monospace, so there it is a guess.
    const baseRoom = e.surface === 'terminal' ? columns - 1 : Math.floor(columns * 0.9)

    // Lays words of the given widths into rows of `room` cells, one cell
    // apart, as a wrapping row of words does: where each starts, and the rows.
    const wrap = (widths: number[], room: number, start = 0) => {
      let x = start
      let y = 0
      const places = widths.map(w => {
        if (x > 0 && x + w > room) {
          x = 0
          y += 1
        }
        const place = { x, y }
        x += w + 1
        return place
      })

      return { places, rows: y + 1 }
    }
    const rowsOf = (line: string, room: number) =>
      wrap(
        stripMarkers(line)
          .split(/\s+/)
          .filter(Boolean)
          .map(w => w.length),
        Math.max(20, room),
      ).rows

    // How many empty rows the reply needs at its end, for a card that fits
    // neither above nor below its term.
    let rowsAtEnd = 0

    // One piece of a word: plain text, or a term with its floating card. `x` is
    // the term's guessed column in its row, `room` the row's guessed room, and
    // `above` and `below` the reply's rows above and below the term's row.
    const drawPiece = (
      p: Piece,
      style: LineStyle,
      x: number,
      room: number,
      above: number,
      below: number,
    ) => {
      if (p.kind === 'text') {
        return (
          <Text
            weight={p.bold || style.isHeading ? 'bold' : undefined}
            italic={p.italic}
            mono={p.code}
            dimColor={style.isQuote}
          >
            {p.s}
          </Text>
        )
      }
      if (known.has(p.term.toLowerCase()) || !p.definition) {
        return <Text weight={p.bold || style.isHeading ? 'bold' : undefined}>{p.term}</Text>
      }

      const scope = `${base}-${n++}`
      const width = Math.min(CARD_WIDTH, room - 2, Math.max(p.term.length, p.definition.length) + 4)
      // The card opens rightwards from the term where it fits, else leftwards
      // from the term's end, else from the start of the row.
      const side: { left?: number; right?: number; alignItems: 'flex-start' | 'flex-end' } =
        x + width <= room
          ? { left: 0, alignItems: 'flex-start' }
          : x + p.term.length >= width
            ? { right: 0, alignItems: 'flex-end' }
            : { left: -x, alignItems: 'flex-start' }
      // A reply clips what is drawn past its edges: the card opens above the
      // term where the rows above hold it, else below, the reply growing at
      // its end where even those rows are too few.
      const height = 3 + Math.ceil(p.definition.length / Math.max(1, width - 4))
      const isAbove = above >= height
      if (!isAbove && below < height) {
        rowsAtEnd = Math.max(rowsAtEnd, height - below)
      }

      return (
        <Box flexDirection="row">
          <Text
            color={TERM_COLOR}
            weight={p.bold || style.isHeading ? 'bold' : undefined}
            hover={{ scope, underline: true }}
          >
            {p.term}
          </Text>
          {/* The desktop app holds an absolute Box to the width of the word it
              hangs from, so this one only places the card: the card inside has
              a fixed width of its own and spills past it. */}
          <Box
            position="absolute"
            {...(isAbove ? { bottom: 1 } : { top: 1 })}
            {...side}
            display="none"
            hover={{ scope, display: 'flex' }}
            flexDirection="column"
          >
            <Box
              width={width}
              minWidth={width}
              flexShrink={0}
              flexDirection="column"
              borderStyle="round"
              borderColor={CARD_ACCENT}
              backgroundColor={CARD_BACKGROUND}
              paddingX={1}
            >
              <Text color={CARD_ACCENT} weight="bold">
                {p.term}
              </Text>
              <Text color={CARD_TEXT} wrap="wrap">
                {p.definition}
              </Text>
            </Box>
          </Box>
        </Box>
      )
    }

    // A line of markdown, split into its prefix, its body and its look.
    const readLine = (line: string) => {
      const style: LineStyle = { isHeading: false, isQuote: false }
      const heading = /^(#{1,6})\s+(.*)$/.exec(line)
      const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
      const quote = /^>\s?(.*)$/.exec(line)
      if (heading) {
        style.isHeading = true
        return { body: heading[2] ?? '', prefix: '', indent: 0, style }
      }
      if (item) {
        return {
          body: item[3] ?? '',
          prefix: /\d/.test(item[2] ?? '') ? (item[2] ?? '') : '•',
          indent: Math.min((item[1] ?? '').length, 8),
          style,
        }
      }
      if (quote) {
        style.isQuote = true
        return { body: quote[1] ?? '', prefix: '│', indent: 0, style }
      }
      return { body: line, prefix: '', indent: 0, style }
    }

    // A line with terms is a row of words that wraps by itself, so each term
    // is its own anchor and its card floats right above or below it, moving
    // nothing. `before` is the reply's rows above the line, `total` all of them.
    const drawLine = (line: string, before: number, total: number) => {
      const { body, prefix, indent, style } = readLine(line)

      const words: Piece[][] = []
      let current: Piece[] = []
      const close = () => {
        if (current.length > 0) words.push(current)
        current = []
      }
      for (const p of inlinePieces(body)) {
        if (p.kind === 'term') {
          current.push(p)
          continue
        }
        for (const part of p.s.split(/(\s+)/)) {
          if (!part) continue
          if (/^\s+$/.test(part)) {
            close()
            continue
          }
          current.push({ ...p, s: part })
        }
      }
      close()

      const room = Math.max(20, baseRoom - indent)
      const length = (p: Piece) => (p.kind === 'text' ? p.s.length : p.term.length)
      const widths = words.map(word => word.reduce((sum, p) => sum + length(p), 0))
      const { places } = wrap(widths, room, prefix ? prefix.length + 1 : 0)

      return (
        <Box flexDirection="row" flexWrap="wrap" columnGap={1} paddingLeft={indent}>
          {prefix ? <Text dimColor={style.isQuote}>{prefix}</Text> : null}
          {words.map((word, i) => {
            const place = places[i] ?? { x: 0, y: 0 }
            const above = before + place.y
            let column = place.x
            const drawn = word.map(p => {
              const piece = drawPiece(p, style, column, room, above, total - above - 1)
              column += length(p)
              return piece
            })

            return drawn.length === 1 ? drawn[0] : <Box flexDirection="row">{drawn}</Box>
          })}
        </Box>
      )
    }

    // The rows each block takes, to know what lies above and below a term.
    const allBlocks = blocks(text)
    const blockRows = allBlocks.map(b =>
      b.kind === 'markdown'
        ? b.text.split('\n').reduce((sum, r) => sum + rowsOf(r, baseRoom), 0)
        : b.lines.reduce((sum, r) => {
            const { body, indent } = readLine(r)
            return sum + rowsOf(body, baseRoom - indent)
          }, 0),
    )
    // Blocks are one row apart.
    const total = blockRows.reduce((sum, r) => sum + r, 0) + allBlocks.length - 1
    let row = 0

    const drawnBlocks = allBlocks.map((b, i) => {
      const start = row
      row += (blockRows[i] ?? 1) + 1
      if (b.kind === 'markdown') {
        return <Markdown text={b.text} />
      }
      let before = start
      const lines = b.lines.map(r => {
        const drawn = drawLine(r, before, total)
        const { body, indent } = readLine(r)
        before += rowsOf(body, baseRoom - indent)
        return drawn
      })

      return <Box flexDirection="column">{lines}</Box>
    })

    return (
      <Box flexDirection="column" gap={1} paddingBottom={rowsAtEnd}>
        {drawnBlocks}
      </Box>
    )
  })
}
