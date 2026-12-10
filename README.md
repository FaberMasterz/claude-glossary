# Glossary for Claude Code

A Claude Code mod that helps you learn while you work. When Claude uses a term you might not know, the term shows up **colored** in the reply. Hover it and a small card with a short, plain definition floats right above the word, without moving the text.

You choose how much gets highlighted, keep a list of the terms you already know (never highlighted again) and a list of the terms you want to learn (always highlighted).

## Install

At the prompt of a terminal session:

```
/plugin install glossary --marketplace FaberMasterz/claude-glossary
```

From a shell:

```
claude plugin install glossary --marketplace FaberMasterz/claude-glossary
```

Answer `y` to add the marketplace, then pick a scope (the user scope makes it work in every session).

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `FaberMasterz/claude-glossary`, then **Add plugin**.

## How it works

The mod adds a short instruction to Claude's system prompt: wrap terms the reader might not know as `⟦term|short definition⟧`. When a reply is drawn, the mod replaces each marker with the colored term and its hover card. Definitions are written in the language of the conversation.

Terms are never marked inside code blocks, inline code, tables, commands or files Claude writes.

## Commands

Type `/glossary` in the prompt box to see them all in the command menu.

| Command | What it does |
| --- | --- |
| `/glossary` | Shows the status, both term lists and the command guide |
| `/glossary-level beginner \| intermediate \| expert` | How much to highlight (default: `intermediate`) |
| `/glossary-learn term, term…` | Always highlight these terms |
| `/glossary-know term, term…` | Never highlight these terms again (also removes them from the terms to learn) |
| `/glossary-forget term, term…` | Remove terms from the ones you know: Claude highlights them again only when it thinks they help |
| `/glossary-on` · `/glossary-off` | Turn highlighting on or off |

The spaced form works too: `/glossary learn recursion`.

Changes apply from your next message to Claude.

## Your term lists

Both lists are plain text files you can open and edit by hand, one term per line (lines starting with `#` are comments):

- `Documents/Glossary/known-terms.txt`
- `Documents/Glossary/terms-to-learn.txt`

The mod reads them again before each message, so a hand edit takes effect right away. Your settings are kept across sessions.

## Good to know

- The hover card works best in the desktop app. In a terminal you see the colored terms; whether the card opens depends on your terminal's mouse support.
- In a paragraph that holds a highlighted term, the mod draws the text itself: bold, italics, lists and headings are kept, but spacing between words can look slightly different.
- A term inside a table is shown as plain text.
- If you copy the raw text of a reply, you will see the `⟦term|definition⟧` markers.

## License

[MIT](LICENSE)
