import test from 'node:test'
import assert from 'node:assert/strict'
import { createHttp } from '../src/infrastructure/http/throttle.ts'
import { createPilotAgenda, createLocalAgenda } from '../src/infrastructure/http/agenda.ts'
import { createSession } from '../src/infrastructure/http/session.ts'
import { ActionError, ConflictError, PilotOverload, SessionError } from '../src/application/errors.ts'
import { qaRoles, sameProfile } from '../src/domain/access/profiles.ts'

const actor = { id: 'profile-1', role: 'admin' }
const state = { accountId: 'account-1', actorId: actor.id, users: [actor], qaRoles: ['admin', 'client'] }
const action = { type: 'read' }

test('la agenda inyectada conserva el titular y el rol sin confiar en un actor enviado por el navegador', async () => {
  const calls = []
  const api = createPilotAgenda(createHttp(async (url, init) => {
    calls.push({ url, init })
    return Response.json(url === '/pilot/state' ? state : { state })
  }))
  assert.deepEqual(await api.load(state, 'admin'), state)
  assert.deepEqual(await api.execute(state, actor, action), { state })
  assert.deepEqual(calls.map(c => c.url), ['/pilot/state', '/pilot/action'])
  for (const { init } of calls) {
    assert.equal(init.headers['X-Atempo-Profile'], state.accountId)
    assert.equal(init.headers['X-Atempo-Role'], 'admin')
  }
  assert.deepEqual(JSON.parse(calls[1].init.body), action)
})

test('una sesión distinta, expirada o con un perfil retirado nunca reemplaza la agenda', async () => {
  const wrong = { ...state, accountId: 'account-2' }
  const api = createPilotAgenda(createHttp(async url => Response.json(url.endsWith('state') ? wrong : { state: wrong })))
  await assert.rejects(api.load(state, 'admin'), ConflictError)
  await assert.rejects(api.execute(state, actor, action), ConflictError)
  assert.equal(sameProfile({ ...state, qaRoles: [] }, state, 'admin'), false)
  assert.equal(sameProfile({ ...state, users: [] }, state, 'admin'), false)
  assert.deepEqual(qaRoles({ ...state, accountId: undefined }), [])
  const expired = createPilotAgenda(createHttp(async () => new Response(null, { status: 401 })))
  await assert.rejects(expired.load(state, 'admin'), SessionError)
  await assert.rejects(expired.execute(state, actor, action), SessionError)
  await assert.rejects(expired.load(undefined, 'admin'), SessionError)
})

test('cada contenedor conserva su propia pausa y no reenvía escrituras ante una sobrecarga', async () => {
  let calls = 0
  const one = createHttp(async () => {
    calls++
    return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
  })
  const two = createHttp(async () => Response.json({ state }))
  const actionPath = '/pilot/action'
  const agenda = createPilotAgenda(one)
  await assert.rejects(agenda.execute(state, actor, action), PilotOverload)
  await assert.rejects(agenda.execute(state, actor, action), PilotOverload)
  assert.equal(calls, 1)
  assert.equal(one.isPaused(actionPath), true)
  assert.equal(one.isPaused('/pilot/state'), false)
  assert.equal(two.isPaused(actionPath), false)
  assert.deepEqual(await createPilotAgenda(two).execute(state, actor, action), { state })
})

test('el cambio de rol exige autorización previa y confirmación del servidor', async () => {
  const next = { ...state, actorId: 'client-1', users: [{ id: 'client-1', role: 'client' }] }
  let calls = 0
  const session = createSession(createHttp(async () => {
    calls++
    return Response.json(next)
  }))
  await assert.rejects(session.requestRole(state, 'provider'), /disponible/)
  assert.equal(calls, 0)
  assert.deepEqual(await session.requestRole(state, 'client'), next)
  await assert.rejects(session.requestRole(state, 'admin'), /confirmar/)
  for (const [status, failure] of [[401, SessionError], [409, ConflictError]]) {
    const invalid = createSession(createHttp(async () => Response.json({}, { status })))
    await assert.rejects(invalid.post('state'), failure)
  }
})

test('la API local envía el actor simulado y mantiene separados los errores de validación', async () => {
  const api = createLocalAgenda(createHttp(async (url, init) => {
    assert.ok(url.startsWith('/api/'))
    if (url === '/api/state') return Response.json(state)
    assert.deepEqual(JSON.parse(init.body), { ...action, actorId: actor.id })
    assert.equal(init.headers['X-Atempo-Role'], undefined)
    return Response.json({ error: 'Revisa los datos.' }, { status: 400 })
  }))
  assert.deepEqual(await api.load(), state)
  await assert.rejects(api.execute(state, actor, action), ActionError)
})
