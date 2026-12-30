import { useServices } from '../../shared/services'
import type { KeyValueStore } from '../../application/services'
import { useId, useState } from 'react'
import { CalendarRange, RotateCcw } from 'lucide-react'
import { launchLimits, launchMonths, parseAmount, projectLaunch, type LaunchField, type LaunchPlan } from '../../domain/finance/projection'
import type { State } from '../../domain/types'
import { capitalize, Modal, money } from '../../shared/ui/ui'
import './economics.css'

const example: LaunchPlan = {
  month:'2027-10', hours:180, hourlyRate:20000, setup:400000, preparation:50000,
  fixed:350000, variable:500, volume:400, price:25000, fee:12,
}
const fields: Record<LaunchField,string> = {
  hours:'Horas de desarrollo', hourlyRate:'Tarifa por hora', setup:'Otros gastos iniciales',
  preparation:'Preparación al mes', fixed:'Costos fijos al mes', variable:'Costo por servicio',
  volume:'Servicios al mes', price:'Precio por servicio', fee:'Comisión de Sengo',
}
const keys = Object.keys(fields) as LaunchField[]
const monthName = (month:string) => capitalize(new Date(month + '-01T12:00:00Z')
  .toLocaleDateString('es-CL', {month:'long', year:'numeric', timeZone:'UTC'}))
const monthsLabel = (n:number) => n.toLocaleString('es-CL') + (n === 1 ? ' mes' : ' meses')

function edit(plan:LaunchPlan) {
  return Object.fromEntries(keys.map(key => [key, plan[key].toLocaleString('es-CL')]).concat([['month',plan.month]]))
}

function load(storage: KeyValueStore, key:string | null, today:string) {
  if (key) {
    try {
      const saved = JSON.parse(storage.getItem(key) || 'null')
      if (saved && projectLaunch(saved,today)) return edit(saved)
    } catch { /* La simulación sigue disponible aunque se bloquee el almacenamiento. */ }
  }
  return edit(example)
}

