import { useEffect, useRef, useState } from 'react'
import {
  BookOpenText, Check, ChevronDown, ChevronRight, Clock3, Code2, ExternalLink, Library,
  Minus, MoreHorizontal, Pause, Play, Plus, RefreshCcw, Search, Settings, Sparkles, X,
} from 'lucide-react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { Grade } from 'ts-fsrs'
import './App.css'
import { obsidianOpenUrl } from './obsidian'
import {
  getCard, isDue, loadPersistentReviewStore, loadReviewStore, previewIntervals,
  ratings, resetCard, reviewCard, savePersistentReviewStore, toggleSuspended,
  type ReviewStore, type VocabularyItem,
} from './review'

type View = 'today' | 'library'
type LibraryFilter = 'all' | 'due' | 'learning' | 'suspended'
type VocabularyConfig = { vaultPath: string }
const ZOOM_STORAGE_KEY = 'wordloom.interface-zoom.v1'
const MIN_ZOOM = 0.9
const MAX_ZOOM = 1.5
const ZOOM_STEP = 0.1

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 10) / 10))
}

function isToday(value?: string) {
  if (!value) return false
  return new Date(value).toDateString() === new Date().toDateString()
}

async function openInObsidian(item: VocabularyItem, vaultName: string) {
  const url = obsidianOpenUrl(vaultName, item.path)
  try {
    // WebView2 inside Tauri blocks custom-scheme navigation, so use the opener plugin there.
    if (isTauri()) await openUrl(url)
    else window.open(url, '_blank', 'noopener')
  } catch (error) {
    console.error(`Could not open ${item.title} in Obsidian:`, error)
  }
}

function ObsidianButton({ item, vaultName, size = 18 }: { item: VocabularyItem; vaultName: string; size?: number }) {
  return <button className="icon-button" aria-label={`Open ${item.title} in Obsidian`} title="Open in Obsidian" onClick={() => void openInObsidian(item, vaultName)}><ExternalLink size={size} /></button>
}

function PromptImage({ item }: { item: VocabularyItem }) {
  const [src, setSrc] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    invoke<string | null>('load_vocabulary_image', { note: item.imageNote })
      .then((url) => { if (!cancelled) setSrc(url) })
      .catch((error) => {
        if (cancelled) return
        setSrc(null)
        console.error(`Could not load image for ${item.title}:`, error)
      })
    return () => { cancelled = true }
  }, [item])

  return src ? <img className="prompt-image" src={src} alt={`Visual clue for ${item.title}`} /> : null
}

