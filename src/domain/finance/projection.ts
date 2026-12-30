export const limits = {
  price: [1, 9_999_999],
  fee: [0, 100],
  volume: [0, 999_999],
  variable: [0, 9_999_999],
  fixed: [0, 999_999_999],
} as const

type Field = keyof typeof limits
type Scenario = Record<Field, number>

export const parseAmount = (raw: string) => /^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)$/.test(raw.trim())
  ? Number(raw.trim().replaceAll('.', '')) : Number.NaN

export function validAmount(field: Field, value: number) {
  const [min, max] = limits[field]
  return Number.isSafeInteger(value) && value >= min && value <= max
}

export function splitIncome({ price, fee, volume }: Pick<Scenario, 'price' | 'fee' | 'volume'>) {
  if (!validAmount('price', price) || !validAmount('fee', fee) || !validAmount('volume', volume)) return null
  // Como en las reservas, la comisión se redondea por servicio antes de sumar.
  const commission = Math.round(price * fee / 100)
  const provider = price - commission
  return { commission, provider, commissionTotal: commission * volume, providerTotal: provider * volume }
}

export function project(scenario: Scenario) {
  const split = splitIncome(scenario)
  const { variable, fixed, volume } = scenario
  if (!split || !validAmount('variable', variable) || !validAmount('fixed', fixed)) return null
  const contribution = split.commission - variable
  const variableTotal = variable * volume
  return {
    ...split, contribution, variableTotal,
    result: split.commissionTotal - variableTotal - fixed,
    breakEven: contribution > 0 ? Math.ceil(fixed / contribution) : null,
  }
}

// Un plan corresponde a un mes de lanzamiento entre julio de 2027 y junio de 2028.
export const launchMonths = Array.from({ length:12 }, (_, i) =>
  new Date(Date.UTC(2027, 6 + i, 1)).toISOString().slice(0, 7))
export const launchLimits = {
  hours:[0, 99_999], hourlyRate:[0, 9_999_999], setup:[0, 999_999_999],
  preparation:[0, 999_999_999], ...limits,
} as const
export type LaunchField = keyof typeof launchLimits
export type LaunchPlan = Record<LaunchField, number> & { month:string }

export function projectLaunch(plan: LaunchPlan, today: string) {
  if (!launchMonths.includes(plan.month) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null
  const [year,month] = today.split('-').map(Number)
  if (month < 1 || month > 12) return null
  for (const key of Object.keys(launchLimits) as LaunchField[]) {
    const [min,max] = launchLimits[key]
    if (!Number.isSafeInteger(plan[key]) || plan[key] < min || plan[key] > max) return null
  }
  const operating = project(plan)
  if (!operating) return null
  const [targetYear,targetMonth] = plan.month.split('-').map(Number)
  // Solo meses completos desde el mes siguiente hasta antes del lanzamiento.
  const months = Math.max(0, (targetYear - year) * 12 + targetMonth - month - 1)
  const development = plan.hours * plan.hourlyRate
  const investment = development + plan.setup
  const prelaunch = months * plan.preparation
  const budget = investment + prelaunch
  const recovery = budget === 0 ? 0 : operating.result > 0 ? Math.ceil(budget / operating.result) : null
  return { ...operating, months, development, investment, prelaunch, budget, recovery }
}
