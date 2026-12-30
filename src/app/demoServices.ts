import type { Agenda, Services } from '../application/services'
import { ActionError } from '../application/errors'
import { offlineAction, offlineState } from '../infrastructure/demo/offline'
import { createLocalAgenda } from '../infrastructure/http/agenda'
import { createBrowserServices } from './services'

const portableAgenda: Agenda = {
  load: offlineState,
  async execute(_state, actor, action) {
    try {
      return await offlineAction(actor.id, action)
    } catch (error) {
      throw new ActionError(error instanceof Error ? error.message : 'Revisa los datos.')
    }
  },
}

export function createDemoServices(portable: boolean): Services {
  const browser = createBrowserServices()
  return { ...browser, agenda: portable ? portableAgenda : createLocalAgenda(browser) }
}