function formatDue(date: Date) {
  const now = new Date()
  if (date.getTime() <= now.getTime()) return 'Due now'
  const days = Math.ceil((date.getTime() - now.getTime()) / 86_400_000)
  if (days === 1) return 'Tomorrow'
  if (days < 30) return `In ${days} days`
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function App() {
  const [items, setItems] = useState<VocabularyItem[]>(() => isTauri() ? [] : [{
    id: 'example',
    title: 'example',
    kind: 'word',
    definition: 'Something that illustrates an idea.',
    examples: 'This sentence is an example.',
    path: 'word/example.md',
  }])
  const [store, setStore] = useState<ReviewStore>(() => loadReviewStore())
  const [view, setView] = useState<View>('today')
  const [revealed, setRevealed] = useState(false)
  const [sessionIds, setSessionIds] = useState<string[]>([])
  const [sessionTotal, setSessionTotal] = useState(0)
  const [sessionStarted, setSessionStarted] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [menuId, setMenuId] = useState<string | null>(null)
  const [projectError, setProjectError] = useState('')
  const [libraryError, setLibraryError] = useState('')
  const [libraryRefreshing, setLibraryRefreshing] = useState(false)
  const [libraryRefreshRequest, setLibraryRefreshRequest] = useState(0)
  const [vocabularyConfig, setVocabularyConfig] = useState<VocabularyConfig | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const [healthIssues, setHealthIssues] = useState<string[]>([])
  const [persistenceReady, setPersistenceReady] = useState(false)
  const [persistenceError, setPersistenceError] = useState('')
  const [persistenceSaving, setPersistenceSaving] = useState(false)
  const savingReview = useRef(false)
  const [interfaceZoom, setInterfaceZoom] = useState(() => {
    const stored = Number(localStorage.getItem(ZOOM_STORAGE_KEY))
    return Number.isFinite(stored) && stored > 0 ? clampZoom(stored) : 1.15
  })

  useEffect(() => {
    let cancelled = false
    loadPersistentReviewStore()
      .then((persistedStore) => {
        if (cancelled) return
        setStore(persistedStore)
        setPersistenceReady(true)
      })
      .catch((error) => {
        if (!cancelled) setPersistenceError(`Could not load review progress: ${String(error)}. Restart Wordloom to retry.`)
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!isTauri()) return
    invoke<VocabularyConfig>('get_vocabulary_config')
      .then(setVocabularyConfig)
      .catch((error) => {
        setSettingsError(String(error))
        setSettingsOpen(true)
      })
  }, [])

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return
    let cancelled = false
    invoke<{ issues: string[] }>('check_health')
      .then((report) => { if (!cancelled) setHealthIssues(report.issues) })
      .catch((error) => { if (!cancelled) setHealthIssues([String(error)]) })
    return () => { cancelled = true }
  }, [libraryRefreshRequest, vocabularyConfig])

  useEffect(() => {
    if (!isTauri() || !vocabularyConfig) return
    let cancelled = false
    let loading = false

    async function refreshVocabulary() {
      if (loading) return
      loading = true
      setLibraryRefreshing(true)
      setLibraryError('')
      try {
        const runtimeItems = await invoke<VocabularyItem[]>('load_vocabulary')
        if (cancelled) return
        setItems(runtimeItems)
      } catch (error) {
        if (!cancelled) setLibraryError(String(error))
      } finally {
        loading = false
        if (!cancelled) setLibraryRefreshing(false)
      }
    }

    function handleFocus() {
      void refreshVocabulary()
    }

    void refreshVocabulary()
    window.addEventListener('focus', handleFocus)
    return () => {
      cancelled = true
      window.removeEventListener('focus', handleFocus)
    }
  }, [libraryRefreshRequest, vocabularyConfig])

  useEffect(() => {
    document.documentElement.style.setProperty('--interface-zoom', String(interfaceZoom))
    localStorage.setItem(ZOOM_STORAGE_KEY, String(interfaceZoom))
  }, [interfaceZoom])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!event.ctrlKey && !event.metaKey) return
      if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        setInterfaceZoom((current) => clampZoom(current + ZOOM_STEP))
      } else if (event.key === '-') {
        event.preventDefault()
        setInterfaceZoom((current) => clampZoom(current - ZOOM_STEP))
      } else if (event.key === '0') {
        event.preventDefault()
        setInterfaceZoom(1.15)
      }
    }

    function handleWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      setInterfaceZoom((current) => clampZoom(current + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP)))
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('wheel', handleWheel)
    }
  }, [])

  useEffect(() => {
    if (menuId === null) return
    function handlePointerDown(event: MouseEvent) {
      if (!(event.target as HTMLElement).closest('.row-actions')) setMenuId(null)
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [menuId])

  const dueItems = items.filter((item) => isDue(store, item.id))
  const vaultName = vocabularyConfig?.vaultPath.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Obsidian vault'
  const activeItem = items.find((item) => item.id === sessionIds[0])
  const reviewedToday = Object.values(store).filter((record) => isToday(record.reviewedAt)).length
  const intervals = activeItem ? previewIntervals(store, activeItem.id) : null
  const dailyTotal = reviewedToday + dueItems.length
  const dailyProgress = dailyTotal === 0 ? 100 : (reviewedToday / dailyTotal) * 100
  const sessionProgress = sessionTotal === 0 ? 0 : ((sessionTotal - sessionIds.length) / sessionTotal) * 100
  const filteredItems = items.filter((item) => {
    const record = store[item.id]
    const matchesFilter = filter === 'all'
      || (filter === 'due' && isDue(store, item.id))
      || (filter === 'learning' && Boolean(record) && !record.suspended)
      || (filter === 'suspended' && Boolean(record?.suspended))
    return item.title.toLowerCase().includes(query.toLowerCase()) && matchesFilter
  })

  function startSession() {
    if (!persistenceReady) return
    const dueIds = dueItems.map((item) => item.id)
    setSessionIds(dueIds)
    setSessionTotal(dueIds.length)
    setSessionStarted(true)
    setRevealed(false)
  }

  async function persistStore(next: ReviewStore): Promise<boolean> {
    if (!persistenceReady || savingReview.current) return false
    savingReview.current = true
    setPersistenceSaving(true)
    setPersistenceError('')
    try {
      await savePersistentReviewStore(next)
      setStore(next)
      return true
    } catch (error) {
      setPersistenceError(`Could not save review progress: ${String(error)}. Your change was not confirmed; please try again before closing Wordloom.`)
      return false
    } finally {
      savingReview.current = false
      setPersistenceSaving(false)
    }
  }

  async function rateActive(rating: Grade) {
    if (!persistenceReady || !activeItem) return
    if (!await persistStore(reviewCard(store, activeItem.id, rating))) return
    setSessionIds((current) => current.slice(1))
    setRevealed(false)
  }

  async function toggleItem(item: VocabularyItem) {
    if (!persistenceReady) return
    if (!await persistStore(toggleSuspended(store, item.id))) return
    setSessionIds((current) => current.filter((id) => id !== item.id))
    setMenuId(null)
  }

  async function resetItem(item: VocabularyItem) {
    if (!persistenceReady) return
    if (!await persistStore(resetCard(store, item.id))) return
    setSessionIds((current) => current.includes(item.id) ? current : [...current, item.id])
    setMenuId(null)
  }

  async function openProject() {
    setProjectError('')
    setToolsOpen(false)
    try {
      await invoke('open_vscode_project')
    } catch (error) {
      setProjectError(String(error))
    }
  }

  async function chooseVault() {
    setSettingsError('')
    try {
      const selected = await open({ directory: true, multiple: false, title: 'Choose Obsidian vault' })
      if (!selected) return
      const config = await invoke<VocabularyConfig>('set_vocabulary_config', { vaultPath: selected })
      setItems([])
      setSessionStarted(false)
      setSessionIds([])
      setVocabularyConfig(config)
      setSettingsOpen(false)
    } catch (error) {
      setSettingsError(String(error))
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Sparkles size={18} /></span><span>Wordloom</span></div>
        <nav aria-label="Primary navigation">
          <button className={view === 'today' ? 'nav-item active' : 'nav-item'} onClick={() => setView('today')}>
            <Clock3 size={18} /> Today {dueItems.length > 0 && <span className="nav-count">{dueItems.length}</span>}
          </button>
          <button className={view === 'library' ? 'nav-item active' : 'nav-item'} onClick={() => setView('library')}>
            <Library size={18} /> Library
          </button>
        </nav>
        <div className="sidebar-tools">
          <button className={toolsOpen ? 'nav-item tools-trigger active' : 'nav-item tools-trigger'} aria-expanded={toolsOpen} aria-haspopup="menu" onClick={() => setToolsOpen((current) => !current)}>
            <Code2 size={18} /> VS Code <ChevronDown className="tools-chevron" size={15} />
          </button>
          {toolsOpen && <div className="tools-menu" role="menu">
            <button role="menuitem" onClick={openProject}><Code2 size={16} /> Open in VS Code</button>
            <button role="menuitem" disabled={libraryRefreshing} onClick={() => { setLibraryRefreshRequest((current) => current + 1); setToolsOpen(false) }}><RefreshCcw size={16} /> {libraryRefreshing ? 'Refreshing library' : 'Refresh library'}</button>
            <button role="menuitem" onClick={() => { setSettingsOpen(true); setToolsOpen(false) }}><Settings size={16} /> Vocabulary settings</button>
          </div>}
        </div>
        {projectError && <p className="project-error" role="alert">{projectError}</p>}
        <div className="sidebar-progress">
          <div className="progress-copy"><span>Today's practice</span><strong>{reviewedToday}</strong></div>
          <div className="progress-track"><span style={{ width: `${dailyProgress}%` }} /></div>
          <small>{dueItems.length} remaining</small>
        </div>
        <div className="zoom-controls" aria-label="Interface zoom">
          <button title="Zoom out" onClick={() => setInterfaceZoom((current) => clampZoom(current - ZOOM_STEP))}><Minus size={14} /></button>
          <span>{Math.round(interfaceZoom * 100)}%</span>
          <button title="Zoom in" onClick={() => setInterfaceZoom((current) => clampZoom(current + ZOOM_STEP))}><Plus size={14} /></button>
        </div>
      </aside>

      <main>
        {persistenceError && <p className="project-error" role="alert">{persistenceError}</p>}
        {persistenceSaving && <p role="status">Saving review progress...</p>}
        {healthIssues.length > 0 && (
          <div className="health-banner" role="alert">
            <div>
              <strong>Startup check found {healthIssues.length === 1 ? 'an issue' : `${healthIssues.length} issues`}</strong>
              <ul>{healthIssues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
            </div>
            <button onClick={() => setSettingsOpen(true)}>Open settings</button>
          </div>
        )}
        {view === 'today' ? (
          <section className="page today-page">
            <header className="page-header">
              <div><p className="eyebrow">Daily practice</p><h1>Today</h1></div>
              <div className="day-summary"><span><strong>{dueItems.length}</strong> due</span><span><strong>{reviewedToday}</strong> reviewed</span></div>
            </header>

            {!sessionStarted ? (
              <div className="session-intro">
                <div className="curve-visual" aria-hidden="true"><span className="curve-line" /><span className="curve-point point-one" /><span className="curve-point point-two" /><span className="curve-point point-three" /></div>
                <p className="kicker">Your memory window is open</p>
                <h2>{dueItems.length === 0 ? 'You are caught up.' : `${dueItems.length} ${dueItems.length === 1 ? 'note is' : 'notes are'} ready to review.`}</h2>
                <p className="session-meta">About {Math.max(1, Math.ceil(dueItems.length * 0.6))} min · FSRS scheduled</p>
                <button className="primary-button" onClick={startSession} disabled={!persistenceReady || dueItems.length === 0}><Play size={17} fill="currentColor" />{persistenceReady ? 'Start review' : 'Loading reviews'}</button>
              </div>
            ) : activeItem ? (
              <div className="review-stage">
                <div className="review-progress"><span>{sessionIds.length} remaining</span><div className="review-progress-track"><span style={{ width: `${sessionProgress}%` }} /></div></div>
                <article className={revealed ? 'review-card revealed' : 'review-card'}>
                  <div className="card-topline">
                    <span className={`type-label ${activeItem.kind}`}>{activeItem.kind}</span>
                    <ObsidianButton item={activeItem} vaultName={vaultName} />
                  </div>
                  {!revealed && activeItem.imageNote && <PromptImage key={activeItem.id} item={activeItem} />}
                  <div className="prompt-area"><h2>{activeItem.title}</h2>{!revealed && <p>Recall the meaning and use it in a sentence.</p>}</div>
                  {revealed && <div className="answer-area">
                    <section><span>Meaning</span><p>{activeItem.definition || 'Open the full note to review the definition.'}</p></section>
                    {activeItem.examples && <section><span>In context</span><p>{activeItem.examples}</p></section>}
                  </div>}
                </article>
                {!revealed ? <button className="reveal-button" onClick={() => setRevealed(true)}>Reveal answer</button> : (
                  <div className="rating-row">{ratings.map((rating) => (
                    <button key={rating.value} disabled={persistenceSaving} className={`rating rating-${rating.label.toLowerCase()}`} onClick={() => rateActive(rating.value)}>
                      <span>{rating.label}</span><small>{intervals?.[rating.value] ?? ''}</small>
                    </button>
                  ))}</div>
                )}
              </div>
            ) : (
              <div className="empty-state complete-state">
                <span className="complete-mark"><Check size={28} /></span><h1>Session complete</h1>
                <p>{reviewedToday} reviewed today. Your next cards will appear when they are due.</p>
                <button className="secondary-button" onClick={() => { setSessionStarted(false); setView('library') }}>Browse library <ChevronRight size={16} /></button>
              </div>
            )}
          </section>
        ) : (
          <LibraryView items={items} vaultName={vaultName} store={store} filteredItems={filteredItems} filter={filter} query={query} menuId={menuId}
            error={libraryError} refreshing={libraryRefreshing} onRefresh={() => setLibraryRefreshRequest((current) => current + 1)}
            onFilter={setFilter} onQuery={setQuery} onMenu={setMenuId} onToggle={toggleItem} onReset={resetItem} />
        )}
      </main>
      {settingsOpen && <div className="settings-backdrop" role="presentation" onMouseDown={() => vocabularyConfig && setSettingsOpen(false)}>
        <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
          <header><div><p className="eyebrow">Vocabulary source</p><h2 id="settings-title">Obsidian vault</h2></div>{vocabularyConfig && <button className="icon-button" aria-label="Close settings" title="Close" onClick={() => setSettingsOpen(false)}><X size={18} /></button>}</header>
          <p>Choose the vault that contains your <strong>word</strong> folder.</p>
          <div className="vault-path">{vocabularyConfig?.vaultPath ?? 'No vault configured'}</div>
          {settingsError && <p className="settings-error" role="alert">{settingsError}</p>}
          <button className="primary-button" onClick={chooseVault}><Library size={17} /> Choose vault</button>
        </section>
      </div>}
    </div>
  )
}

type LibraryViewProps = {
  items: VocabularyItem[]; vaultName: string; store: ReviewStore; filteredItems: VocabularyItem[]; filter: LibraryFilter;
  query: string; menuId: string | null; onFilter: (value: LibraryFilter) => void; onQuery: (value: string) => void;
  error: string; refreshing: boolean; onRefresh: () => void;
  onMenu: (value: string | null) => void; onToggle: (item: VocabularyItem) => void; onReset: (item: VocabularyItem) => void;
}

function LibraryView({ items, vaultName, store, filteredItems, filter, query, menuId, error, refreshing, onRefresh, onFilter, onQuery, onMenu, onToggle, onReset }: LibraryViewProps) {
  return <section className="page library-page">
    <header className="page-header library-header">
      <div><p className="eyebrow">{items.length} notes indexed</p><h1>Library</h1></div>
      <button className="secondary-button" onClick={onRefresh} disabled={refreshing}><RefreshCcw size={16} /> {refreshing ? 'Refreshing' : 'Refresh'}</button>
    </header>
    {error && <p className="project-error" role="alert">Library refresh failed: {error}</p>}
    <div className="library-tools">
      <label className="search-field"><Search size={17} /><input aria-label="Search words and phrases" value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search words and phrases" />{query && <button aria-label="Clear search" title="Clear search" onClick={() => onQuery('')}><X size={15} /></button>}</label>
      <div className="filter-tabs" role="group" aria-label="Filter vocabulary">
        {(['all', 'due', 'learning', 'suspended'] as LibraryFilter[]).map((value) => <button key={value} className={filter === value ? 'active' : ''} onClick={() => onFilter(value)}>{value}</button>)}
      </div>
    </div>
    <div className="library-list">
      <div className="list-heading"><span>Note</span><span>Status</span><span>Next review</span><span /></div>
      {filteredItems.map((item) => {
        const record = store[item.id]
        const status = record?.suspended ? 'Paused' : !record ? 'New' : isDue(store, item.id) ? 'Due' : 'Learning'
        return <article className="library-row" key={item.id}>
          <button className="note-title" onClick={() => openInObsidian(item, vaultName)}><span className="note-icon"><BookOpenText size={18} /></span><span><strong>{item.title}</strong><small>{item.kind}</small></span></button>
          <span className={`status status-${status.toLowerCase()}`}>{status}</span>
          <span className="next-review">{record?.suspended ? '—' : formatDue(getCard(store, item.id).due)}</span>
          <div className="row-actions">
            <ObsidianButton item={item} vaultName={vaultName} size={17} />
            <button className="icon-button" aria-label={`More actions for ${item.title}`} title="More actions" onClick={() => onMenu(menuId === item.id ? null : item.id)}><MoreHorizontal size={18} /></button>
            {menuId === item.id && <div className="action-menu">
              <button onClick={() => onToggle(item)}>{record?.suspended ? <Play size={15} /> : <Pause size={15} />}{record?.suspended ? 'Resume' : 'Suspend'}</button>
              <button onClick={() => onReset(item)}><RefreshCcw size={15} /> Reset progress</button>
            </div>}
          </div>
        </article>
      })}
      {filteredItems.length === 0 && <div className="no-results">No matching notes</div>}
    </div>
  </section>
}

export default App