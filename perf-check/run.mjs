// 性能与业务验证：发布版 Chromium、关闭 HTTP 缓存、1280×800 窗口、6 倍 CPU 降速。
// 浏览器内预置 3600 条水准标石档（每条附注 320 个汉字，旧版整库单键格式）。
// 对三笔「A 合格、B 超限」的待核原单分别第一次点击「确认记录」，
// 计从点击到浏览器运行首个定时任务的耗时，取中位数；随后到观测组核对实际授权范围。
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROMIUM = process.env.CHROMIUM_PATH || '/usr/bin/chromium'

function buildBenchmarkRows() {
  const note = '水准标石'.repeat(80) // 320 个汉字
  const rows = []
  for (let i = 1; i <= 3600; i++) {
    rows.push({
      id: i,
      status: '已确认',
      pending: false,
      abnormal: false,
      标石编号: `BENC-${String(i).padStart(4, '0')}`,
      标石类型: '基岩水准标石',
      埋设日期: '2026-01-01',
      登记编号: `BENC-${String(i).padStart(4, '0')}`,
      负责人: '档案员',
      生效版本: 'V1',
      附注: note,
    })
  }
  return rows
}

const results = []
const fail = (msg) => {
  console.error(`FAIL: ${msg}`)
  process.exitCode = 1
}
const pass = (msg) => console.log(`PASS: ${msg}`)

const browser = await chromium.launch({
  executablePath: CHROMIUM,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
})
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })

// 旧版整库单键格式播种 3600 条水准标石档（仅在尚未迁移过分键数据时播种）
await context.addInitScript((rows) => {
  if (!window.localStorage.getItem('survey-station:entries:benchmark')) {
    window.localStorage.setItem('survey-station:entries', JSON.stringify({ benchmark: rows }))
  }
}, buildBenchmarkRows())

await page.goto(`${BASE}/qacheck`, { waitUntil: 'load' })
await page.waitForSelector('tr[data-testid^="row-"]')

// 确认 3600 条水准标石档已在库（经旧键迁移）
const benchmarkCount = await page.evaluate(() => {
  const raw = window.localStorage.getItem('survey-station:entries:benchmark')
  return raw ? JSON.parse(raw).length : 0
})
if (benchmarkCount === 3600) pass(`水准标石档 3600 条已在库（旧键迁移完成）`)
else fail(`水准标石档数量异常：${benchmarkCount}`)

async function rowIdByRegNo(regNo) {
  return page.evaluate((no) => {
    for (const tr of document.querySelectorAll('tr[data-testid^="row-"]')) {
      const cells = [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())
      if (cells.includes(no)) return tr.getAttribute('data-testid').replace('row-', '')
    }
    return null
  }, regNo)
}

// 从点击到浏览器运行首个定时任务的耗时
async function measureFirstConfirm(regNo) {
  const id = await rowIdByRegNo(regNo)
  if (!id) throw new Error(`找不到质检单 ${regNo}`)
  return page.evaluate((rowId) => new Promise((resolve) => {
    const btn = document.querySelector(`[data-testid="action-${rowId}-确认记录"]`)
    const t0 = performance.now()
    setTimeout(() => resolve(performance.now() - t0), 0)
    btn.click()
  }), id)
}

async function cellText(regNo, field) {
  return page.evaluate(([no, f]) => {
    const heads = [...document.querySelectorAll('th')].map((th) => th.textContent.trim())
    const idx = heads.indexOf(f)
    for (const tr of document.querySelectorAll('tr[data-testid^="row-"]')) {
      const cells = [...tr.querySelectorAll('td')]
      if (cells.some((td) => td.textContent.trim() === no)) {
        return idx >= 0 ? cells[idx].textContent.trim() : null
      }
    }
    return null
  }, [regNo, field])
}

