import { createContext, useContext } from 'react'
import type { Services } from '../application/services'

const ServicesContext = createContext<Services | null>(null)
export const ServicesProvider = ServicesContext.Provider

export function useServices(): Services {
  const services = useContext(ServicesContext)
  if (!services) throw new Error('Falta el proveedor de servicios de Sengo')
  return services
}
