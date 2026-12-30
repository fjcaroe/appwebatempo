import { test } from 'node:test'
import assert from 'node:assert/strict'
import { budget } from '../src/domain/forecast/scaleBudget.ts'

const load = {
  views: 20, conversion: 25, cache: 'auto', hit: 80, databaseGB: 0.1, filesGB: 0.5,
  kb: 10, fx: 1000, floor: 1, extras: 10000, manual: null, cpuMs: 100, networkRate: 0.12,
}

test('el presupuesto de otros servicios absorbe el costo de red mientras hay cobertura', () => {
  for (const n of [0, 100, 500]) {
    const row = budget(load, n, n)
    assert.equal(row.tier, 'Micro')
    assert.equal(row.run + row.transfer + row.other, load.extras)
    assert.equal(row.total, 35000)
    assert.equal(row.commands, 0)
  }
})

test('100.000 clientes con conversión del 25 % y lecturas del mural en caché', () => {
  const r = budget(load, 100000, 100000)
  assert.equal(r.users, 400000)
  assert.equal(r.requests, 21500000)
  assert.equal(r.dbRequests, 15100000)
  assert.equal(r.tier, 'XL')
  assert.equal(r.postgres, 225000)
  assert.equal(r.overage, 975000)
  assert.equal(r.commands, 9600000)
  assert.equal(r.redis, 19200)
  assert.equal(r.run, 56868)
  assert.equal(r.transfer, 25800)
  assert.equal(r.other, 0)
  assert.equal(r.total, 1301868)
  assert.equal(r.cloudSql, 408600)
  assert.equal(r.cloudSqlHA, 816712)
  assert.equal(r.firestore, 48000)
})

test('Redis automático depende de las vistas y no de las compras', () => {
  assert.equal(budget(load, 12499, 50000).redisEnabled, false)
  const r = budget(load, 12500, 0)
  assert.equal(r.redisEnabled, true)
  assert.equal(r.views, 1000000)
  const uncached = budget({ ...load, cache: 'off' }, 12500, 0)
  assert.equal(uncached.dbRequests, r.requests)
  assert.equal(uncached.redis, 0)
  assert.equal(uncached.firestore, r.firestore)
  const misses = budget({ ...load, cache: 'on', hit: 0 }, 1, 0)
  assert.equal(misses.commands, misses.views * 2)
  assert.equal(misses.dbRequests, misses.requests)
})

test('la cuota Free y el piso elegido modifican el presupuesto', () => {
  const free = { ...load, floor: 0 }
  assert.equal(budget(free, 100, 100).tier, 'Free')
  assert.equal(budget({ ...free, databaseGB: 0.5 }, 100, 100).tier, 'Micro')
  assert.equal(budget({ ...free, filesGB: 2 }, 100, 100).tier, 'Micro')
  assert.equal(budget({ ...free, kb: 500 }, 100, 100).tier, 'Micro')
  assert.equal(budget({ ...load, floor: 3 }, 100, 100).total, 85000)
  const storage = budget({ ...load, filesGB: 200, databaseGB: 9 }, 0, 0)
  assert.equal(storage.overage, 2255)
})

test('cada tramo de peticiones es inclusivo y no obliga a contratar', () => {
  const input = { ...load, views: 20, conversion: 100, cache: 'off', kb: 1 }
  const limits = [250000, 1000000, 3000000, 10000000, 30000000]
  const costs = [25000, 30000, 75000, 125000, 225000, 425000]
  limits.forEach((limit, i) => {
    assert.equal(budget(input, limit / 50, 0).postgres, costs[i])
    assert.equal(budget(input, limit / 50 + 1, 0).postgres, costs[i + 1])
  })
})

test('el presupuesto manual reemplaza todos los conceptos y conserva comparativas', () => {
  for (const manual of [0, 85000]) {
    const r = budget({ ...load, manual }, 100000, 100000)
    assert.equal(r.tier, 'Manual')
    assert.equal(r.total, manual)
    assert.equal(r.other, manual)
    assert.equal(r.postgres + r.redis + r.overage + r.run + r.transfer, 0)
    assert.equal(r.sqlCpu, 8)
    assert.equal(r.firestore, 48000)
  }
})

test('una conversión decimal mantiene la campaña de cien mil usuarios', () => {
  for (const conversion of [1.1, 16.7, 33.3, 66.6, 100]) {
    const clients = Math.round(conversion * 1000)
    assert.equal(budget({ ...load, conversion }, clients, clients).users, 100_000)
  }
})
