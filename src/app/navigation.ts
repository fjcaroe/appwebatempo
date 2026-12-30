import type { Role } from '../domain/types'

declare const PILOT: boolean
declare const PORTABLE: boolean

const mural = (typeof PILOT !== 'undefined' && PILOT) || (typeof PORTABLE !== 'undefined' && PORTABLE) ? { mural:'Mural' } : {}
export const menus = {
  client: { reservar: 'Nueva reserva', reservas: 'Mis reservas', ...mural },
  provider: { bandeja: 'Bandeja', ...mural, agenda: 'Mi agenda', ingresos: 'Ingresos', ...(typeof PILOT !== 'undefined' && PILOT ? { perfil: 'Perfil', documentos: 'Documentos' } : {}) },
  admin: { resumen: 'Resumen', ...mural, ...(typeof PILOT !== 'undefined' && PILOT ? { operacion:'Operación', revision:'Revisión', actividad:'Actividad' } : {}), personas: 'Personas', configuracion: 'Configuración' },
}
export const roles = { client: 'Cliente', provider: 'Prestador', admin: 'Administración' }
export const firstPage = (r: Role) => Object.keys(menus[r])[0]
