import { useRef, useState, type FormEvent } from 'react'
import { ArrowRightLeft, BadgeCheck, Camera, Check, Clock3, FilePenLine, MapPin, Trash2 } from 'lucide-react'
import type { ProfessionalProfile, State } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { Avatar } from '../../shared/ui/ui'
import { hasCoverage } from '../../domain/bookings/practice'
import { useServices } from '../../shared/services'
import './professional.css'

const dayNames = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const hours = Array.from({ length: 13 }, (_, i) => String(i + 8).padStart(2, '0') + ':00')
const empty: ProfessionalProfile = {
  title: '', bio: '', years: 0, photo: '', serviceIds: [], areaIds: [],
  days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00',
}

function exampleProfile(state: State): ProfessionalProfile | null {
  const serviceIds = state.services.filter(s => s.active).slice(0, 150).map(s => s.id)
  const areas = state.areas.filter(a => a.active)
  if (!serviceIds.length || !areas.length) return null
  const preferred = areas.filter(a => /^(providencia|vitacura)$/i.test(a.name.trim()))
  return {
    title: 'Asistencia personal · Perfil de prueba',
    bio: 'Esta ficha ficticia permite probar la coordinación de servicios y la recepción de solicitudes en Sengo QA.',
    years: 0, photo: '', serviceIds,
    areaIds: preferred.length ? preferred.map(a => a.id) : [areas[0].id],
    days: [1, 2, 3, 4, 5, 6, 7], start: '08:00', end: '20:00',
  }
}

function toggle<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter(value => value !== item) : [...items, item]
}

function dayLabel(days: number[]) {
  const selected = dayNames.filter((_, i) => days.includes(i + 1))
  if (!selected.length) return 'Elige tus días'
  if (selected.length === 7) return 'Todos los días'
  if (selected.length > 1 && dayNames.indexOf(selected.at(-1)!) - dayNames.indexOf(selected[0]) === selected.length - 1) {
    return selected[0] + ' a ' + selected.at(-1)!.toLowerCase()
  }
  return selected.map(day => day.slice(0, 3)).join(', ')
}

const maxPhoto = 80000
const jpeg = (src: string) => src.length <= maxPhoto && /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(src)

// Volvemos a codificar solo los píxeles del recorte. El original y sus metadatos quedan fuera de la solicitud.
async function makePhoto(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 5 * 1024 * 1024) {
    throw Error('Elige una foto JPG, PNG o WebP de hasta 5 MB.')
  }
  const picture = await createImageBitmap(file)
  try {
    const side = Math.min(picture.width, picture.height)
    const canvas = document.createElement('canvas')
    for (const size of [320, 224, 160]) {
      canvas.width = canvas.height = Math.min(side, size)
      const ctx = canvas.getContext('2d')
      if (!ctx) break
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2,
        side, side, 0, 0, canvas.width, canvas.height)
      const src = canvas.toDataURL('image/jpeg', .84)
      if (jpeg(src)) return src
    }
    throw Error('Elige otra foto con una resolución menor.')
  } finally {
    picture.close()
  }
}

export function Portrait({ name, photo, size }: { name: string; photo?: string; size: 40 | 58 }) {
  const [failed, setFailed] = useState('')
  return photo && failed !== photo && jpeg(photo)
    ? <img alt="" src={photo} width={size} height={size} className="pro-portrait" onError={() => setFailed(photo)} />
    : <Avatar size={size} name={name} />
}

export function ProfessionalSummary({ profile, state }: { profile: ProfessionalProfile; state: State }) {
  const services = state.services.filter(item => item.active && profile.serviceIds.includes(item.id))
  const areas = state.areas.filter(item => item.active && profile.areaIds.includes(item.id))
  return (
    <div className="pro-summary">
      <div>
        <strong>{profile.title.trim() || 'Tu especialidad'}</strong>
        {profile.years > 0 && <small>{profile.years === 1 ? '1 año' : profile.years + ' años'} de experiencia</small>}
      </div>
      <p>{profile.bio.trim() || 'Aquí aparecerá tu presentación.'}</p>
      {!!services.length && (
        <ul>{services.map(s => <li key={s.id}>{s.name}</li>)}</ul>
      )}
      <div className="pro-info">
        <span><MapPin size={17} />{areas.map(a => a.name).join(', ') || 'Comunas por definir'}</span>
        <span>
          <Clock3 size={17} />
          <span>{dayLabel(profile.days)}<br />{profile.start} a {profile.end} h · Santiago</span>
        </span>
      </div>
    </div>
  )
}

