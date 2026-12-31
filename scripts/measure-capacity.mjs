// P06. node scripts/measure-capacity.mjs [--diagnose], solo bases efímeras de Node 24.
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { PGlite } from '@electric-sql/pglite'

const samples = 40
const roles = ['client', 'provider', 'admin']
const people = { client: [], provider: [], admin: [] }
const read = url => readFileSync(url, 'utf8')
const requireResult = (ok, message) => { if (!ok) throw new Error(message) }

async function prepare(db, compare) {
  await db.exec(read(new URL('./fixtures/supabase.sql', import.meta.url)))
  const folder = new URL('../supabase/migrations/', import.meta.url)
  for (const file of readdirSync(folder).filter(name => name.endsWith('.sql')).sort()) {
    const sql = read(new URL(file, folder))
    if (compare && file.includes('_018_')) return sql
    await db.exec(sql.replace('create extension if not exists pg_cron with schema pg_catalog;', ''))
  }
  requireResult(!compare, 'Falta la migración 018.')
}

// Cada prestador tiene un aviso de mural y cuatro clientes con 1, 2, 3 y 4
// reservas de catálogo confirmadas. Cada parte recibe un aviso por reserva.
async function populate(db, total) {
  const users = [], bookings = []
  function add(role, count) {
    const person = { id: randomUUID(), role, count, n: people[role].length + 1 }
    people[role].push(person)
    users.push(person)
    return person.id
  }
  if (!people.admin.length) add('admin', 0)
  while (people.provider.length < total) {
    const worker = add('provider', 10)
    let day = 8
    for (let count = 1; count <= 4; count++) {
      const customer = add('client', count)
      for (let n = 0; n < count; n++) bookings.push({ customer, worker, day: day++ })
    }
  }
  await db.query(`insert into auth.users(id,email)
    select id,id::text||'@example.test' from jsonb_to_recordset($1) as u(id uuid)`, [users])
  await db.query(`insert into atempo_private.profiles(id,role,name,phone,birth,verified,professional)
    select id,role,'Prueba '||role||' '||n,'+56900000001','1990-01-01',true,
      case when role='provider' then
        '{"title":"Prueba","bio":"Perfil ficticio de capacidad.","years":1,"photo":"","areaIds":["area1"],
          "serviceIds":["s1"],"days":[1,2,3,4,5,6,7],"start":"09:00","end":"11:00"}'::jsonb end
    from jsonb_to_recordset($1) as u(id uuid,role text,n int)`, [users])
  await db.query(`insert into atempo_private.board_posts(provider_id,area_id,title,description,created_at)
    select id,'area1','Aviso de prueba','Servicio ficticio para mediciones.',now()-n*interval '1 second'
    from jsonb_to_recordset($1) as u(id uuid,role text,n int) where role='provider'`, [users])
  await db.query(`with added as (
      insert into atempo_private.bookings("clientId","providerId","serviceId","areaId","date","time",
        price,commission,card,status)
      select customer,worker,'s1','area1',(now() at time zone 'America/Santiago')::date+day,'09:00',
        24990,2999,'debit','accepted'
      from jsonb_to_recordset($1) as b(customer uuid,worker uuid,day int)
      returning id,"clientId","providerId"
    )
    insert into atempo_private.notices("userId","bookingId",subject,body)
      select recipient,id,'Reserva confirmada · '||id,'Confirmación de prueba.'
      from added cross join lateral unnest(array["clientId","providerId"]) recipient`, [bookings])
  await db.exec('analyze')
}

function validate(person, state, hideBoard) {
  const { role, id, count } = person
  const admin = role === 'admin'
  const providers = people.provider.length
  const allowed = new Set([id])
  const expected = admin ? providers * 10 : count
  requireResult(state.actorId === id && state.bookings.length === expected, 'Agenda incompleta')
  for (const b of state.bookings) {
    requireResult(admin || (role === 'client' ? b.clientId : b.providerId) === id, 'Reserva ajena')
    allowed.add(b.clientId)
    allowed.add(b.providerId)
  }
  requireResult(state.users.length === allowed.size && state.users.every(u => allowed.has(u.id)),
    'Contactos fuera de la agenda')
  requireResult(state.notices.length === count && state.notices.every(n => n.userId === id),
    'Avisos fuera de la cuenta')
  const expectedPosts = role === 'provider' ? 1 : providers
  requireResult(state.board.posts.length === (hideBoard ? 0 : expectedPosts), 'Mural incompleto')
  requireResult((admin || !state.coverage.length) && !state.privateForecast, 'Datos administrativos expuestos')
}

async function readState(db, person, hideBoard = false) {
  return db.transaction(async tx => {
    if (hideBoard) await tx.exec('update atempo_private.board_posts set active=false where active')
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [person.id])
    // La medición incluye la ejecución y la decodificación local del JSON.
    const start = performance.now()
    const { rows: [{ state }] } = await tx.query('select public.atempo_state() as state')
    const ms = performance.now() - start
    validate(person, state, hideBoard)
    if (hideBoard) await tx.rollback()
    return { ms, state }
  })
}

function percentile(values, p) {
  return values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1]
}

function observation({ ms, state }) {
  return { ms, bytes: Buffer.byteLength(JSON.stringify(state)) }
}

