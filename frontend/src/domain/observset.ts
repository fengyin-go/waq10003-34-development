import type { DomainActionOutcome, DomainDeps, EntryRow } from '@/data/types'

export const MODULE = 'observset'
export const ENTITY = '观测组'
export const NAME = '观测组'
export const OPERATION_TERM = "确认记录"
export const FIELDS = ["组名", "观测员", "记录员", "申请类型", "观测轮", "关联读数", "许可范围", "质检号", "读数版次", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["组名", "观测员", "记录员"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认记录": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export const APPLICATION_REOBSERVE = '重新观测'
export const LEDGER_GRANT = '重测许可'

function text(row: EntryRow, field: string): string {
  const value = row[field]
  return value === undefined || value === null ? '' : String(value).trim()
}

// 重新观测申请须本轮质量检查已签发对应读数的重测资格方可确认；
// 普通观测组记录返回 null 走通用流转，兼容历史台账中已办好的记录。
export function resolveAction(row: EntryRow, action: string, deps: DomainDeps): DomainActionOutcome | null {
  if (action !== OPERATION_TERM) return null
  if (text(row, '申请类型') !== APPLICATION_REOBSERVE) return null
  if (String(row.status) === '已确认') {
    return { ok: true, message: '该重新观测申请已办结，同次申请只记一次，不重复登记' }
  }
  const readingNo = text(row, '关联读数')
  const round = text(row, '观测轮')
  const grants = deps
    .rowsOf(MODULE)
    .filter((entry) => {
      if (Number(entry.id) === Number(row.id)) return false
      if (text(entry, '申请类型') !== LEDGER_GRANT) return false
      if (String(entry.status) !== '已确认') return false
      if (text(entry, '关联读数') !== readingNo) return false
      const grantRound = text(entry, '观测轮')
      if (round && grantRound && grantRound !== round) return false
      return true
    })
    .sort((a, b) => Number(b.id) - Number(a.id))
  if (!grants.length) {
    return {
      ok: false,
      message: `本轮质量检查尚未签发 ${readingNo || '该读数'} 的重测资格，不能确认重新观测申请`,
    }
  }
  const grant = grants[0]
  const scope = text(grant, '许可范围')
  const qaNo = text(grant, '质检号')
  const version = text(grant, '读数版次')
  return {
    ok: true,
    message: `已获准重新观测（本轮许可范围：${scope}，质检号：${qaNo}，实际采用的原读数版次：${version}）`,
    row: {
      status: '已确认',
      pending: false,
      许可范围: scope,
      质检号: qaNo,
      读数版次: version,
    },
  }
}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
