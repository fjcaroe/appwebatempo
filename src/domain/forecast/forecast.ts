export type CaseInputs = { freq:number; price:number; card:number; bank:number }
export type Settings = {
  qaDatabaseMB?:number
  customers:number; cloud:number; support:number; domain:number; marketing:number; other:number
  verification:number; transfer:number; owner:number; retain:number; target:number; fee:number
  adverse:CaseInputs; base:CaseInputs; favorable:CaseInputs
}
export type Variant = 'adverse' | 'base' | 'favorable'

// Estimación mensual en pesos enteros. Redondear por operación y prorratear dominio.
export function forecast(s: Settings, id: Variant, n = s.customers) {
  const c = s[id]
  const orders = Math.floor((n * Math.round(c.freq * 100)) / 100)
  const commission = Math.round(c.price * Math.round(s.fee * 100) / 10000)
  const processing = Math.round(c.price * Math.round(c.card * 100) * 119 / 1000000)
  const unit = commission - processing - s.verification - s.transfer
  const fixed = s.cloud + s.support + Math.round(s.domain / 12) + c.bank + s.marketing + s.other
  const balance = unit * orders - fixed
  const allocation = BigInt(Math.round(s.owner*100)) * BigInt(10000 - Math.round(s.retain*100))
  const ownerCash = Number(BigInt(Math.max(0, balance)) * allocation / 100000000n)
  // Convierte una meta de caja en servicios enteros y luego en clientes enteros.
  function reach(required: number) {
    if (required <= 0) return 0
    if (unit <= 0 || c.freq <= 0) return null
    const people = Math.ceil(Math.ceil(required / unit) * 100 / Math.round(c.freq * 100))
    return Number.isSafeInteger(people) ? people : null
  }
  const needed = allocation > 0n ? Number((BigInt(s.target)*100000000n + allocation - 1n)/allocation) : Infinity
  const goal = Number.isSafeInteger(needed + fixed) ? reach(fixed + needed) : null
  return {
    orders, gross: orders * c.price, provider: orders * (c.price - commission),
    fees: orders * commission, card: orders * processing, variable: orders * (s.verification + s.transfer),
    unit, fixed, balance, ownerCash, breakEven: reach(fixed), goal
  }
}