async function statusOf(regNo) {
  return page.evaluate((no) => {
    for (const tr of document.querySelectorAll('tr[data-testid^="row-"]')) {
      const cells = [...tr.querySelectorAll('td')]
      if (cells.some((td) => td.textContent.trim() === no)) {
        return cells[cells.length - 2].textContent.trim()
      }
    }
    return null
  }, regNo)
}

async function clickConfirm(regNo) {
  const id = await rowIdByRegNo(regNo)
  if (!id) throw new Error(`找不到记录 ${regNo}`)
  await page.evaluate((rowId) => {
    document.querySelector(`[data-testid="action-${rowId}-确认记录"]`).click()
  }, id)
  await page.waitForTimeout(60)
}

// 三笔「A 合格、B 超出上限」的待核原单，分别第一次点击「确认记录」
for (const qaNo of ['QA-T34', 'QA-T36', 'QA-T37']) {
  const dt = await measureFirstConfirm(qaNo)
  results.push(dt)
  console.log(`点击 ${qaNo}「确认记录」→ 首个定时任务耗时：${dt.toFixed(2)} ms`)
}
const sorted = [...results].sort((a, b) => a - b)
const median = sorted[Math.floor(sorted.length / 2)]
console.log(`三次中位耗时：${median.toFixed(2)} ms（限值 48 ms）`)
if (median <= 48) pass('中位耗时在 48 ms 以内')
else fail(`中位耗时 ${median.toFixed(2)} ms 超过 48 ms`)

// 核对质检结论与签发范围
const qaChecks = [
  ['QA-T34', '超限需重测', '局部', ['RD-T34-B'], ['RD-T34-A']],
  ['QA-T36', '超限需重测', '整轮', ['RD-T36-A', 'RD-T36-B'], []],
  ['QA-T37', '超限需重测', '局部', ['RD-T37-B'], ['RD-T37-A']],
]
for (const [no, conclusion, scopeWord, mustInclude, mustExclude] of qaChecks) {
  const actual = await cellText(no, '检查结论')
  const scope = await cellText(no, '签发范围')
  const status = await statusOf(no)
  const ok =
    actual === conclusion &&
    status === '已确认' &&
    scope.includes(scopeWord) &&
    mustInclude.every((s) => scope.includes(s)) &&
    mustExclude.every((s) => !scope.includes(s))
  if (ok) pass(`${no} 结论「${actual}」状态「${status}」签发范围「${scope}」`)
  else fail(`${no} 结论「${actual}」状态「${status}」签发范围「${scope}」不符合预期`)
}

// 随后到观测组办理原申请，核对实际授权范围
await page.goto(`${BASE}/observset`, { waitUntil: 'load' })
await page.waitForSelector('tr[data-testid^="row-"]')

const expectations = [
  ['OG-T34-A', false, ''],   // 局部口径只准 B
  ['OG-T34-B', true, '局部'],
  ['OG-T36-A', true, '整轮'], // 整轮口径 A、B 都能办成
  ['OG-T36-B', true, '整轮'],
  ['OG-T37-A', false, ''],
  ['OG-T37-B', true, '局部'],
]
for (const [no, shouldPass, scopeWord] of expectations) {
  await clickConfirm(no)
  const status = await statusOf(no)
  if (shouldPass) {
    const scope = await cellText(no, '许可范围')
    const qaNo = await cellText(no, '质检号')
    const version = await cellText(no, '读数版次')
    const ok = status === '已确认' && scope === scopeWord && qaNo.startsWith('QA-') && version === 'V1'
    if (ok) pass(`${no} 办成：许可范围「${scope}」质检号「${qaNo}」原读数版次「${version}」`)
    else fail(`${no} 应办成但实际：状态「${status}」许可范围「${scope}」质检号「${qaNo}」版次「${version}」`)
  } else {
    if (status === '待确认') pass(`${no} 未获准，保持待确认`)
    else fail(`${no} 不应办成但状态为「${status}」`)
  }
}

await browser.close()
console.log(process.exitCode ? '=== 验证未通过 ===' : '=== 全部验证通过 ===')
