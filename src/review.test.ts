import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Rating } from 'ts-fsrs'
import {
  isDue, loadPersistentReviewStore, loadReviewStore, resetCard, reviewCard,
  savePersistentReviewStore, toggleSuspended,
} from './review'

const sql = vi.hoisted(() => ({
  payload: undefined as string | undefined,
  execute: vi.fn(),
  select: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/plugin-sql', () => ({
  default: { load: async () => sql },
}))

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
  })
  sql.payload = undefined
  sql.execute.mockReset().mockImplementation(async (_query: string, values: string[]) => {
    sql.payload = values[0]
  })
  sql.select.mockReset().mockImplementation(async () =>
    sql.payload === undefined ? [] : [{ payload: sql.payload }],
  )
})

describe('persistent reviews', () => {
  it('restores reviewed cards and due counts from the database after losing the browser cache', async () => {
    const now = new Date('2026-12-21T02:00:00Z')
    const reviewed = reviewCard({}, 'word/example.md', Rating.Easy, now)
    await savePersistentReviewStore(reviewed)
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })

    const reopened = await loadPersistentReviewStore()
    expect(reopened).toEqual(reviewed)
    expect(isDue(reopened, 'word/example.md', now)).toBe(false)
    expect(reopened['word/example.md'].card.due).toBeInstanceOf(Date)
    expect(reopened['word/example.md'].card.last_review).toBeInstanceOf(Date)
  })

  it('persists suspension and resets across reloads', async () => {
    await savePersistentReviewStore(toggleSuspended({}, 'example'))
    const reopened = await loadPersistentReviewStore()
    expect(isDue(reopened, 'example')).toBe(false)
    await savePersistentReviewStore(resetCard(reopened, 'example'))
    expect(await loadPersistentReviewStore()).toEqual({})
  })

  it('reports denied writes without replacing the last confirmed cache or database', async () => {
    const saved = reviewCard({}, 'first', Rating.Easy)
    await savePersistentReviewStore(saved)
    sql.execute.mockRejectedValueOnce(new Error('sql.execute not allowed'))
    await expect(savePersistentReviewStore(reviewCard(saved, 'second', Rating.Good)))
      .rejects.toThrow('sql.execute not allowed')
    expect(loadReviewStore()).toEqual(saved)
    expect(await loadPersistentReviewStore()).toEqual(saved)
  })

  it('does not confirm the cache until the database write completes', async () => {
    let commit = () => {}
    sql.execute.mockImplementationOnce(() => new Promise<void>((resolve) => { commit = resolve }))
    const reviewed = reviewCard({}, 'example', Rating.Easy)
    const pending = savePersistentReviewStore(reviewed)
    await vi.waitFor(() => expect(sql.execute).toHaveBeenCalled())
    expect(loadReviewStore()).toEqual({})
    commit()
    await pending
    expect(loadReviewStore()).toEqual(reviewed)
  })

  it('blocks loading failures and invalid database payloads instead of silently using an empty store', async () => {
    sql.select.mockRejectedValueOnce(new Error('database unavailable'))
    await expect(loadPersistentReviewStore()).rejects.toThrow('database unavailable')
    sql.payload = 'invalid JSON'
    await expect(loadPersistentReviewStore()).rejects.toThrow('saved review database is invalid')
    expect(sql.execute).not.toHaveBeenCalled()
  })
})