function Plan({ storageKey, today }: { storageKey:string | null; today:string }) {
  const { launchStorage: storage } = useServices()
  const id = useId()
  const [draft,setDraft] = useState(() => load(storage,storageKey,today))
  const [message,setMessage] = useState('')
  const plan = { month:draft.month } as LaunchPlan
  for (const field of keys) plan[field] = parseAmount(draft[field])
  const report = projectLaunch(plan,today)
  function update(field:string, raw:string) {
    setMessage('')
    setDraft({...draft,[field]:raw})
  }
  function save() {
    if (!report || !storageKey) return
    try {
      storage.setItem(storageKey, JSON.stringify(plan))
      setMessage('Escenario guardado en este navegador para tu cuenta.')
    } catch {
      setMessage('El navegador bloqueó el guardado. Puedes seguir simulando.')
    }
  }
  function field(key:LaunchField) {
    const [min,max] = launchLimits[key]
    const invalid = !Number.isSafeInteger(plan[key]) || plan[key] < min || plan[key] > max
    return <div className="field" key={key}>
      <label htmlFor={id+key}>{fields[key]}</label>
      <div className="econ-input">
        {key !== 'volume' && key !== 'hours' && <span aria-hidden="true">{key === 'fee' ? '%' : '$'}</span>}
        <input className="input" id={id+key} value={draft[key]} autoComplete="off" inputMode="numeric"
          aria-invalid={invalid} aria-describedby={invalid ? id+key+'-error' : undefined}
          onChange={e => update(key,e.target.value)} />
      </div>
      {invalid && <small className="adm-error" id={id+key+'-error'}>
        Ingresa un entero entre {min} y {max.toLocaleString('es-CL')}.
      </small>}
    </div>
  }
  return <div className="econ launch">
    <p>Ejemplo ficticio en pesos chilenos. No es una cotización de Steps ni asesoría financiera.
      Cambiar estos valores solo afecta esta simulación.</p>
    <div className="econ-grid">
      <div className="econ-fields">
        <label className="field econ-wide">
          Mes de lanzamiento
          <select className="input" value={draft.month} onChange={e => update('month',e.target.value)}>
            {['2.º semestre de 2027','1.er semestre de 2028'].map((label,i) => <optgroup key={label} label={label}>
              {launchMonths.slice(i*6,i*6+6).map(month => <option value={month} key={month}>{monthName(month)}</option>)}
            </optgroup>)}
          </select>
        </label>
        <h3 className="econ-wide">Antes del lanzamiento</h3>
        {field('hours')}{field('hourlyRate')}{field('setup')}{field('preparation')}
        <h3 className="econ-wide">Operación mensual</h3>
        {field('fixed')}{field('variable')}{field('price')}{field('volume')}{field('fee')}
        <button className="adm-link" type="button" onClick={() => {
          setDraft(edit(example))
          setMessage('Ejemplo restaurado. El escenario guardado se conserva hasta guardar de nuevo.')
        }}><RotateCcw size={15} aria-hidden="true" />Usar ejemplo</button>
      </div>
      <div className="econ-report" aria-live="polite">
        {report ? <>
          <section className="econ-balance">
            <h3>Presupuesto hasta el lanzamiento</h3>
            <output aria-label="Presupuesto hasta el lanzamiento">{money(report.budget)}</output>
            <dl>
              <dt>Desarrollo</dt><dd>{money(report.development)}</dd>
              <dt>Otros gastos iniciales</dt><dd>{money(plan.setup)}</dd>
              <dt>Inversión inicial</dt><dd>{money(report.investment)}</dd>
              <dt>Preparación · {monthsLabel(report.months)}</dt><dd>{money(report.prelaunch)}</dd>
            </dl>
            <p>Se suma la preparación desde el mes siguiente al actual hasta el mes anterior al lanzamiento.</p>
          </section>
          <dl className="econ-split">
            <dt>Bruto mensual de los servicios</dt><dd>{money(plan.price*plan.volume)}</dd>
            <dt>Líquido de los prestadores</dt><dd>{money(report.providerTotal)}</dd>
            <dt>Ingreso de Sengo por comisión</dt><dd>{money(report.commissionTotal)}</dd>
            <dt>Costos variables</dt><dd>{money(-report.variableTotal || 0)}</dd>
            <dt>Costos fijos</dt><dd>{money(-plan.fixed || 0)}</dd>
            <dt>Resultado mensual de Sengo</dt><dd>{money(report.result)}</dd>
          </dl>
          <section className="econ-target">
            <h3>Recuperación desde el lanzamiento</h3>
            <strong>{report.recovery === null ? 'Sin recuperación con este resultado'
              : report.recovery === 0 ? 'Sin inversión por recuperar' : monthsLabel(report.recovery)}</strong>
            <p>Se divide el presupuesto por el resultado mensual positivo y se redondea al mes completo.
              Se supone que los costos y el volumen se mantienen.</p>
          </section>
        </> : <p>Revisa los valores marcados para calcular el presupuesto y el resultado.</p>}
        {storageKey
          ? <><button className="btn primary" type="button" disabled={!report} onClick={save}>Guardar escenario</button>
              <p>Solo en este navegador para tu cuenta. Usa valores ficticios.</p></>
          : <p>En la demo los cambios se descartan al cerrar.</p>}
        {message && <p role="status">{message}</p>}
      </div>
    </div>
  </div>
}

export default function LaunchSimulator({ state }: { state:State }) {
  const [open,setOpen] = useState(false)
  const owner = state.actorId && state.users.some(user => user.id === state.actorId && user.role === 'admin')
    ? state.accountId || state.actorId : null
  const storageKey = owner ? 'sengo.launch.v1.' + owner : null
  return <>
    <button type="button" className="btn adm-small" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <CalendarRange size={16} aria-hidden="true" />Simular lanzamiento
    </button>
    {open && <Modal title="Simular lanzamiento" onClose={() => setOpen(false)}>
      <Plan key={storageKey} storageKey={storageKey} today={state.today} />
    </Modal>}
  </>
}
