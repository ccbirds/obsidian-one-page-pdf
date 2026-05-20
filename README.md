# Continuous PDF Export

Export Obsidian notes as a single continuous PDF without page breaks.

Converts your markdown notes (including images, tables, callouts, and diagrams) into one seamless PDF page — no awkward mid-content page splits.

## Features

- Single continuous PDF page with no page breaks
- Preserves local images (embeds them as base64)
- Supports tables, callouts, code blocks, and blockquotes
- Configurable export width
- Save dialog for choosing destination
- Command palette and ribbon icon

## Installation

### From Source

```bash
git clone https://github.com/ccbirds/obsidian-one-page-pdf.git
cd obsidian-one-page-pdf
npm install
npm run build
```

Then copy `main.js`, `manifest.json`, and `styles.css` to your vault's `.obsidian/plugins/continuous-pdf-export/` folder.

### Manual

Download the latest release and extract into `.obsidian/plugins/continuous-pdf-export/`.

## Usage

1. Open a note in Obsidian
2. Click the ribbon icon or run **Export as continuous PDF** from the command palette
3. Choose where to save the PDF

## Settings

| Setting | Description | Default |
|---|---|---|
| Export width (px) | Content width in pixels (400–2000) | 800 |
| Default export folder | Folder path relative to vault root | _(empty)_ |
| Show ribbon icon | Show/hide the sidebar ribbon button | On |

## Development

```bash
npm run dev      # Watch mode for development
npm run build    # Production build
```

## License

MIT
