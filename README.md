# Wordloom

[![Release](https://github.com/Linde-MD/wordloom-desktop/actions/workflows/release.yml/badge.svg)](https://github.com/Linde-MD/wordloom-desktop/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/Linde-MD/wordloom-desktop)](https://github.com/Linde-MD/wordloom-desktop/releases)

Wordloom is a local desktop companion for reviewing English vocabulary notes stored in an [Obsidian](https://obsidian.md/) vault. It turns your Markdown notes into a searchable library and schedules practice with the [FSRS](https://github.com/open-spaced-repetition/fsrs4anki/wiki/The-Algorithm) spaced-repetition algorithm.

Wordloom does not require a shared vocabulary database or a fixed folder location. Each user connects their own vault, keeps their own words and phrases, and builds an independent review history. Nothing is uploaded anywhere — notes stay in your vault, and review progress stays in a local SQLite database.

## Download and install

Pre-built Windows installers are published on the [Releases](https://github.com/Linde-MD/wordloom-desktop/releases) page:

1. Download the latest installer (`.msi` or NSIS `.exe`) for Windows x64.
2. Run the installer. Windows SmartScreen may warn because the app is not code-signed — choose **More info > Run anyway** if you trust the source.
3. On first launch, Wordloom asks you to select the Obsidian vault that contains your `word` directory.

## Features

- Daily reviews scheduled with FSRS
- Again, Hard, Good, and Easy ratings with interval previews
- Searchable word and phrase library
- Due, learning, and suspended filters
- Suspend, resume, and reset controls
- Direct links back to the original notes in Obsidian
- Automatic library refresh when the Wordloom window regains focus
- Visual clues load from the vault when their review card appears, not during library refresh.
- Manual refresh and vault settings under the **VS Code** sidebar menu
- Local SQLite review history in the desktop application

## How it works

### Personal libraries

Every Wordloom installation uses the current user's files and starts with an independent review history. The application does not assume that two users have the same vault name, directory path, vocabulary, or learning progress.

On first launch, Wordloom asks the user to select an Obsidian vault containing a `word` directory. For example:

```text
My English Vault/
|-- word/
|   |-- example.md
|   `-- useful phrase.md
`-- other vault content...
```

If the selected `word` directory is empty, the Wordloom library is empty. New words and phrases appear as the user creates Markdown files. If the directory already contains notes, Wordloom indexes those notes while still starting with fresh review progress for that installation.

The vault can be changed later from **VS Code > Vocabulary settings**. Wordloom validates that the selected vault contains a `word` directory before saving it.

### Vocabulary notes

Each vocabulary item is one Markdown file inside the configured `word` directory:

- The filename without `.md` becomes the displayed title.
- A filename containing spaces is treated as a phrase.
- Other filenames are treated as words.
- The note remains the source of truth and can be edited normally in Obsidian or VS Code.

Wordloom extracts the definition and examples from these exact second-level headings:

```markdown
# Linguistic Analysis: "Example"

## 1. Pronunciation
- **IPA**: /ɪɡˈzɑːm.pəl/
- **Respelling**: ig-ZAM-puhl

## 2. Etymology
- Origin and historical development.

## 3. Definition(s)
- **Noun**: A representative instance of something.

## 4. Typical Example Sentences
> [!NOTE]
> - This is an **example** sentence.
> - The teacher provided another **example**.

## 5. Synonyms and Antonyms
- **Synonyms**: instance, illustration
- **Antonyms**: counterexample

## 6. Special and Colloquial Usage
- Common collocations, register, and usage notes.
```

The other sections remain available in the full Obsidian note even when they are not displayed on a review card.

### Daily workflow

1. Add or edit a Markdown note in the configured vault's `word` directory.
2. Return to Wordloom.
3. Wordloom rescans the directory when its window regains focus.
4. Review the new item immediately or find it in the Library.

Adding vocabulary does not require rebuilding Wordloom. A manual **Refresh library** command is available under the **VS Code** sidebar menu if needed.

## Local configuration and data

Wordloom stores the selected vault path in a per-user JSON configuration file. On Windows, the file is:

```text
%APPDATA%\com.wordloom.app\wordloom.json
```

Its structure is intentionally small and supports different folder layouts:

```json
{
  "vaultPath": "C:\\Users\\username\\Documents\\My English Vault"
}
```

The path is selected separately on each PC. Users should normally change it through **Vocabulary settings** instead of editing the JSON manually.

Review progress is stored locally in the application's SQLite database. Vocabulary notes remain in the user's Obsidian vault. Wordloom does not upload the vault, vocabulary, or review history to a remote service.

Ratings, suspension changes, and resets are confirmed only after saving. Wait for **Saving review progress...** to disappear before closing Wordloom. If saving fails, an error appears and the review does not advance; retry before closing. If loading fails, review changes are blocked to protect existing progress.

## Development

### Requirements

- Node.js 20.19 or later, 22.13 or later, or 24 or later
- npm
- Rust installed through [rustup](https://rustup.rs/)
- Windows: Visual Studio Build Tools with **Desktop development with C++** and a Windows SDK
- Microsoft WebView2 Runtime

Keep the project outside your vault. Development and release builds both use the vault selected at runtime. Neither build reads notes or images from the parent folder.

Install dependencies and start the desktop application from the project root:

```powershell
npm ci
npm run tauri dev
```

Create release installers:

```powershell
npm run tauri build
```

### Browser preview

```powershell
npm run dev
```

Vite prints the local preview URL. The browser preview uses a single example card. Runtime vault selection and SQLite persistence are desktop features.

### Commands

Run these commands from the project root:

```powershell
npm test            # Run frontend tests
npm run build       # Type-check and build the frontend
npm run lint        # Run ESLint
npm run dev         # Start the browser development server
npm run tauri dev   # Start the desktop application in development mode
npm run tauri build # Build desktop installers
```

### Releasing

Releases are built by GitHub Actions. To publish a new version:

1. Bump `version` in [package.json](package.json) and [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json) (keep them in sync).
2. Commit, then tag and push:

```powershell
git tag -a v0.2.0 -m "Wordloom 0.2.0"
git push origin main --tags
```

3. The [release workflow](.github/workflows/release.yml) builds the Windows x64 installer and drafts a GitHub Release. Review the draft on the [Releases](https://github.com/Linde-MD/wordloom-desktop/releases) page and publish it.

macOS and Linux build targets are prepared in the workflow but commented out — uncomment them in [.github/workflows/release.yml](.github/workflows/release.yml) when needed.

## Technology

- React and TypeScript
- Vite
- Tauri 2 and Rust
- SQLite
- `ts-fsrs`
- Obsidian-compatible Markdown
