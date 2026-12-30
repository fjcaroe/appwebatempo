import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from '../scripts/coverage-client.mjs'
import { JSDOM } from 'jsdom'

const { outputFiles } = await build({
  stdin: {
    contents: "export { mountForecast } from './src/features/forecast/forecastView'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'node',
  target: 'es2022',
})
const { mountForecast } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'))

test('El simulador recalcula los dos gráficos y la tabla para cada meta, plazo y escenario', () => {
  const dom = new JSDOM('<main></main>')
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  try {
    globalThis.document = dom.window.document
    const root = document.querySelector('main')
    mountForecast(root, {
      customers: 100, fee: 10, target: 150_000, cloud: 40_000, support: 25_000, other: 5_000,
      marketing: 9_000, domain: 12_000, verification: 50, transfer: 100, owner: 100, retain: 0,
      adverse: { freq: 1, price: 10_000, card: 3, bank: 30_000 },
      base: { freq: 1, price: 20_000, card: 2.5, bank: 0 },
      favorable: { freq: 2, price: 25_000, card: 2, bank: 0 },
    })

    const find = selector => {
      const element = root.querySelector(selector)
      assert.ok(element, 'Falta ' + selector)
      return element
    }
    function check(target, months) {
      const section = find('.sg-growth')
      assert.equal(section.dataset.target, String(target))
      assert.equal(section.dataset.months, String(months))
      assert.equal(find('.sg-output').hidden, false)
      const charts = [...section.querySelectorAll('svg[role="img"]')]
      assert.equal(charts.length, 2)
      for (const chart of charts) assert.doesNotMatch(chart.outerHTML, /NaN|Infinity/)
      const rows = [...root.querySelectorAll('.sg-ledger tbody tr')]
      assert.equal(rows.length, months)
      assert.equal(Number(rows.at(-1).dataset.active), target)
      let total = 0
      for (const { dataset } of rows) {
        const active = Number(dataset.active)
        const balance = Number(dataset.balance)
        assert.ok(Number.isInteger(active) && active >= 0)
        assert.ok(Number.isFinite(balance))
        total += balance
        assert.equal(Number(dataset.total), total)
      }
      return { total, graphics: charts.map(chart => chart.outerHTML) }
    }
    const original = check(100, 12)
    let last = original
    for (const target of [200, 300, 500]) {
      find('[aria-label="Calcular para ' + target + ' clientes"]').click()
      const current = check(target, 12)
      assert.notEqual(current.total, last.total)
      assert.notEqual(current.graphics[0], last.graphics[0])
      assert.notEqual(current.graphics[1], last.graphics[1])
      last = current
    }

    const tableButton = [...root.querySelectorAll('.sg-row button')].find(button =>
      /\b200\b/.test(button.textContent + ' ' + (button.getAttribute('aria-label') ?? '')) ||
      button.closest('tr')?.cells[0]?.textContent.trim() === '200')
    assert.ok(tableButton, 'Falta el botón de 200 clientes de la tabla')
    tableButton.click()
    check(200, 12)
    const setRetention = value => {
      const field = find('.sg-growth input[data-key="retentionPct"]')
      field.value = String(value)
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    }
    setRetention(101)
    assert.equal(find('.sg-output').hidden, true)
    setRetention(90)
    check(200, 12)
    find('button[data-months="24"]').click()
    const base = check(200, 24)
    find('button[data-variant="adverse"]').click()
    const adverse = check(200, 24)
    assert.notEqual(adverse.total, base.total)
    find('button[data-variant="base"]').click()
    const micro = [...root.querySelectorAll('.sf-choice button')].find(b => b.textContent === 'Pro · Micro')
    micro.click()
    find('.sg-campaign button').click()
    check(25000, 24)
    const cloud = () => find('.sg-ledger tbody tr:last-child').cells[7].textContent
    assert.equal(cloud(), '$146.180')
    find('[aria-label="Calcular para 100.000 clientes"]').click()
    check(100000, 24)
    assert.equal(cloud(), '$1.301.868')
    const lastBalance = find('.sg-ledger tbody tr:last-child').cells[9].textContent
    assert.equal(find('.sg-metrics strong').textContent, '+' + lastBalance)
    find('.sf-actions button').click()
    assert.equal(check(100, 12).total, original.total)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else delete globalThis.document
    dom.window.close()
  }
})
