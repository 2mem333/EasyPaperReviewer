# Easy Paper Reviewer

A simple PDF reader for research papers that runs on your own computer. Open your papers in tabs, highlight and take notes, and ask Claude about all of them at once.

Each research project is a normal folder with your PDFs and one notes file. There is no Docker, account or `npm install`. Inside the app you will see its other name, **Ai Paper Viewer**.

![Papers, notes, PDF and a Claude answer with page links](docs/viewer-light.png)

## Features

- **Research projects.** Press **+** to create a project, choose where its folder goes and add papers. PDFs are copied into the folder and the originals stay where they are.
- **Papers in tabs.** The app remembers your open tabs and the page you were on.
- **Highlights and notes.** Select text to highlight it in four colors, underline it or write a note. Everything is listed in the Notes panel, for one paper or for the whole project.
- **Your PDFs are never changed.** Highlights and notes are saved in a single file, `notlar.json`, in the project folder.
- **Claude reads all open papers.** Answers link to the page they came from. Click a link and the quoted passage is highlighted in the PDF. Claude can also read your notes.
- **Select an area.** Draw a box around a figure, table or formula and send its picture to Claude, like taking a screenshot.
- **Search** in one paper or in all open tabs.
- **Light and dark theme, English and Turkish interface.**

![Dark theme, selecting a figure to ask about](docs/viewer-dark.png)

<sub>The papers in these screenshots are made-up samples, and the answer was written for the picture.</sub>

## Installation

### 1. Install what it needs

- [Node.js](https://nodejs.org) 20 or newer
- A recent version of Chrome, Edge or another Chromium-based browser

### 2. Get the code

```bash
git clone https://github.com/2mem333/EasyPaperReviewer.git
```

Or press **Code > Download ZIP** on this page and extract it.

### 3. Start it

- **Windows:** double-click `Ai Paper Viewer.bat`.
- **Linux:** run `node server.js` in the project folder.

The app opens at `http://localhost:4318`. Press **+** to create your first research project, then add your papers. Keep the terminal window open while you work, and close it to quit.

The interface starts in Turkish. To switch, open **Ayarlar** (Settings) and choose **English** under **Dil** (Language).

### 4. Connect Claude (optional)

Reading and note-taking work without Claude. To ask questions, choose one of these in **Settings**:

- **Claude Code:** install [Claude Code](https://code.claude.com/docs/en/overview), run `claude` once and sign in. It uses your Claude plan.
- **API key:** paste an [Anthropic API key](https://platform.claude.com). It is billed separately, by usage.

## What is in a project folder

| File | What it holds |
|---|---|
| `*.pdf` | Your papers |
| `notlar.json` | All highlights, underlines and notes |
| `arastirma.json` | The project's name, paper names and open tabs |
| `Çıkarılanlar/` | PDFs you removed from the project. They are moved here, not deleted |

You can copy the folder to another computer and open it there with **Open an existing folder**.

If you do not choose a place, projects go into the `Araştırmalar` folder next to the app. Git ignores that folder. Move it somewhere safe before you delete the app.

## Privacy

- The app only listens on your own computer (`127.0.0.1`).
- Your papers and notes stay on your computer. When you ask Claude something, your message, the text of the papers Claude reads, your notes and any area you selected are sent to Anthropic.
- Settings and chats are stored outside this repository, in `%LOCALAPPDATA%\AiPaperViewer` on Windows and `~/.ai-paper-viewer` on Linux. An API key is saved there as plain text, so do not share that folder.

## Development

The app has no dependencies and no build step.

| Path | What it does |
|---|---|
| `server.js`, `lib/` | Local server, project folders, notes and the Claude connection |
| `web/` | The interface |

It has been used on Windows and tested on Linux. macOS has not been tested.

Built with [PDF.js](https://mozilla.github.io/pdf.js/) (Apache 2.0) and the [Inter](https://rsms.me/inter/) font (OFL). Sister project: [Easy LaTeX Editor](https://github.com/2mem333/EasyLatexEditor).

---

Made by **Melih Efe Sevinç**, written with Claude AI.
