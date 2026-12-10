/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

/** 模块自定办理规则读取其他模块数据的入口。 */
export type DomainDeps = {
  rowsOf: (module: string) => EntryRow[]
}

/** 模块自定办理规则的回执：row 合并写回当前记录，writeModules 整体落盘其他模块。 */
export type DomainActionOutcome = {
  ok: boolean
  message: string
  row?: Record<string, string | number | boolean>
  writeModules?: Record<string, EntryRow[]>
}

export type ResolveAction = (
  row: EntryRow,
  action: string,
  deps: DomainDeps,
) => DomainActionOutcome | null

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}
