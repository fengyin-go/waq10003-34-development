import type { DomainActionOutcome, DomainDeps, EntryRow } from '@/data/types'

import * as cpoint from './cpoint'
import * as leveling from './leveling'
import * as traverse_st from './traverse_st'
import * as gnss from './gnss'
import * as tsreading from './tsreading'
import * as benchmark from './benchmark'
import * as monument from './monument'
import * as adjustment from './adjustment'
import * as transform from './transform'
import * as errorbudget from './errorbudget'
import * as calibration from './calibration'
import * as observset from './observset'
import * as networkadj from './networkadj'
import * as datum from './datum'
import * as projection from './projection'
import * as sketchbook from './sketchbook'
import * as qacheck from './qacheck'
import * as datapack from './datapack'

// 各模块的通用契约；resolveAction 为可选的模块自定办理规则，
// 返回 null 表示该动作仍走通用状态流转。
export interface DomainModule {
  validate(values: Record<string, string>): string[]
  actionTarget(action: string): string | undefined
  domainSnapshot(rows: EntryRow[]): unknown
  resolveAction?: (row: EntryRow, action: string, deps: DomainDeps) => DomainActionOutcome | null
}

const DOMAINS: Record<string, DomainModule> = {
  cpoint,
  leveling,
  traverse_st,
  gnss,
  tsreading,
  benchmark,
  monument,
  adjustment,
  transform,
  errorbudget,
  calibration,
  observset,
  networkadj,
  datum,
  projection,
  sketchbook,
  qacheck,
  datapack,
}

export function domainFor(key: string): DomainModule {
  const domain = DOMAINS[key]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
