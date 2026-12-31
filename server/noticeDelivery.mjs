import { createHash } from 'node:crypto'
import { recipientFor, noticeMessage } from '../src/domain/notifications/noticeMail.ts'

const minute = 60_000
const maxAttempts = 3
const digest = value => createHash('sha256').update(value).digest('hex')
const deliveryKey = notice => digest(JSON.stringify([notice.id, notice.userId]))
class InvalidNotice extends Error {}

function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

function outcomeFor(result, attempt) {
  if (result === 'accepted') return 'simulated'
  if (result !== 'temporary') return 'rejected'
  return attempt === maxAttempts ? 'exhausted' : 'retry'
}

function prepare(notice, actorId) {
  if (!actorId || !notice?.id || notice.userId !== actorId) {
    throw new InvalidNotice('Aviso no disponible para este perfil.')
  }
  if (notice.mailTo == null) return null
  if (typeof notice.mailTo !== 'string') throw new InvalidNotice('El destino del aviso no es válido.')
  const to = recipientFor(notice, { id: actorId }, true)
  if (!to) throw new InvalidNotice('El destino del aviso no es válido.')
  if (typeof notice.subject !== 'string' || typeof notice.body !== 'string' ||
      typeof notice.createdAt !== 'string' || !Number.isFinite(Date.parse(notice.createdAt))) {
    throw new InvalidNotice('No se puede crear este correo de prueba.')
  }
  const message = noticeMessage(notice, to)
  // El id del aviso distingue los eventos de una misma reserva. SQLite
  // solo guarda huellas, nunca la dirección ni el texto del mensaje.
  return {key:deliveryKey(notice), message, fingerprint:digest(message)}
}

// Simulación local. Recibe una conexión SQLite exclusiva para el registro y
// una copia de atempo_state obtenida por el servidor, nunca un cuerpo HTTP.
// El transporte de prueba debe reconocer la misma clave aun si pierde el acuse.
function createRunner(db, transport, now) {
  db.exec(`CREATE TABLE IF NOT EXISTS notice_attempts (
    delivery TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    started INTEGER NOT NULL,
    finished INTEGER,
    outcome TEXT NOT NULL CHECK(outcome IN ('sending','retry','simulated','rejected','exhausted','unknown')),
    retry_at INTEGER,
    PRIMARY KEY (delivery, attempt)
  ) STRICT`)
  const latest = db.prepare(`SELECT attempt, fingerprint, outcome, retry_at AS retryAt
    FROM notice_attempts WHERE delivery=? ORDER BY attempt DESC LIMIT 1`)
  const start = db.prepare(`INSERT INTO notice_attempts
    (delivery, attempt, fingerprint, started, outcome, retry_at) VALUES (?, ?, ?, ?, 'sending', ?)`)
  const finish = db.prepare(`UPDATE notice_attempts SET outcome=?, finished=?, retry_at=?
    WHERE delivery=? AND attempt=? AND outcome='sending'`)

  function claim(key, fingerprint) {
    return transaction(db, () => {
      const previous = latest.get(key)
      const time = now()
      if (previous && previous.fingerprint !== fingerprint) {
        throw new InvalidNotice('El contenido del aviso original cambió.')
      }
      if (previous && (previous.retryAt === null || time < previous.retryAt)) return null
      // Si el proceso terminó antes de registrar la respuesta, conserva ese
      // intento como incierto y reutiliza la misma clave de entrega.
      if (previous?.outcome === 'sending') {
        finish.run('unknown', time, null, key, previous.attempt)
        if (previous.attempt === maxAttempts) return null
      }
      const attempt = (previous?.attempt ?? 0) + 1
      start.run(key, attempt, fingerprint, time, time + minute)
      return attempt
    })
  }

  async function deliver({key, message, fingerprint}) {
    const attempt = claim(key, fingerprint)
    if (attempt === null) return false
    let result
    try {
      result = await transport({ key, message, attempt })
    } catch {
      // No registrar mensajes del transporte que puedan revelar el destino.
      result = 'temporary'
    }
    const finished = now()
    const outcome = outcomeFor(result, attempt)
    const retryAt = outcome === 'retry' ? finished + minute * attempt : null
    finish.run(outcome, finished, retryAt, key, attempt)
    return true
  }

  async function simulate(state, noticeId) {
    const item = prepare(state.notices.find(n => n.id === noticeId), state.actorId)
    if (!item) return { outcome: 'internal' }
    await deliver(item)
    const { outcome, attempt: count, retryAt } = latest.get(item.key)
    return { outcome, attempt: count, retryAt }
  }

  async function batch(state, limit = 25) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw RangeError('El lote admite de 1 a 50 intentos.')
    const {actorId, notices} = state ?? {}
    // Verificar toda la bandeja antes de tomar el primer intento.
    if (typeof actorId !== 'string' || !actorId || !Array.isArray(notices) ||
        notices.some(n => n?.userId !== actorId || typeof n.id !== 'string' || !n.id))
      throw new InvalidNotice('Bandeja no disponible para este perfil.')
    const counts = {pending:0, sending:0, retry:0, simulated:0, rejected:0, exhausted:0, unknown:0, internal:0, invalid:0}
    const entries = new Map()
    for (const n of notices) {
      const key = deliveryKey(n)
      const prior = entries.get(key)
      if (prior) {
        if (['mailTo','subject','body','createdAt','bookingId'].some(field=>prior.notice[field]!==n[field])) prior.invalid = true
      } else entries.set(key, {key, notice:{...n}})
    }
    const time = now()
    const due = []
    for (const item of entries.values()) {
      if (item.invalid || item.notice.mailTo == null) continue
      const previous = latest.get(item.key)
      if (previous && (previous.retryAt === null || time < previous.retryAt)) continue
      // Reintentos vencidos primero. Dentro de los nuevos se atiende el más antiguo.
      item.retryAt = previous?.retryAt ?? Number.MAX_SAFE_INTEGER
      due.push(item)
    }
    due.sort((a,b) => a.retryAt - b.retryAt || Date.parse(a.notice.createdAt) - Date.parse(b.notice.createdAt))
    let attempted = 0
    for (const item of due) {
      if (attempted === limit) break
      try {
        // La toma transaccional vuelve a comprobar el plazo y la concurrencia.
        if (await deliver(prepare(item.notice, actorId))) attempted++
      } catch (error) {
        if (!(error instanceof InvalidNotice)) throw error
        item.invalid = true
      }
    }
    const end = now()
    let next = Infinity
    for (const item of entries.values()) {
      if (item.invalid) { counts.invalid++; continue }
      if (item.notice.mailTo == null) { counts.internal++; continue }
      const last = latest.get(item.key)
      counts[last?.outcome ?? 'pending']++
      if (!last) next = end
      else if (last.retryAt !== null) next = Math.min(next, Math.max(end,last.retryAt))
    }
    return {attempted, counts, nextRunAt:Number.isFinite(next) ? next : null}
  }
  return {simulate, batch}
}

export function createNoticeSimulation(db, transport, now = Date.now) {
  return createRunner(db, transport, now).simulate
}

export function createNoticeBatch(db, transport, now = Date.now) {
  return createRunner(db, transport, now).batch
}
