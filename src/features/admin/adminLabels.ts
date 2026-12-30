import { dateFromKey } from '../../shared/ui/ui'

export const shortDate = (date: string) =>
  dateFromKey(date)
    .toLocaleDateString('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .replace('.', '')
export const countLabel = (n: number, singular: string) => n + ' ' + singular + (n === 1 ? '' : 's')
