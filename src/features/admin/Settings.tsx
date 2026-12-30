import { useState } from 'react'
import { CreditCard, MapPin, Pencil, Percent, Plus } from 'lucide-react'
import type { Area, Service } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { money } from '../../shared/ui/ui'
import LaunchSimulator from '../finance/LaunchSimulator'
import WeeklySettings from '../finance/WeeklySettings'
import BookingRules from './RulesPanel'
import { BoardPrice } from '../board/Board'
import { CatalogEditor, type Editor } from './CatalogEditor'

export function Settings(props: ScreenProps) {
  const { state, run, busy } = props
  const [editor, setEditor] = useState<Editor | null>(null)
  return (
    <>
      <div className="adm-heading">
        <div><h1>Configuración</h1>
          {state.rules && <p>{state.actorId ? 'Parámetros de prueba compartidos en QA.' : 'Los cambios se guardan en este navegador.'}</p>}
        </div>
        <LaunchSimulator state={state} />
      </div>
      <div className="adm-parameters">
        <BookingRules {...props} />
        <WeeklySettings {...props} />
        <BoardPrice {...props} />
        <section className="panel adm-section adm-fee">
          <Percent size={20} />
          <div className="adm-grow">
            <h2>Comisión de Sengo · {state.fee}%</h2>
            <p>El prestador paga esta comisión por usar Sengo. Se descuenta del valor del servicio al liquidar.</p>
          </div>
          <button className="btn adm-small" onClick={() => setEditor({ kind: 'fee' })}>
            Editar comisión
          </button>
        </section>
      </div>
      <div className="adm-columns adm-catalog">
        {(['service', 'area'] as const).map((kind) => {
          const services = kind === 'service'
          const entries: (Area | Service)[] = services
            ? state.services.filter(service => !service.id.startsWith('mural-'))
            : state.areas
          return (
            <section className="panel adm-section" key={kind}>
              <div className="adm-between">
                <h2>{services ? 'Servicios' : 'Comunas'}</h2>
                <button className="btn adm-small" onClick={() => setEditor({ kind })}>
                  <Plus size={16} />
                  {services ? 'Nuevo servicio' : 'Nueva comuna'}
                </button>
              </div>
              {!entries.length && (
                <p className="adm-empty">
                  {services
                    ? 'Agrega el primer servicio e indica su precio por hora.'
                    : 'Agrega la primera comuna para que se pueda reservar en ella.'}
                </p>
              )}
              {entries.map((entry) => (
                <div key={entry.id} className="adm-item">
                  {services ? <CreditCard size={18} /> : <MapPin size={18} />}
                  <div className="adm-grow">
                    <strong>{entry.name}</strong>
                    {'price' in entry && <small>{money(entry.price)}</small>}
                  </div>
                  <button
                    role="switch"
                    className="adm-switch"
                    aria-label={'Disponibilidad de ' + entry.name}
                    aria-checked={entry.active}
                    disabled={busy}
                    onClick={() =>
                      run(
                        'price' in entry
                          ? { ...entry, type: 'service', active: !entry.active }
                          : { ...entry, type: 'area', active: !entry.active },
                        entry.active ? 'Opción deshabilitada' : 'Opción habilitada',
                      )
                    }
                  />
                  <button
                    className="adm-edit"
                    aria-label={'Editar ' + entry.name}
                    onClick={() => setEditor({ kind, entry })}
                  >
                    <Pencil size={16} />
                  </button>
                </div>
              ))}
            </section>
          )
        })}
      </div>
      {editor && (
        <CatalogEditor
          editor={editor}
          close={() => setEditor(null)}
          state={state}
          run={run}
          busy={busy}
        />
      )}
    </>
  )
}
