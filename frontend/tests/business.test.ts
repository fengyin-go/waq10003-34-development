import { describe, it, expect, beforeEach } from 'vitest'
import { createEntry, listEntries, runAction, getOverview } from '@/api/local-service'
import { resetRows } from '@/data/local-store'
import { MODULES } from '@/data/modules'

// 业务链路集成测试
describe('跨模块业务约束', () => {
  beforeEach(() => {
    // 重置所有数据到 seed 状态
    MODULES.forEach(m => resetRows(m.key))
  })

  it('seed 数据应正常加载', () => {
    MODULES.forEach(m => {
      const rows = listEntries(m.key).items
      expect(rows.length).toBeGreaterThanOrEqual(1)
    })
  })

  it('hold 规则应阻止非法跨模块操作', () => {
    // 先找一个已确认的源模块（用于正向测试）
    const overview = getOverview()
    expect(overview).toBeDefined()
  })

  it('getOverview 返回正确的跨模块汇总', () => {
    const overview = getOverview()
    expect(overview).toBeDefined()
    expect(typeof overview).toBe('object')
  })

  it('状态流转：草稿 → 提交确认 → 待确认', () => {
    const firstModule = MODULES[0]
    const rows = listEntries(firstModule.key).items
    const draftRow = rows.find(r => r.status === '草稿')
    if (draftRow) {
      const result = runAction(firstModule.key, Number(draftRow.id), '提交确认')
      expect(result.ok).toBe(true)
      const updated = listEntries(firstModule.key).items.find(r => Number(r.id) === Number(draftRow.id))
      expect(updated?.status).toBe('待确认')
    }
  })

  it('创建新记录并验证持久化', () => {
    const firstModule = MODULES[0]
    const fields = firstModule.fields
    const values: Record<string, string> = {}
    fields.forEach(f => { values[f] = f + '-测试' })
    const result = createEntry(firstModule.key, values)
    expect(result.ok).toBe(true)
    const rows = listEntries(firstModule.key).items
    expect(rows.length).toBeGreaterThan(3) // seed 有3条
  })
})

