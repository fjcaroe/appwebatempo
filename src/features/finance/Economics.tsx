import { useId, useState } from 'react'
import { Calculator, RotateCcw, Target } from 'lucide-react'
import { limits, parseAmount as parse, project, splitIncome, validAmount } from '../../domain/finance/projection'
import type { State } from '../../domain/types'
import { Modal, money } from '../../shared/ui/ui'
import './economics.css'

type Catalog = Pick<State, 'services' | 'fee'>
type Field = keyof typeof limits
const fields: Record<Field, string> = {
  price: 'Precio por servicio',
  fee: 'Comisión de Sengo',
  volume: 'Servicios al mes',
  variable: 'Costo por servicio',
  fixed: 'Costos fijos al mes',
}
const quantity = (n: number) => n.toLocaleString('es-CL')
const count = (n: number) => quantity(n) + (n === 1 ? ' servicio' : ' servicios')

function BreakEven({ minimum, contribution, volume, fixed }: {
  minimum: number | null; contribution: number; volume: number; fixed: number
}) {
  return (
    <section className="econ-target">
      <h3><Target size={17} aria-hidden="true" />Punto de equilibrio</h3>
      {minimum === null ? (
        <p>{contribution < 0
          ? 'Cada servicio genera una pérdida de ' + money(-contribution) + ' antes de los costos fijos.'
          : fixed > 0 ? 'La comisión cubre solo el costo por servicio. Ningún volumen cubrirá los costos fijos.'
            : 'Los ingresos igualan los costos con cualquier volumen.'}</p>
      ) : minimum === 0 ? (
        <p>Sin costos fijos, el primer servicio ya aporta {money(contribution)} al resultado.</p>
      ) : <>
        <strong>{count(minimum)} al mes</strong>
        <progress aria-label="Avance al punto de equilibrio" value={Math.min(minimum, volume)} max={minimum} />
        <p>{volume < minimum
          ? (minimum - volume === 1 ? 'Falta ' : 'Faltan ') + count(minimum - volume) + ' para cubrir los costos.'
          : 'Con este volumen cubres los costos del mes.'}</p>
      </>}
    </section>
  )
}

function Scenario({ services, fee }: Catalog) {
  const id = useId()
  const first = services[0]
  const defaults = () => ({
    serviceId: first?.id ?? '', price: first ? String(first.price) : '', fee: String(fee),
    volume: '1', variable: '', fixed: '',
  })
  const [draft, setDraft] = useState(defaults)
  const selected = services.find(s => s.id === draft.serviceId)
  const values = {
    price: parse(draft.price), fee: parse(draft.fee), volume: parse(draft.volume),
    variable: parse(draft.variable), fixed: parse(draft.fixed),
  }
  const income = splitIncome(values)
  const report = project(values)
  const baseline = selected && project({ ...values, price: selected.price, fee })
  const delta = report && baseline ? report.result - baseline.result : 0

  return (
    <div className="econ">
      <p>Proyección mensual en pesos chilenos. Los cambios se descartan al cerrar y no afectan las reservas ni las tarifas.</p>
      <div className="econ-grid">
        <div>
          <div className="econ-fields">
            <label className="field econ-wide">
              Servicio de referencia
              <select className="input" value={selected?.id ?? ''} disabled={!services.length}
                onChange={e => {
                  const next = services.find(s => s.id === e.target.value)
                  if (next) setDraft({ ...draft, serviceId: next.id, price: String(next.price) })
                }}>
                {!selected && <option value="">Precio manual</option>}
                {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            {(Object.keys(fields) as Field[]).map(key => {
              const cost = key === 'variable' || key === 'fixed'
              const error = (!cost || !!draft[key]) && !validAmount(key, values[key])
              const [min, max] = limits[key]
              return (
                <div className={'field' + (key === 'fixed' ? ' econ-wide' : '')} key={key}>
                  <label htmlFor={id + key}>{fields[key]}</label>
                  <div className="econ-input">
                    {key !== 'volume' && <span aria-hidden="true">{key === 'fee' ? '%' : '$'}</span>}
                    <input className="input" id={id + key} inputMode="numeric" autoComplete="off"
                      placeholder={cost ? 'Sin definir' : undefined}
                      aria-invalid={error} aria-describedby={error ? id + key + '-error' : undefined}
                      value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
                  </div>
                  {error && <small className="adm-error" id={id + key + '-error'}>
                    Ingresa un entero entre {quantity(min)} y {quantity(max)}.
                  </small>}
                </div>
              )
            })}
          </div>
          <p className="econ-hint">Cuenta solo servicios completados. El prestador paga a Sengo una comisión por usar la plataforma. El costo por servicio es un gasto adicional de Sengo, como el procesamiento del pago.</p>
          <button type="button" className="adm-link" onClick={() => setDraft(defaults())}>
            <RotateCcw size={15} aria-hidden="true" />Restablecer valores
          </button>
        </div>
        <div className="econ-report">
          <section className="econ-balance">
            <h3>{report ? 'Resultado mensual de Sengo' : 'Comisión mensual antes de costos'}</h3>
            <output aria-live="polite" aria-label={report ? 'Resultado mensual de Sengo' : 'Comisión mensual antes de costos'}>
              {report ? money(report.result) : income ? money(income.commissionTotal) : '—'}
            </output>
            {report ? <dl>
              <dt>Comisiones</dt><dd>{money(report.commissionTotal)}</dd>
              <dt>Costos variables</dt><dd>{money(-report.variableTotal || 0)}</dd>
              <dt>Costos fijos</dt><dd>{money(-values.fixed || 0)}</dd>
            </dl> : <p>{income ? 'Para estimar el resultado y el punto de equilibrio, indica ambos costos. Escribe 0 si no corresponden.' : 'Revisa los campos marcados para calcular la comisión.'}</p>}
            {!!delta && selected && <p>
              {money(Math.abs(delta))} {delta > 0 ? 'más' : 'menos'} que con el precio de catálogo
              {' '}({money(selected.price)}) y la comisión actual ({fee} %) a igual volumen y costos.
            </p>}
          </section>
          {income && (
            <dl className="econ-split">
              <dt>Bruto mensual de los servicios</dt><dd>{money(income.commissionTotal + income.providerTotal)}</dd>
              <dt>Ingreso mensual de Sengo por comisión</dt><dd>{money(income.commissionTotal)}</dd>
              <dt>Líquido mensual de los prestadores</dt><dd>{money(income.providerTotal)}</dd>
              <dt>Comisión por servicio</dt><dd>{money(income.commission)}</dd>
              <dt>Líquido por servicio al prestador</dt><dd>{money(income.provider)}</dd>
            </dl>
          )}
          {report && <BreakEven minimum={report.breakEven} contribution={report.contribution} volume={values.volume} fixed={values.fixed} />}
        </div>
      </div>
    </div>
  )
}

export default function Economics({ services, fee }: Catalog) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="btn adm-small" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Calculator size={16} aria-hidden="true" />Simular comisión
    </button>
    {open && <Modal title="Simulador de comisión" onClose={() => setOpen(false)}>
      <Scenario services={services.filter(service => service.active && !service.id.startsWith('mural-'))} fee={fee} />
    </Modal>}
  </>
}
