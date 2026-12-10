import type { DomainActionOutcome, DomainDeps, EntryRow } from '@/data/types'

export const MODULE = 'qacheck'
export const ENTITY = '质量检查'
export const NAME = '质量检查'
export const OPERATION_TERM = "确认记录"
export const FIELDS = ["检查项", "检查结论", "检查日期", "观测组", "观测轮", "核对角", "容许偏差", "引用读数", "重测口径", "签发范围", "待核原因", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["检查项", "检查结论", "检查日期"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认记录": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

// 本轮下发的核对参数：质检单未逐项填写时按本轮口径取值。
export const ROUND_DEFAULTS = {
  观测轮: 'R1',
  核对角: '2.000',
  容许偏差: '0.100',
}

export const CONCLUSION_PENDING = '待核'
export const CONCLUSION_PASS = '合格'
export const CONCLUSION_OVER = '超限需重测'

export const SCOPE_PARTIAL = '局部'
export const SCOPE_FULL = '整轮'

// 角度以度为单位，精确到千分之一度；空值或非法角度不能作为已核对的证据。
const ANGLE_PATTERN = /^-?\d+(\.\d{1,3})?$/

export function parseAngleMilli(text: string): number | null {
  const trimmed = text.trim()
  if (!ANGLE_PATTERN.test(trimmed)) return null
  const value = Number(trimmed)
  if (!Number.isFinite(value) || Math.abs(value) > 360) return null
  return Math.round(value * 1000)
}

function text(row: EntryRow, field: string): string {
  const value = row[field]
  return value === undefined || value === null ? '' : String(value).trim()
}

type ReadingRef = { regNo: string; version: string }

// 引用读数格式：登记编号@版次，逗号分隔；版次可省略（@、:、： 均可分隔）。
function parseRefs(raw: string): ReadingRef[] | null {
  const tokens = raw.split(/[,，、;；\s]+/).map((token) => token.trim()).filter(Boolean)
  if (!tokens.length) return null
  const refs: ReadingRef[] = []
  for (const token of tokens) {
    const match = token.match(/^([A-Za-z0-9][A-Za-z0-9-]*)(?:[@:：#]([A-Za-z0-9][A-Za-z0-9.]*))?$/)
    if (!match) return null
    refs.push({ regNo: match[1], version: match[2] ?? '' })
  }
  return refs
}

function versionRank(version: string): number {
  const match = version.match(/(\d+)/)
  return match ? Number(match[1]) : 0
}

// 核实读数是否属于本轮：登记号、版次、观测轮、观测组与已确认状态逐项核对，
// 同号其他轮的已确认读数不能补足本轮。
function pickReading(readings: EntryRow[], ref: ReadingRef, round: string, group: string): EntryRow | null {
  const candidates = readings.filter((row) => {
    if (text(row, '登记编号') !== ref.regNo) return false
    if (String(row.status) !== '已确认') return false
    if (ref.version && text(row, '生效版本') !== ref.version) return false
    const rowRound = text(row, '观测轮')
    if (rowRound && rowRound !== round) return false
    const rowGroup = text(row, '观测组')
    if (group && rowGroup && rowGroup !== group) return false
    return true
  })
  if (!candidates.length) return null
  return candidates.sort((a, b) => versionRank(text(b, '生效版本')) - versionRank(text(a, '生效版本')))[0]
}

function evaluateAngleCheck(row: EntryRow, deps: DomainDeps): DomainActionOutcome {
  const qaNo = text(row, '登记编号') || `#${row.id}`
  const round = text(row, '观测轮') || ROUND_DEFAULTS.观测轮
  const group = text(row, '观测组')
  const checkAngleText = text(row, '核对角') || ROUND_DEFAULTS.核对角
  const toleranceText = text(row, '容许偏差') || ROUND_DEFAULTS.容许偏差

  // 证据不足：留下待核原因，不予办结，也不签发任何重测资格。
  const hold = (reason: string): DomainActionOutcome => ({
    ok: true,
    message: `证据不足，检查结论维持「待核」：${reason}`,
    row: { 检查结论: CONCLUSION_PENDING, 待核原因: reason, 签发范围: '', status: '待确认', pending: true },
  })

  const checkMilli = parseAngleMilli(checkAngleText)
  if (checkMilli === null) {
    return hold(`核对角「${checkAngleText}」为空或非法，不能作为已核对的证据`)
  }
  const toleranceMilli = parseAngleMilli(toleranceText)
  if (toleranceMilli === null || toleranceMilli < 0) {
    return hold(`容许偏差「${toleranceText}」为空或非法`)
  }
  const refs = parseRefs(text(row, '引用读数'))
  if (!refs) {
    return hold('引用读数为空或格式无法识别（应为 登记编号@版次，逗号分隔）')
  }

  const readings = deps.rowsOf('tsreading')
  const used: { ref: ReadingRef; row: EntryRow; over: boolean }[] = []
  for (const ref of refs) {
    const reading = pickReading(readings, ref, round, group)
    if (!reading) {
      return hold(
        `读数 ${ref.regNo}${ref.version ? `（版次 ${ref.version}）` : ''} 本轮未取得已确认状态` +
        '（同号其他轮的已确认读数不能补足本轮）',
      )
    }
    const angleMilli = parseAngleMilli(text(reading, '垂直角'))
    if (angleMilli === null) {
      return hold(`读数 ${ref.regNo} 的垂直角为空或非法，不能作为已核对的证据`)
    }
    // 等于上限仍属合格范围，超出才需重测。
    used.push({ ref, row: reading, over: Math.abs(angleMilli - checkMilli) > toleranceMilli })
  }

  const overItems = used.filter((item) => item.over)
  if (!overItems.length) {
    return {
      ok: true,
      message: `${used.length} 项读数与核对角的偏差均在容许范围（≤${toleranceText} 度），检查结论：合格，不签发重测资格`,
      row: { 检查结论: CONCLUSION_PASS, 签发范围: '无需重测', 待核原因: '', status: '已确认', pending: false },
    }
  }

  // 有超限：按本轮重测口径签发。局部口径只准许超限项；整轮口径全组同轮重测；
  // 两项都超限则都需重测。不能把原组判成合格。
  const fullScope = text(row, '重测口径').includes(SCOPE_FULL)
  const members = fullScope || overItems.length === used.length ? used : overItems
  const scopeName = fullScope ? SCOPE_FULL : SCOPE_PARTIAL
  const memberNos = members.map((item) => item.ref.regNo)

  // 本轮实际签发的范围记入观测组台账：先撤掉本单本轮旧签发，再按成员逐条落许可。
  const ledger = deps.rowsOf('observset')
  const kept = ledger.filter(
    (entry) => !(
      text(entry, '申请类型') === '重测许可' &&
      text(entry, '质检号') === qaNo &&
      text(entry, '观测轮') === round
    ),
  )
  let nextId = Math.max(0, ...kept.map((entry) => Number(entry.id) || 0)) + 1
  const grants: EntryRow[] = members.map((item) => ({
    id: nextId++,
    status: '已确认',
    pending: false,
    abnormal: false,
    组名: group || '重测许可',
    观测员: '',
    记录员: '',
    申请类型: '重测许可',
    观测轮: round,
    关联读数: item.ref.regNo,
    许可范围: scopeName,
    质检号: qaNo,
    读数版次: text(item.row, '生效版本'),
    登记编号: `GRANT-${qaNo}-${item.ref.regNo}`,
    负责人: text(row, '负责人'),
    生效版本: text(row, '生效版本'),
    附注: `依 ${qaNo} 本轮实测偏差签发`,
  }))

  return {
    ok: true,
    message: `检查结论：超限需重测；已按${scopeName}重测当次签发重测资格：${memberNos.join('、')}`,
    row: {
      检查结论: CONCLUSION_OVER,
      签发范围: `${scopeName}重测：${memberNos.join(',')}`,
      待核原因: '',
      status: '已确认',
      pending: false,
    },
    writeModules: { observset: [...kept, ...grants] },
  }
}

// 引用本轮读数的质检单按垂直角规则办理；普通质检单返回 null 走通用流转。
export function resolveAction(row: EntryRow, action: string, deps: DomainDeps): DomainActionOutcome | null {
  if (action !== OPERATION_TERM) return null
  if (!text(row, '引用读数')) return null
  if (String(row.status) === '已确认') {
    return { ok: true, message: `该质量检查已办结（检查结论：${text(row, '检查结论') || '—'}），不重复办理` }
  }
  return evaluateAngleCheck(row, deps)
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
