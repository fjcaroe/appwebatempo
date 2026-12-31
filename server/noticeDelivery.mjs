import { createHash } from 'node:crypto'
import { recipientFor, noticeMessage } from '../src/domain/notifications/noticeMail.ts'

const minute = 60_000
const maxAttempts = 3
const digest = value => createHash('sha256').update(value).digest('hex')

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

// Simulación local. Recibe una conexión SQLite exclusiva para el registro y
// una copia de atempo_state obtenida por el servidor, nunca un cuerpo HTTP.
// El transporte de prueba debe reconocer la misma clave aun si pierde el acuse.
export function createNoticeSimulation(db, transport, now = Date.now) {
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
        throw Error('El contenido del aviso original cambió.')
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

  return async function simulate(state, noticeId) {
    const notice = state.notices.find(n => n.id === noticeId)
    if (!state.actorId || !notice?.id || notice.userId !== state.actorId) {
      throw Error('Aviso no disponible para este perfil.')
    }
    if (notice.mailTo == null) return { outcome: 'internal' }
    const to = recipientFor(notice, { id: state.actorId }, true)
    if (!to) throw Error('El destino del aviso no es válido.')
    const message = noticeMessage(notice, to)
    // La reserva puede generar varios avisos del mismo tipo. Su id distingue
    // el evento concreto. El registro no guarda el correo ni el texto.
    const key = digest(JSON.stringify([notice.id, notice.userId]))
    const attempt = claim(key, digest(message))
    if (attempt !== null) {
      let result
      try {
        result = await transport({ key, message })
      } catch {
        // No registrar mensajes del transporte que puedan revelar el destino.
        result = 'temporary'
      }
      const finished = now()
      const outcome = outcomeFor(result, attempt)
      const retryAt = outcome === 'retry' ? finished + minute * attempt : null
      finish.run(outcome, finished, retryAt, key, attempt)
    }
    const { outcome, attempt: count, retryAt } = latest.get(key)
    return { outcome, attempt: count, retryAt }
  }
}
