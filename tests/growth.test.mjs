import assert from 'node:assert/strict'
import test from 'node:test'
import { trajectory, toTarget } from '../src/domain/forecast/growth.ts'

const example = Object.freeze({
  initial: 10, newClients: 10, growthPct: 5, retentionPct: 90, months: 12,
})

test('La proyección parte con la base inicial y crece la captación desde el mes 3', () => {
  const rows = trajectory(example)
  assert.deepEqual(rows[0], { month: 1, active: 10, retained: 0, acquired: 10, lost: 0 })
  assert.deepEqual(rows[1], { month: 2, active: 19, retained: 9, acquired: 10, lost: 1 })
  assert.deepEqual(rows.map(row => row.active), [10, 19, 28, 36, 44, 52, 59, 67, 74, 81, 89, 96])
  assert.deepEqual(rows[11], { month: 12, active: 96, retained: 80, acquired: 16, lost: 9 })
  assert.deepEqual(trajectory({ ...example, months: 1 }), [rows[0]])
})

test('Los cambios pequeños de captación y retención se acumulan sin redondeos intermedios', () => {
  const returning = trajectory({ ...example, initial: 1, newClients: 0 })
  assert.equal(returning[6].active, 1)
  assert.equal(returning[7].active, 0)
  const newOnly = trajectory({ ...example, initial: 0, newClients: 1, growthPct: 10, retentionPct: 0 })
  assert.equal(newOnly[5].active, 1)
  assert.equal(newOnly[6].active, 2)
})

test('Cada mes concilia activos, altas, recurrentes y bajas, incluso con tasas fraccionarias', () => {
  for (const retentionPct of [0, 73.5, 100]) {
    for (const growthPct of [0, 8.5, 20]) {
      const rows = trajectory({ ...example, months: 24, retentionPct, growthPct })
      assert.equal(rows.length, 24)
      let previous = 0
      rows.forEach(({ month, active, retained, acquired, lost }, index) => {
        assert.equal(month, index + 1)
        assert.equal(retained + acquired, active)
        assert.equal(retained + lost, previous)
        assert.ok([active, retained, acquired, lost].every(n => Number.isInteger(n) && n >= 0))
        if (retentionPct === 100) assert.equal(lost, 0)
        if (retentionPct === 0) assert.equal(retained, 0)
        if (growthPct === 0) assert.equal(acquired, 10)
        previous = active
      })
    }
  }
})

test('Se permiten una base vacía y los extremos enteros de captación y plazo', () => {
  const empty = trajectory({ ...example, initial: 0, newClients: 0 })
  assert.equal(empty.length, 12)
  assert.ok(empty.every(row => row.active === 0))
  const max = trajectory({ ...example, initial: 10_000, newClients: 10_000, months: 24, retentionPct: 100, growthPct: 0 })
  assert.equal(max[23].active, 240_000)
})

test('Se rechazan entradas inválidas y proyecciones mayores a 999.999 activos sin truncarlas', () => {
  for (const patch of [
    { initial: -1 }, { initial: 0.5 }, { initial: 10_001 },
    { newClients: -1 }, { newClients: 1.5 }, { newClients: 10_001 },
    { growthPct: -1 }, { growthPct: 21 }, { growthPct: '5' },
    { retentionPct: 101 }, { retentionPct: -1 }, { retentionPct: NaN },
    { months: 0 }, { months: 25 }, { months: 1.2 }, { months: Infinity },
    { months: 24, newClients: 10_000, retentionPct: 100, growthPct: 20 },
  ]) assert.deepEqual(trajectory({ ...example, ...patch }), [])
  assert.deepEqual(trajectory(null), [])
  assert.deepEqual(trajectory({}), [])
})

const plan = { initial: 10, growthPct: 5, retentionPct: 90, months: 12 }

test('Una meta define la captación necesaria en todo el período sin saltos en el último mes', () => {
  const hundred = toTarget(plan, 100)
  const fiveHundred = toTarget(plan, 500)
  assert.deepEqual(hundred.map(row => row.active), [10, 19, 28, 37, 45, 53, 61, 69, 77, 85, 92, 100])
  assert.deepEqual(fiveHundred.map(row => row.active), [10, 62, 112, 160, 206, 250, 293, 335, 377, 418, 459, 500])
  assert.deepEqual(hundred[11], { month: 12, active: 100, retained: 83, acquired: 17, lost: 9 })
  assert.deepEqual(fiveHundred[11], { month: 12, active: 500, retained: 413, acquired: 87, lost: 46 })
})

test('Metas grandes, fraccionamiento de altas y retención extrema conservan todos los flujos', () => {
  for (const months of [2, 6, 12, 24]) {
    for (const retentionPct of [0, 89.5, 100]) {
      for (const growthPct of [0, 5.5, 20]) {
        for (const target of [0, 1, 50, 100, 200, 300, 500, 1_000, 100_000]) {
          const initial = Math.min(target, 10)
          const rows = toTarget({ initial, months, retentionPct, growthPct }, target)
          assert.equal(rows.length, months)
          assert.equal(rows[0].active, initial)
          assert.equal(rows.at(-1).active, target)
          let previous = 0
          for (const { active, retained, acquired, lost } of rows) {
            assert.ok([active, retained, acquired, lost].every(n => Number.isInteger(n) && n >= 0))
            assert.equal(active, retained + acquired)
            assert.equal(previous, retained + lost)
            if (target === 0) assert.equal(active, 0)
            previous = active
          }
        }
      }
    }
  }
})

test('Una meta incompatible con la base inicial o el plazo no genera una curva ficticia', () => {
  for (const target of [-1, 9, 100.5, 100_001, NaN, Infinity, '100', null]) {
    assert.deepEqual(toTarget(plan, target), [])
  }
  assert.deepEqual(toTarget({ ...plan, months: 1 }, 100), [])
  assert.equal(toTarget({ ...plan, months: 1 }, 10)[0].active, 10)
  assert.deepEqual(toTarget({ ...plan, retentionPct: NaN }, 100), [])
  assert.deepEqual(toTarget({ ...plan, growthPct: 21 }, 100), [])
  assert.deepEqual(toTarget({ ...plan, months: 25 }, 100), [])
  assert.deepEqual(toTarget(null, 100), [])
})