function Choices({ label, items, selected, update }: {
  label: string
  items: { id: string; active: boolean; name: string }[]
  selected: string[]
  update: (ids: string[]) => void
}) {
  const available = items.filter(item => item.active)
  return (
    <fieldset className="pro-group">
      <legend>{label}</legend>
      <div className="pro-options">
        {available.map(item => {
          const checked = selected.includes(item.id)
          return (
            <button type="button" key={item.id} aria-pressed={checked} onClick={() => update(toggle(selected, item.id))}>
              {checked && <Check size={15} aria-hidden="true" />}{item.name}
            </button>
          )
        })}
        {!available.length && <p>Por ahora no hay opciones disponibles.</p>}
      </div>
    </fieldset>
  )
}

export default function Professional({ state, actor, run, busy, tryBooking }: ScreenProps & { tryBooking?: () => void }) {
  const { interaction } = useServices()
  const [draft, setDraft] = useState<ProfessionalProfile | null>(null)
  const [error, setError] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [processing, setProcessing] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const saved = actor.professional ?? empty
  const form = draft ?? saved
  const roles = state.qaRoles
  const example = !actor.professional && !draft && actor.role === 'provider' && state.actorId === actor.id &&
    state.accountId && Array.isArray(roles) && roles.includes('provider') &&
    (roles.includes('client') || roles.includes('admin')) ? exampleProfile(state) : null
  const update = (changes: Partial<ProfessionalProfile>) => {
    setError('')
    setDraft(current => ({ ...(current ?? saved), ...changes }))
  }

  async function pickPhoto(file: File) {
    setError('')
    setPhotoError('')
    setProcessing(true)
    try {
      update({ photo: await makePhoto(file) })
    } catch (e) {
      setPhotoError(e instanceof Error && e.name === 'Error' ? e.message : 'No pudimos leer la foto. Prueba con otro archivo.')
    } finally {
      setProcessing(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || busy || processing) return
    const profile = {
      ...form, title: form.title.trim(), bio: form.bio.trim(),
      serviceIds: state.services.filter(s => s.active && form.serviceIds.includes(s.id)).map(s => s.id),
      areaIds: state.areas.filter(a => a.active && form.areaIds.includes(a.id)).map(a => a.id),
      days: [...form.days].sort((a, b) => a - b),
    }
    if (profile.title.length < 3 || profile.bio.length < 20)
      return setError('Escribe una especialidad de al menos 3 caracteres y una presentación de al menos 20.')
    if (/[<>]/.test(profile.title + profile.bio)) return setError('Evita los signos < y > en tu perfil.')
    if (!Number.isInteger(profile.years) || profile.years < 0 || profile.years > 70)
      return setError('Ingresa entre 0 y 70 años de experiencia.')
    if (!profile.serviceIds.length || !profile.areaIds.length || !profile.days.length)
      return setError('Elige al menos un servicio, una comuna y un día de atención.')
    if (profile.serviceIds.length > 150 || profile.areaIds.length > 150)
      return setError('Elige hasta 150 servicios y hasta 150 comunas.')
    if (profile.end <= profile.start) return setError('Revisa el horario de término.')
    setError('')
    const result = await run({ type: 'professional', profile }, 'Perfil profesional guardado.')
    if (result) setDraft(null)
  }

  const disabled = busy || processing
  return (
    <section className="pro">
      <h1>Mi perfil profesional</h1>
      <p>Tus servicios, comunas y horarios determinan qué solicitudes llegan a tu bandeja.</p>
      {example && (
        <div className="pro-example">
          <div>
            <strong>Prueba la agenda con una ficha ficticia</strong>
            <p>Incluye atención todos los días de 08:00 a 20:00 en{' '}
              {state.areas.filter(a => example.areaIds.includes(a.id)).map(a => a.name).join(' y ')}.
              Puedes editarla antes de pulsar «Guardar perfil».</p>
          </div>
          <button className="btn" type="button" disabled={disabled} onClick={() => {
            setPhotoError('')
            update(example)
            interaction('example')
            titleInput.current?.focus()
          }}>
            <FilePenLine size={17} aria-hidden="true" />Usar ficha de ejemplo
          </button>
        </div>
      )}
      <div className="pro-layout">
        <form onSubmit={submit} className="panel pro-form" aria-busy={disabled}>
          <fieldset disabled={disabled} className="pro-block">
            <legend>Tu presentación</legend>
            <div className="pro-picture">
              <Portrait name={actor.name} photo={form.photo} size={58} />
              <div>
                <div>
                  <input type="file" hidden ref={fileInput} accept="image/jpeg,image/png,image/webp"
                    aria-label="Foto de perfil" onChange={e => {
                      const file = e.currentTarget.files?.[0]
                      e.currentTarget.value = ''
                      if (file) void pickPhoto(file)
                    }} />
                  <button className="btn" type="button" onClick={() => fileInput.current?.click()}>
                    <Camera size={17} />{processing ? 'Preparando foto…' : form.photo ? 'Cambiar foto' : 'Subir foto'}
                  </button>
                  {form.photo && <button className="icon-btn" type="button" aria-label="Quitar foto"
                    onClick={() => { setPhotoError(''); update({ photo: '' }) }}><Trash2 size={18} /></button>}
                </div>
                <small>Foto opcional · JPG, PNG o WebP de hasta 5 MB. Se recorta al centro.</small>
              </div>
            </div>
            {photoError && <p role="alert">{photoError}</p>}
            <div className="pro-columns">
              <label className="field">Especialidad
                <input ref={titleInput} className="input" name="title" minLength={3} maxLength={80} required value={form.title}
                  placeholder="Ej. Asistencia en trámites" onChange={e => update({ title: e.target.value })} />
              </label>
              <label className="field">Años de experiencia
                <input className="input" type="number" name="years" min={0} max={70} step={1} required
                  value={Number.isNaN(form.years) ? '' : form.years}
                  onChange={e => update({ years: e.target.valueAsNumber })} />
              </label>
            </div>
            <label className="field">Sobre mí
              <textarea className="input" name="bio" rows={4} required minLength={20} maxLength={600}
                placeholder="Cuenta cómo trabajas y qué puede esperar quien te contrata."
                value={form.bio} onChange={e => update({ bio: e.target.value })} />
            </label>
            <div className="pro-caption"><small>Usa datos ficticios y evita incluir información de contacto.</small>
              <small>{form.bio.length}/600</small></div>
          </fieldset>
          <fieldset disabled={disabled} className="pro-block">
            <legend>Servicios y cobertura</legend>
            <Choices label="Servicios que ofrezco" items={state.services} selected={form.serviceIds}
              update={serviceIds => update({ serviceIds })} />
            <Choices label="Comunas donde atiendo" items={state.areas} selected={form.areaIds}
              update={areaIds => update({ areaIds })} />
          </fieldset>
          <fieldset disabled={disabled} className="pro-block">
            <legend>Disponibilidad semanal</legend>
            <small>Una vez aprobado tu perfil, solo recibirás solicitudes dentro de esta franja, en hora de Santiago. Los cambios no modifican las reservas ya confirmadas.</small>
            <div className="pro-options pro-days" role="group" aria-label="Días de atención">
              {dayNames.map((name, i) =>
                <button type="button" key={name} aria-label={name} aria-pressed={form.days.includes(i + 1)}
                  onClick={() => update({ days: toggle(form.days, i + 1) })}>{name.slice(0, 3)}</button>)}
            </div>
            <div className="pro-columns pro-hours">
              <label className="field">Desde
                <select className="input" name="start" value={form.start} onChange={e => {
                  const start = e.target.value
                  update({ start, end: start < form.end ? form.end : hours[hours.indexOf(start) + 1] })
                }}>
                  {hours.slice(0, -1).map(h => <option key={h}>{h}</option>)}
                </select>
              </label>
              <label className="field">Hasta
                <select className="input" name="end" value={form.end} onChange={e => update({ end: e.target.value })}>
                  {hours.filter(h => h > form.start).map(h => <option key={h}>{h}</option>)}
                </select>
              </label>
            </div>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          {tryBooking && !draft && (
            <div className="practice-strip">
              <div><strong>Tu ficha está guardada</strong>
                <p>Prueba una reserva en tus comunas y horarios disponibles.</p>
              </div>
              <button type="button" className="btn" disabled={disabled} onClick={tryBooking}>
                <ArrowRightLeft size={16}/>Probar como cliente
              </button>
            </div>
          )}
          <div className="pro-submit">
            <button className="btn" type="button" disabled={disabled || !draft}
              onClick={() => { setDraft(null); setError(''); setPhotoError('') }}>Descartar cambios</button>
            <button className="btn primary" type="submit" disabled={disabled || !draft}>
              {busy ? 'Guardando…' : 'Guardar perfil'}
            </button>
          </div>
        </form>
        <aside className="panel pro-preview" aria-label="Vista previa de tu perfil">
          <div className="pro-cover"><span>Vista previa</span></div>
          <div className="pro-bio">
            <Portrait name={actor.name} photo={form.photo} size={58} />
            <h2>{actor.name}</h2>
            <ProfessionalSummary profile={form} state={state} />
          </div>
          <div className="pro-status">
            {actor.verified
              ? <><BadgeCheck size={18} />{!actor.professional ? 'Guarda tu perfil para activar la disponibilidad.'
                : hasCoverage(state, actor.professional) ? 'Disponibilidad activa'
                : 'Actualiza tus servicios o comunas para volver a recibir solicitudes.'}</>
              : <><Clock3 size={18} />La disponibilidad se activa cuando Sengo aprueba tu documento de prueba.</>}
          </div>
        </aside>
      </div>
    </section>
  )
}
