import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { clock } from './calendar.mjs'
import { seed } from './seed.mjs'
import { perform } from './actions.mjs'

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')

// La copia completa es intencionada para el simulador local de perfiles.
// Antes de exponer una API multiusuario se necesitan sesiones y vistas por rol.
function snapshot(db, instant) {
  const rows = (sql, flag) =>
    db
      .prepare(sql)
      .all()
      .map((row) => ({ ...row, [flag]: Boolean(row[flag]) }))
  return {
    ...clock(instant),
    fee: db.prepare('SELECT fee FROM settings').get().fee,
    users: rows('SELECT * FROM users ORDER BY rowid', 'verified'),
    services: rows('SELECT * FROM services ORDER BY rowid', 'active'),
    areas: rows('SELECT * FROM areas ORDER BY rowid', 'active'),
    bookings: rows('SELECT * FROM bookings ORDER BY createdAt DESC, rowid DESC', 'paid'),
    notices: rows('SELECT * FROM notices ORDER BY createdAt DESC, rowid DESC', 'read'),
  }
}

export function openStore(file, getTime = () => new Date()) {
  const db = new DatabaseSync(file)
  db.exec(schema)

  function transaction(mode, execute) {
    db.exec('BEGIN ' + mode)
    try {
      const result = execute(getTime())
      db.exec('COMMIT')
      return result
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }

  transaction('IMMEDIATE', (instant) => {
    if (!db.prepare('SELECT 1 FROM settings').get()) seed(db, instant)
  })

  return {
    state: () => transaction('DEFERRED', (instant) => snapshot(db, instant)),
    // BEGIN IMMEDIATE serializa la comprobación y la escritura, también entre
    // procesos. Una notificación nunca se emite si la operación se revierte.
    act: (action) =>
      transaction('IMMEDIATE', (instant) => {
        const id = perform(db, action, instant)
        return { state: snapshot(db, instant), ...(id ? { id } : {}) }
      }),
    close: () => db.close(),
  }
}
