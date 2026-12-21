import {
  createEmptyCard,
  fsrs,
  Rating,
  type Card,
  type Grade,
} from 'ts-fsrs'
import { isTauri } from '@tauri-apps/api/core'
import Database from '@tauri-apps/plugin-sql'

export type VocabularyItem = {
  id: string
  title: string
  kind: 'word' | 'phrase'
  definition: string
  examples: string
  imageNote?: string
  path: string
}

export type ReviewRecord = {
  card: Card
  reviewedAt?: string
  suspended?: boolean
}

export type ReviewStore = Record<string, ReviewRecord>

const STORAGE_KEY = 'wordloom.review-state.v1'
const DATABASE_URL = 'sqlite:wordloom.db'
const scheduler = fsrs({
  request_retention: 0.9,
  maximum_interval: 3650,
  enable_fuzz: true,
  enable_short_term: true,
})

const dateFields = ['due', 'last_review'] as const

export const ratings = [
  { value: Rating.Again, label: 'Again' },
  { value: Rating.Hard, label: 'Hard' },
  { value: Rating.Good, label: 'Good' },
  { value: Rating.Easy, label: 'Easy' },
] as const

function restoreCard(card: Card): Card {
  const restored = { ...card }
  for (const field of dateFields) {
    if (restored[field]) restored[field] = new Date(restored[field])
  }
  return restored
}

function parseReviewStore(payload: string): ReviewStore | undefined {
  try {
    const parsed = JSON.parse(payload) as ReviewStore
    return Object.fromEntries(
      Object.entries(parsed).map(([id, record]) => [
        id,
        { ...record, card: restoreCard(record.card) },
      ]),
    )
  } catch {
    return undefined
  }
}

export function loadReviewStore(): ReviewStore {
  return parseReviewStore(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}
}

export function saveReviewStore(store: ReviewStore) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
}

export async function loadPersistentReviewStore(): Promise<ReviewStore> {
  const localStore = loadReviewStore()
  if (!isTauri()) return localStore

  const database = await Database.load(DATABASE_URL)
  const rows = await database.select<Array<{ payload: string }>>(
    'SELECT payload FROM review_state WHERE id = 1',
  )
  if (rows.length > 0) {
    const databaseStore = parseReviewStore(rows[0].payload)
    if (!databaseStore) throw new Error('The saved review database is invalid. Review progress has not been overwritten.')
    localStorage.setItem(STORAGE_KEY, rows[0].payload)
    return databaseStore
  }

  if (Object.keys(localStore).length > 0) await savePersistentReviewStore(localStore)
  return localStore
}

export async function savePersistentReviewStore(store: ReviewStore) {
  if (!isTauri()) {
    saveReviewStore(store)
    return
  }

  const database = await Database.load(DATABASE_URL)
  await database.execute(
    `INSERT INTO review_state (id, payload, updated_at) VALUES (1, $1, $2)
     ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    [JSON.stringify(store), new Date().toISOString()],
  )
  saveReviewStore(store)
}

export function getCard(store: ReviewStore, id: string): Card {
  return store[id]?.card ?? createEmptyCard()
}

export function isDue(store: ReviewStore, id: string, now = new Date()) {
  return !store[id]?.suspended && getCard(store, id).due.getTime() <= now.getTime()
}

export function reviewCard(
  store: ReviewStore,
  id: string,
  rating: Grade,
  now = new Date(),
): ReviewStore {
  const result = scheduler.next(getCard(store, id), now, rating)
  return {
    ...store,
    [id]: {
      ...store[id],
      card: result.card,
      reviewedAt: now.toISOString(),
    },
  }
}

export function toggleSuspended(store: ReviewStore, id: string): ReviewStore {
  return {
    ...store,
    [id]: {
      ...store[id],
      card: getCard(store, id),
      suspended: !store[id]?.suspended,
    },
  }
}

export function resetCard(store: ReviewStore, id: string): ReviewStore {
  const next = { ...store }
  delete next[id]
  return next
}

export function previewIntervals(store: ReviewStore, id: string, now = new Date()) {
  const preview = scheduler.repeat(getCard(store, id), now)
  return Object.fromEntries(
    ratings.map(({ value }) => [value, formatInterval(preview[value].card.due, now)]),
  ) as Record<Grade, string>
}

export function formatInterval(due: Date, from = new Date()) {
  const minutes = Math.max(1, Math.round((due.getTime() - from.getTime()) / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d`
  return `${Math.round(days / 30)}mo`
}