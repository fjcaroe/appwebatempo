import { useState, type FormEvent } from 'react'
import type { Area, Service } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import { Modal } from '../../shared/ui/ui'

export type Editor = { kind: 'service' | 'area'; entry?: Area | Service } | { kind: 'fee' }

export function CatalogEditor({
  editor,
  close,
  state,
  run,
  busy,
}: Pick<ScreenProps, 'state' | 'run' | 'busy'> & { editor: Editor; close: () => void }) {
  const entry = editor.kind === 'fee' ? undefined : editor.entry
  const [name, setName] = useState(entry?.name ?? '')
  const [price, setPrice] = useState(entry && 'price' in entry ? String(entry.price) : '')
  const [fee, setFee] = useState(String(state.fee))
  const cleanName = name.trim().replace(/\s+/g, ' ')
  const entries = editor.kind === 'service' ? state.services : state.areas
  const duplicate = entries.some(
    (item) =>
      item.id !== entry?.id &&
      item.name.localeCompare(cleanName, 'es-CL', { sensitivity: 'base' }) === 0,
  )
  const invalidName = cleanName.length < 2 || !/[\p{L}\p{N}]/u.test(cleanName) || /[<>]/.test(cleanName)
  const nameError =
    editor.kind === 'fee' || !name
      ? ''
      : duplicate
        ? 'Ya hay un registro con ese nombre.'
        : invalidName
          ? 'Ingresa un nombre válido de al menos dos caracteres.'
          : ''
  const title =
    editor.kind === 'fee'
      ? 'Editar comisión'
      : editor.kind === 'service'
        ? entry
          ? 'Editar servicio'
          : 'Nuevo servicio'
        : entry
          ? 'Editar comuna'
          : 'Nueva comuna'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (nameError) return
    const fields = { id: entry?.id, name: cleanName, active: entry?.active ?? true }
    if (
      await run(
        editor.kind === 'fee'
          ? { type: 'fee', fee: Number(fee) }
          : editor.kind === 'service'
            ? { type: 'service', ...fields, price: Number(price) }
            : { type: 'area', ...fields },
        'Configuración guardada',
      )
    )
      close()
  }
  return (
    <Modal title={title} onClose={close}>
      <form className="admin adm-stack" onSubmit={submit}>
        {editor.kind !== 'fee' && (
          <label className="field">
            Nombre
            <input
              className="input"
              required
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={!!nameError}
            />
            {nameError && (
              <small className="adm-error" role="alert">
                {nameError}
              </small>
            )}
          </label>
        )}
        {editor.kind === 'service' && (
          <label className="field">
            Precio fijo en pesos chilenos
            <input
              className="input"
              type="number"
              required
              min={1}
              max={9999999}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
        )}
        {editor.kind === 'fee' && (
          <label className="field">
            Porcentaje de comisión
            <input
              className="input"
              type="number"
              required
              min={0}
              max={100}
              value={fee}
              onChange={(e) => setFee(e.target.value)}
            />
          </label>
        )}
        {editor.kind !== 'area' && (
          <p>Los cambios de precio y comisión solo afectan a las nuevas reservas.</p>
        )}
        <button type="submit" className="btn primary" disabled={busy || !!nameError}>
          Guardar cambios
        </button>
      </form>
    </Modal>
  )
}
