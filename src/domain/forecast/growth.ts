export type GrowthInputs = {
  initial: number
  newClients: number
  growthPct: number
  retentionPct: number
  months: number
}

type GrowthMonth = {
  month: number
  active: number
  retained: number
  acquired: number
  lost: number
}

type TargetInputs = Omit<GrowthInputs, 'newClients'>

function valid(inputs: TargetInputs): boolean {
  if (!inputs) return false
  const { initial, growthPct, retentionPct, months } = inputs
  return (
    Number.isInteger(initial) && initial >= 0 && initial <= 10_000 &&
    Number.isFinite(growthPct) && growthPct >= 0 && growthPct <= 20 &&
    Number.isFinite(retentionPct) && retentionPct >= 0 && retentionPct <= 100 &&
    Number.isInteger(months) && months >= 1 && months <= 24
  )
}

export function trajectory(inputs: GrowthInputs): GrowthMonth[] {
  if (!valid(inputs) || !Number.isInteger(inputs.newClients) || inputs.newClients < 0 || inputs.newClients > 10_000) return []
  return project(inputs, inputs.newClients)
}

export function toTarget(inputs: TargetInputs, target: number): GrowthMonth[] {
  if (!valid(inputs) || !Number.isInteger(target) || target < inputs.initial || target > 100_000) return []
  const { initial, growthPct, retentionPct, months } = inputs
  if (months === 1) return target === initial ? project(inputs, 0) : []

  // La base inicial y las altas futuras aportan por separado a la meta.
  // Acumulamos el efecto de captar una persona en el mes 2 y crecer desde ahí.
  let remaining = initial
  let arrivals = 1
  let weight = 0
  for (let month = 2; month <= months; month++) {
    remaining = remaining * retentionPct / 100
    weight = weight * retentionPct / 100 + arrivals
    arrivals = arrivals * (100 + growthPct) / 100
  }
  return project(inputs, (target - remaining) / weight)
}

function project({ initial, growthPct, retentionPct, months }: TargetInputs, newClients: number): GrowthMonth[] {
  const rows: GrowthMonth[] = [
    { month: 1, active: initial, retained: 0, acquired: initial, lost: 0 },
  ]
  let expected = initial
  let arrivals = newClients
  let previous = initial
  for (let month = 2; month <= months; month++) {
    // Se proyectan valores esperados sin arrastrar el redondeo de cada mes.
    const returning = retentionPct === 100 ? expected : expected * retentionPct / 100
    expected = returning + arrivals
    const active = Math.round(expected)
    if (active > 999_999) return []

    // El redondeo se reparte entre los flujos para que los totales cuadren.
    const retained = Math.round(returning)
    rows.push({ month, active, retained, acquired: active - retained, lost: previous - retained })
    previous = active
    arrivals = arrivals * (100 + growthPct) / 100
  }
  return rows
}