function summary(results) {
  const ms = results.map(r => r.ms)
  const bytes = results.map(r => r.bytes)
  return {
    lecturas: results.length,
    p50_ms: +percentile(ms, 0.5).toFixed(2), p95_ms: +percentile(ms, 0.95).toFixed(2),
    p50_bytes: percentile(bytes, 0.5), p95_bytes: percentile(bytes, 0.95),
  }
}

async function measure(db, role) {
  const readings = [], actors = people[role]
  for (let i = 0; i < 2; i++) await readState(db, actors[0])
  for (let i = 0; i < samples; i++) readings.push(observation(await readState(db, actors[i % actors.length])))
  return { rol: role, ...summary(readings) }
}

// Una misma cuenta y las mismas reservas. Alternar el orden A/B y descartar
// las dos primeras parejas. La diferencia incluye el JSON y todos los cálculos
// de las publicaciones visibles, no solo la función que genera los horarios.
async function diagnose(db) {
  const client = people.client[0]
  const active = [], hidden = []
  for (let i = -2; i < 20; i++) {
    const pair = {}
    for (const hide of i % 2 === 0 ? [false, true] : [true, false]) {
      pair[hide ? 'hidden' : 'active'] = await readState(db, client, hide)
    }
    const { bookings, users, board } = pair.active.state
    requireResult(board.posts.every(p => p.active && p.slots.length > 0), 'Faltan horarios en el mural activo')
    requireResult(isDeepStrictEqual(bookings, pair.hidden.state.bookings) &&
      isDeepStrictEqual(users, pair.hidden.state.users), 'El diagnóstico alteró la agenda del cliente')
    if (i >= 0) {
      active.push(observation(pair.active))
      hidden.push(observation(pair.hidden))
    }
  }
  const { rows: [posts] } = await db.query('select count(*)::int as n, bool_and(active) as active from atempo_private.board_posts')
  requireResult(posts.n === people.provider.length && posts.active, 'No se restauraron los avisos del mural')
  console.log('Diagnóstico de cliente con el mismo perfil y las mismas reservas. Avisos restaurados.')
  console.table([
    { mural: 'activo', ...summary(active) },
    { mural: 'inactivo', ...summary(hidden) },
  ])
}

// Comparar contenido persistente sin depender del orden de filas con igual fecha
// ni de la hora local que cambia en cada lectura.
async function checkViews(db) {
  const views = []
  for (const role of roles) {
    const { state } = await readState(db, people[role][0])
    views.push([state.bookings, state.notices, state.users].map(list =>
      list.toSorted((a, b) => a.id.localeCompare(b.id))))
  }
  try {
    await db.transaction(async tx => {
      await tx.exec('set local role anon')
      await tx.query('select public.atempo_state()')
    })
    throw new Error('Acceso anónimo a la agenda')
  } catch (error) {
    if (error.code !== '42501') throw error
  }
  return views
}

// Con --compare se conservan los mismos titulares, publicaciones, horas y
// reservas. Se cambia solo la versión de la función en esta base efímera.
async function compareBoard(db, migration) {
  const results = []
  const stamp = await db.query("select (now() at time zone 'America/Santiago')::date::text as day")
  async function fixedBoard() {
    const { rows } = await db.query(`select atempo_private.board_state(p,$1::timestamp) as board
      from atempo_private.profiles p where id=any($2::uuid[]) order by id`,
    [stamp.rows[0].day+' 08:00:00', roles.flatMap(role => people[role].slice(0,4).map(p => p.id))])
    return rows
  }
  const reference = await fixedBoard()
  for (const role of roles) results.push({ version:'017', ...await measure(db, role) })
  await db.exec(migration)
  requireResult(isDeepStrictEqual(reference, await fixedBoard()), 'Cambió la proyección del mural entre versiones')
  for (const role of roles) results.push({ version:'018', ...await measure(db, role) })
  console.table(results)
  console.log('Comparación 017 y 018 sobre 200 reservas. Mismo mural para las cuentas de referencia.')
}

async function run() {
  const db = new PGlite()
  let backup, before
  try {
    const migration = await prepare(db, process.argv.includes('--compare'))
    for (const count of migration ? [20] : [5, 20]) {
      await populate(db, count)
      console.log(`PGlite · ${count} prestadores · ${count * 4} clientes · 1 administrador · ${count * 10} reservas`)
      if (migration) await compareBoard(db, migration)
      else {
        const results = []
        for (const role of roles) results.push(await measure(db, role))
        console.table(results)
      }
    }
    if (process.argv.includes('--diagnose')) await diagnose(db)
    before = await checkViews(db)
    backup = await db.dumpDataDir('gzip', true)
  } finally {
    await db.close()
  }
  const start = performance.now()
  const restored = new PGlite({ loadDataDir: backup })
  try {
    await restored.waitReady
    const elapsed = performance.now() - start
    const after = await checkViews(restored)
    requireResult(isDeepStrictEqual(before, after), 'Las vistas cambiaron al restaurar')
    console.log(`Restauración en memoria correcta · ${backup.size} bytes gzip · ${elapsed.toFixed(0)} ms hasta abrir`)
    console.log('Se conservaron las tres vistas, el aislamiento por titular y el rechazo anónimo.')
  } finally {
    await restored.close()
  }
}

run().catch(error => {
  // Los errores del motor pueden incluir sentencias, parámetros y filas.
  console.error('Falló la medición local.', error.code ?? (error.constructor === Error ? error.message : 'Error interno'))
  process.exitCode = 1
})
