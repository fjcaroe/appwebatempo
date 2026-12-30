import { browserStorage } from '../infrastructure/browser/storage'
import type { Http, Services } from '../application/services'
import { createPilotAgenda } from '../infrastructure/http/agenda'
import { createHttp } from '../infrastructure/http/throttle'
import { interaction } from '../infrastructure/analytics/telemetry'
import { downloadCalendar, downloadNotice, downloadCsv } from '../infrastructure/browser/downloads'

// Cada raíz React tiene su propio límite de reintentos, compartido entre sus pantallas.
export function createBrowserServices(request: Http['pilotFetch'] = (path, init) => fetch(path, init)) {
  return {
    ...createHttp(request),
    checkoutStorage: browserStorage('sessionStorage'),
    launchStorage: browserStorage('localStorage'),
    interaction, downloadCalendar, downloadNotice, downloadCsv,
  }
}

export function createPilotServices(browser = createBrowserServices()): Services {
  return { ...browser, agenda: createPilotAgenda(browser) }
}
