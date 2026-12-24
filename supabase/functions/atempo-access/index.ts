// Atempo QA. Solo alias reservados. El correo técnico no representa una casilla.
const base = Deno.env.get('SUPABASE_URL')!
const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ||
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default
const respond = (status: number, code: string) => Response.json({ code }, {
  status, headers: { 'Cache-Control': 'no-store' }
})
async function internal(path: string, body: object, method = 'POST') {
  if (!service || !base) throw Error('config')
  const response = await fetch(base + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: {
      apikey: service, 'Content-Type': 'application/json',
      ...(service.startsWith('eyJ') ? { Authorization: 'Bearer ' + service } : {})
    },
    body: JSON.stringify(body)
  })
  const data = await response.json().catch(() => null)
  return { ok: response.ok, status: response.status, data }
}
function rpc(op: string, handle_in = '', current_hash = '', next_hash = '', account: string | null = null) {
  return internal('/rest/v1/rpc/atempo_web', { op, handle_in, current_hash, next_hash, account })
}
async function digest(handle: string, code: string) {
  const bytes = new TextEncoder().encode('atempo-qa:v1:' + handle + ':' + code)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, b => b.toString(16).padStart(2,'0')).join('')
}
const validCode = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s)
const uuid = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9-]{36}$/.test(s)
const failed = () => respond(503, 'unavailable')

Deno.serve(async (req: Request) => {
  try {
    if (req.method !== 'POST' || !req.headers.get('content-type')?.startsWith('application/json')) {
      return respond(400, 'invalid')
    }
    if (Number(req.headers.get('content-length')) > 4096) return respond(413, 'invalid')
    const reader = req.body?.getReader()
    if (!reader) return respond(400, 'invalid')
    const decoder = new TextDecoder()
    let raw = '', length = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 4096) { await reader.cancel(); return respond(413, 'invalid') }
      raw += decoder.decode(value, {stream:true})
    }
    const { mode, handle, password, newCode, recoveryCode } = JSON.parse(raw + decoder.decode())
    if (!['signup','recover'].includes(mode) || typeof handle !== 'string' ||
        !/^[a-z][a-z0-9_]{3,23}$/.test(handle) || typeof password !== 'string' ||
        password.length < 12 || new TextEncoder().encode(password).length > 72 ||
        password.includes('\0') || !validCode(newCode) || newCode === recoveryCode ||
        (mode === 'recover' && !validCode(recoveryCode))) return respond(400,'invalid')
    const limit = await rpc(mode)
    if (!limit.ok) return failed()
    if (limit.data !== 'ok') return respond(429,'limit')

    const email = handle + '@piloto.atempo.invalid'
    const next = await digest(handle,newCode)
    const app_metadata = { atempo_handle: handle, atempo_generation: crypto.randomUUID() }
    if (mode === 'signup') {
      const created = await internal('/auth/v1/admin/users', {
        email, password, email_confirm: true, app_metadata
      })
      if (!created.ok) {
        if (created.status === 429) return respond(429,'limit')
        if (created.status >= 500 || created.status === 401 || created.status === 403) return failed()
        return respond(409, created.data?.error_code === 'weak_password' ? 'weak' : 'taken')
      }
      const id = created.data?.id
      if (!uuid(id)) return failed()
      const bound = await rpc('bind',handle,'',next,id)
      if (!bound.ok || bound.data !== id) return respond(503,'incomplete')
      return respond(200,'created')
    }
    // El intercambio es atómico. No se acepta un UUID proporcionado por el visitante.
    const prev = await digest(handle, recoveryCode)
    const claim = await rpc('exchange',handle,prev,next)
    if (!claim.ok) return failed()
    if (!uuid(claim.data)) return respond(400,'mismatch')
    const changed = await internal('/auth/v1/admin/users/' + claim.data,
      { password, app_metadata }, 'PUT')
    if (!changed.ok) {
      if (changed.status >= 400 && changed.status < 500) {
        const reverted = await rpc('exchange',handle,next,prev)
        if (reverted.ok && reverted.data === claim.data) return respond(400,'weak')
      }
      return respond(503,'uncertain')
    }
    return respond(200,'recovered')
  } catch {
    return failed()
  }
})
