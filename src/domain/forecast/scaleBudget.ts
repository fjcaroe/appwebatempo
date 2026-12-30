export type Load = {
  views: number
  conversion: number
  cache: 'auto' | 'off' | 'on'
  hit: number
  databaseGB: number
  filesGB: number
  kb: number
  fx: number
  floor: number
  extras: number
  manual: number | null
  cpuMs: number
  networkRate: number
}

// Un proyecto Pro, después del crédito de cómputo. Los tramos de solicitudes son
// supuestos de planificación para comparar costos, no límites de Supabase.
const tiers = ['Free', 'Micro', 'Small', 'Medium', 'Large', 'XL', '2XL']
const usdByTier = [0, 25, 30, 75, 125, 225, 425]
const thresholds = [250_000, 1_000_000, 3_000_000, 10_000_000, 30_000_000]

export function budget(load: Load, clients: number, orders: number) {
  const clp = (usd: number) => Math.round(usd * load.fx)
  // La conversión se ingresa en décimas de punto. Evita contar un usuario
  // adicional por la representación binaria de porcentajes como 16,7 %.
  const users = Math.ceil(clients * 1000 / Math.round(load.conversion * 10))
  const views = users * load.views
  const requests = users * 30 + orders * 15 + views
  const peak = requests / 2_592_000 * 30
  const redisEnabled = load.cache === 'on' || (load.cache === 'auto' && views >= 1_000_000)
  const hits = redisEnabled ? Math.floor(views * (load.hit / 100)) : 0
  const commands = redisEnabled ? views + (views - hits) : 0
  const dbRequests = requests - hits
  const gb = load.databaseGB + orders * 0.00002 + users * 0.00001
  const egress = dbRequests * load.kb / 1_000_000

  const free = dbRequests <= 250_000 && users <= 50_000 && gb <= 0.5 && load.filesGB <= 1 && egress <= 5
  const suggested = free ? 0 : 1 + thresholds.filter(limit => dbRequests > limit).length
  const level = Math.max(load.floor, suggested)
  const usage = Math.max(0, users - 100_000) * 0.00325
    + Math.max(0, gb - 8) * 0.125
    + Math.max(0, load.filesGB - 100) * 0.0213
    + Math.max(0, egress - 250) * 0.09

  // Cloud Run por solicitud en us-central1 con 1 vCPU y 0,5 GiB.
  const seconds = requests * load.cpuMs / 1000
  const compute = Math.max(0, seconds - 180_000) * 0.000024
    + Math.max(0, seconds * 0.5 - 360_000) * 0.0000025
    + Math.max(0, requests - 2_000_000) * 0.40 / 1_000_000

  const manual = load.manual !== null
  const tier = manual ? 'Manual' : tiers[level]
  const postgres = manual ? 0 : clp(usdByTier[level])
  const overage = manual ? 0 : clp(usage)
  const redis = manual ? 0 : clp(commands * 0.20 / 100_000)
  const run = manual ? 0 : clp(compute)
  const transfer = manual ? 0 : clp(requests * load.kb / 1_000_000 * load.networkRate)
  // La reserva para servicios ya incluye el servidor y su salida a internet.
  const other = load.manual ?? Math.max(0, load.extras - run - transfer)
  const total = postgres + overage + redis + transfer + other + run

  // Alternativas de referencia. No se suman al presupuesto elegido.
  const sqlCpu = dbRequests <= 3_000_000 ? 2 : dbRequests <= 10_000_000 ? 4 : 8
  const sqlInstance = sqlCpu * 730 * (0.0413 + 4 * 0.007) + Math.max(20, Math.ceil(gb * 1.3)) * 0.17
  const cloudSql = clp(sqlInstance + gb * 0.08)
  const cloudSqlHA = clp(sqlInstance * 2 + gb * 0.08)
  const reads = views * 20
  const firestore = clp(reads * 0.03 / 100_000)
  return {
    users, views, requests, peak, dbRequests, tier, postgres, run, redis, overage,
    transfer, other, total, cloudSql, cloudSqlHA, firestore, commands, gb, egress,
    sqlCpu, reads, redisEnabled,
  }
}
