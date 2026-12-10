// 扩展业务场景浏览器验证：待核原因、合格结论、双超限、幂等、历史普通记录兼容。
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROMIUM = process.env.CHROMIUM_PATH || '/usr/bin/chromium'

let failed = false
const pass = (m) => console.log(`PASS: ${m}`)
const fail = (m) => { console.error(`FAIL: ${m}`); failed = true }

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

await page.goto(`${BASE}/qacheck`, { waitUntil: 'load' })
await page.waitForSelector('tr[data-testid^="row-"]')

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
  const id = await page.evaluate((no) => {
    for (const tr of document.querySelectorAll('tr[data-testid^="row-"]')) {
      const cells = [...tr.querySelectorAll('td')]
      if (cells.some((td) => td.textContent.trim() === no)) {
        return tr.getAttribute('data-testid').replace('row-', '')
      }
    }
    return null
  }, regNo)
  if (!id) throw new Error(`找不到记录 ${regNo}`)
  await page.evaluate((rowId) => {
    document.querySelector(`[data-testid="action-${rowId}-确认记录"]`).click()
  }, id)
  await page.waitForTimeout(60)
}

async function countGrants() {
  return page.evaluate(async () => {
    const raw = window.localStorage.getItem('survey-station:entries:observset')
    const rows = raw ? JSON.parse(raw) : []
    return rows.filter((r) => r['申请类型'] === '重测许可').length
  })
}

// 1) B 读数待确认：QA-T35 留下待核原因，不予办结
await clickConfirm('QA-T35')
{
  const status = await statusOf('QA-T35')
  const conclusion = await cellText('QA-T35', '检查结论')
  const reason = await cellText('QA-T35', '待核原因')
  if (status === '待确认' && conclusion === '待核' && reason.includes('RD-T35-B')) {
    pass(`QA-T35 待核原因「${reason}」，状态保持待确认`)
  } else {
    fail(`QA-T35 状态「${status}」结论「${conclusion}」原因「${reason}」`)
  }
}

// 2) 等于上限仍合格：QA-T38 合格结论，不签发资格
await clickConfirm('QA-T38')
{
  const status = await statusOf('QA-T38')
  const conclusion = await cellText('QA-T38', '检查结论')
  const scope = await cellText('QA-T38', '签发范围')
  const grants = await countGrants()
  if (status === '已确认' && conclusion === '合格' && scope === '无需重测' && grants === 0) {
    pass('QA-T38 合格结论，未签发重测资格')
  } else {
    fail(`QA-T38 状态「${status}」结论「${conclusion}」范围「${scope}」许可数 ${grants}`)
  }
}

// 3) 两项都超限：QA-T39 都需重测
await clickConfirm('QA-T39')
{
  const scope = await cellText('QA-T39', '签发范围')
  if (scope.includes('RD-T39-A') && scope.includes('RD-T39-B')) {
    pass(`QA-T39 两项都需重测，签发范围「${scope}」`)
  } else {
    fail(`QA-T39 签发范围「${scope}」`)
  }
}

// 4) 幂等：QA-T34 确认两次只签发一次；OG-T34-B 办理两次只记一次
await clickConfirm('QA-T34')
const grantsAfterFirst = await countGrants()
await clickConfirm('QA-T34')
const grantsAfterSecond = await countGrants()
if (grantsAfterFirst === 3 && grantsAfterSecond === 3) {
  pass('QA-T34 重复确认不重复签发')
} else {
  fail(`签发许可数异常：第一次后 ${grantsAfterFirst}，第二次后 ${grantsAfterSecond}`)
}

await page.goto(`${BASE}/observset`, { waitUntil: 'load' })
await page.waitForSelector('tr[data-testid^="row-"]')
await clickConfirm('OG-T34-B')
await clickConfirm('OG-T34-B')
{
  const status = await statusOf('OG-T34-B')
  const count = await page.evaluate(() => {
    const raw = window.localStorage.getItem('survey-station:entries:observset')
    const rows = raw ? JSON.parse(raw) : []
    return rows.filter((r) => r['登记编号'] === 'OG-T34-B').length
  })
  if (status === '已确认' && count === 1) pass('OG-T34-B 重复办理只记一次')
  else fail(`OG-T34-B 状态「${status}」记录数 ${count}`)
}

// 5) 两个申请均不能据待核组获准
for (const no of ['OG-T35-A', 'OG-T35-B']) {
  await clickConfirm(no)
  const status = await statusOf(no)
  if (status === '待确认') pass(`${no} 未获准，保持待确认`)
  else fail(`${no} 不应办成但状态为「${status}」`)
}

// 6) 历史普通观测组记录兼容：OBSE-0002 直接确认
await clickConfirm('OBSE-0002')
{
  const status = await statusOf('OBSE-0002')
  if (status === '已确认') pass('历史普通观测组记录 OBSE-0002 按原流程确认')
  else fail(`OBSE-0002 状态「${status}」`)
}

// 7) 原观测值不被改动
{
  const angle = await page.evaluate(() => {
    const raw = window.localStorage.getItem('survey-station:entries:tsreading')
    const rows = raw ? JSON.parse(raw) : []
    const hit = rows.find((r) => r['登记编号'] === 'RD-T34-B' && r['观测轮'] === 'R1')
    return hit ? hit['垂直角'] : null
  })
  if (angle === '2.110') pass('原观测值 RD-T34-B 垂直角保持 2.110')
  else fail(`RD-T34-B 垂直角被改动：${angle}`)
}

await browser.close()
console.log(failed ? '=== 验证未通过 ===' : '=== 全部验证通过 ===')
process.exitCode = failed ? 1 : 0
