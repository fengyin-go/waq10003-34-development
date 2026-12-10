import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：按模块分键存放。办理动作只序列化被改动的模块，
// 水准标石等大模块的存量数据不再拖累其他模块的办理耗时。
// 旧版整库单键（survey-station:entries）的数据在首次打开时自动拆分迁移。
const LEGACY_STORAGE_KEY = 'survey-station:entries'
const STORAGE_PREFIX = 'survey-station:entries:'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null
    }
    return window.localStorage
  } catch {
    return null
  }
}

function moduleStorageKey(key: string): string {
  return `${STORAGE_PREFIX}${key}`
}

function readModule(key: string): EntryRow[] | null {
  const store = storage()
  if (!store) return null
  const raw = store.getItem(moduleStorageKey(key))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as EntryRow[]
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function writeModule(key: string, rows: EntryRow[]): void {
  const store = storage()
  if (!store) return
  store.setItem(moduleStorageKey(key), JSON.stringify(rows))
}

// 兼容旧版整库单键：读到就按模块拆分写回，并移除旧键，之后不再回读旧键，
// 避免拆分后的新数据被旧键里的过期快照覆盖。
function migrateLegacy(): Record<string, EntryRow[]> {
  const legacy: Record<string, EntryRow[]> = {}
  const store = storage()
  if (!store) return legacy
  const raw = store.getItem(LEGACY_STORAGE_KEY)
  if (!raw) return legacy
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    for (const [key, rows] of Object.entries(parsed)) {
      if (!Array.isArray(rows)) continue
      legacy[key] = rows
      if (store.getItem(moduleStorageKey(key)) === null) {
        writeModule(key, rows)
      }
    }
  } catch {
    // 旧键损坏时按无旧数据处理
  }
  store.removeItem(LEGACY_STORAGE_KEY)
  return legacy
}

function readStorage(): Record<string, EntryRow[]> {
  const legacy = migrateLegacy()
  const result: Record<string, EntryRow[]> = {}
  for (const key of Object.keys(SEED_ROWS)) {
    const stored = readModule(key)
    if (stored) {
      result[key] = stored
      continue
    }
    if (legacy[key]) {
      result[key] = legacy[key]
      writeModule(key, legacy[key])
      continue
    }
    result[key] = clone(SEED_ROWS[key])
    writeModule(key, result[key])
  }
  // 旧数据里可能有种子之外的模块，一并保留
  for (const [key, rows] of Object.entries(legacy)) {
    if (!(key in result)) {
      result[key] = rows
    }
  }
  return result
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  writeModule(key, rows)
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return LEGACY_STORAGE_KEY
}

export function storagePrefix(): string {
  return STORAGE_PREFIX
}