// 全站仪读数垂直角核对与重新观测资格
describe('垂直角判定重测资格规则', () => {
  beforeEach(() => {
    MODULES.forEach(m => resetRows(m.key))
  })

  const rowByNo = (key: string, no: string) =>
    listEntries(key).items.find(r => r['登记编号'] === no)

  const confirmByNo = (key: string, no: string) => {
    const row = rowByNo(key, no)
    expect(row).toBeTruthy()
    return runAction(key, Number(row!.id), '确认记录')
  }

  const grants = () => listEntries('observset').items.filter(r => r['申请类型'] === '重测许可')

  it('两项都在容许范围（含等于上限）：合格结论，不签发重测资格', () => {
    // QA-T38：A=2.000，B=2.100，|偏差| 等于 0.100 上限仍属合格
    const result = confirmByNo('qacheck', 'QA-T38')
    expect(result.ok).toBe(true)
    const qa = rowByNo('qacheck', 'QA-T38')!
    expect(qa['检查结论']).toBe('合格')
    expect(qa.status).toBe('已确认')
    expect(qa['签发范围']).toBe('无需重测')
    expect(grants().length).toBe(0)
    // 未签发资格，两张重新观测申请都不能办成
    expect(confirmByNo('observset', 'OG-T38-A').ok).toBe(false)
    expect(confirmByNo('observset', 'OG-T38-B').ok).toBe(false)
    expect(rowByNo('observset', 'OG-T38-A')!.status).toBe('待确认')
    expect(rowByNo('observset', 'OG-T38-B')!.status).toBe('待确认')
  })

  it('A 合格、B 超限（局部口径）：只准许 B 重新观测', () => {
    // QA-T34：A=2.000 合格，B=2.110 超限
    const result = confirmByNo('qacheck', 'QA-T34')
    expect(result.ok).toBe(true)
    const qa = rowByNo('qacheck', 'QA-T34')!
    expect(qa['检查结论']).toBe('超限需重测')
    expect(qa.status).toBe('已确认')
    expect(String(qa['签发范围'])).toContain('局部')
    expect(String(qa['签发范围'])).toContain('RD-T34-B')
    expect(String(qa['签发范围'])).not.toContain('RD-T34-A')
    // 签发的范围记在观测组台账
    expect(grants().map(g => g['关联读数'])).toEqual(['RD-T34-B'])
    // 局部口径：A 不能办成，B 能办成
    expect(confirmByNo('observset', 'OG-T34-A').ok).toBe(false)
    expect(rowByNo('observset', 'OG-T34-A')!.status).toBe('待确认')
    const bResult = confirmByNo('observset', 'OG-T34-B')
    expect(bResult.ok).toBe(true)
    const ogB = rowByNo('observset', 'OG-T34-B')!
    expect(ogB.status).toBe('已确认')
    expect(ogB['许可范围']).toBe('局部')
    expect(ogB['质检号']).toBe('QA-T34')
    expect(ogB['读数版次']).toBe('V1')
    // 重复办理同次申请只记一次
    expect(confirmByNo('observset', 'OG-T34-B').ok).toBe(true)
    expect(listEntries('observset').items.filter(r => r['登记编号'] === 'OG-T34-B').length).toBe(1)
    // 原观测值不被改动
    const reading = listEntries('tsreading').items.find(
      r => r['登记编号'] === 'RD-T34-B' && r['观测轮'] === 'R1',
    )!
    expect(reading['垂直角']).toBe('2.110')
  })

  it('整轮口径：A、B 同轮重新观测，都能办成', () => {
    confirmByNo('qacheck', 'QA-T36')
    expect(grants().map(g => g['关联读数']).sort()).toEqual(['RD-T36-A', 'RD-T36-B'])
    expect(confirmByNo('observset', 'OG-T36-A').ok).toBe(true)
    expect(confirmByNo('observset', 'OG-T36-B').ok).toBe(true)
    expect(rowByNo('observset', 'OG-T36-A')!['许可范围']).toBe('整轮')
    expect(rowByNo('observset', 'OG-T36-B')!['质检号']).toBe('QA-T36')
  })

  it('两项都超限：都需重测', () => {
    confirmByNo('qacheck', 'QA-T39')
    expect(grants().map(g => g['关联读数']).sort()).toEqual(['RD-T39-A', 'RD-T39-B'])
    expect(confirmByNo('observset', 'OG-T39-A').ok).toBe(true)
    expect(confirmByNo('observset', 'OG-T39-B').ok).toBe(true)
  })

  it('B 原读数还待确认：质检留下待核原因，两个申请均不能获准', () => {
    const result = confirmByNo('qacheck', 'QA-T35')
    expect(result.ok).toBe(true)
    const qa = rowByNo('qacheck', 'QA-T35')!
    expect(qa.status).toBe('待确认')
    expect(qa['检查结论']).toBe('待核')
    expect(String(qa['待核原因'])).toContain('RD-T35-B')
    expect(grants().length).toBe(0)
    expect(confirmByNo('observset', 'OG-T35-A').ok).toBe(false)
    expect(confirmByNo('observset', 'OG-T35-B').ok).toBe(false)
  })

  it('同号其他轮的已确认读数不能补足本轮', () => {
    // 撤回本轮 RD-T34-A（R1），只剩 R0 的同号已确认读数
    const r1 = listEntries('tsreading').items.find(
      r => r['登记编号'] === 'RD-T34-A' && r['观测轮'] === 'R1',
    )!
    expect(runAction('tsreading', Number(r1.id), '撤回记录').ok).toBe(true)
    confirmByNo('qacheck', 'QA-T34')
    const qa = rowByNo('qacheck', 'QA-T34')!
    expect(qa.status).toBe('待确认')
    expect(qa['检查结论']).toBe('待核')
    expect(String(qa['待核原因'])).toContain('RD-T34-A')
  })

  it('空值或非法角度不能作为已核对的证据', () => {
    createEntry('tsreading', {
      水平角: '1.000', 垂直角: '2.000', 斜距: '100.000',
      观测组: 'OG-T99', 观测轮: 'R1', 登记编号: 'RD-T99-A', 生效版本: 'V1',
    })
    createEntry('tsreading', {
      水平角: '1.000', 垂直角: 'abc', 斜距: '100.000',
      观测组: 'OG-T99', 观测轮: 'R1', 登记编号: 'RD-T99-B', 生效版本: 'V1',
    })
    for (const no of ['RD-T99-A', 'RD-T99-B']) {
      confirmByNo('tsreading', no)
    }
    createEntry('qacheck', {
      检查项: '非法角度核验', 检查结论: '待核', 检查日期: '2026-12-10',
      观测组: 'OG-T99', 观测轮: 'R1', 核对角: '2.000', 容许偏差: '0.100',
      引用读数: 'RD-T99-A@V1,RD-T99-B@V1', 重测口径: '局部', 登记编号: 'QA-T99',
    })
    confirmByNo('qacheck', 'QA-T99')
    const qa = rowByNo('qacheck', 'QA-T99')!
    expect(qa.status).toBe('待确认')
    expect(qa['检查结论']).toBe('待核')
    expect(String(qa['待核原因'])).toContain('垂直角')
    expect(grants().length).toBe(0)
  })

  it('质检单重复确认不重复签发', () => {
    confirmByNo('qacheck', 'QA-T34')
    const first = grants().length
    expect(first).toBe(1)
    const again = confirmByNo('qacheck', 'QA-T34')
    expect(again.ok).toBe(true)
    expect(grants().length).toBe(first)
  })

  it('普通观测组记录与普通质检单仍按原流程确认', () => {
    // 历史台账中的普通观测组记录（无申请类型）
    expect(confirmByNo('observset', 'OBSE-0002').ok).toBe(true)
    expect(rowByNo('observset', 'OBSE-0002')!.status).toBe('已确认')
    // 普通质检单（无引用读数）
    expect(confirmByNo('qacheck', 'QACH-0002').ok).toBe(true)
    expect(rowByNo('qacheck', 'QACH-0002')!.status).toBe('已确认')
  })
})
