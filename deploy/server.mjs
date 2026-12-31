import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createHmac, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { checkoutPro } from './checkout.mjs'
import { createGuard } from './guard.mjs'

const security = {
  'Cache-Control': 'private, no-store',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=2592000',
  'Content-Security-Policy': "default-src 'none'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:",
}

const apiNames = new Set(['login','signup','recover','logout','state','action','password','track','activity','checkout','payment'])
const actions = new Set(['professional','register','book','cancel','accept','complete','rate','read','fee','service','area','payout','document','documentView','documentReview'])
for (const action of ['boardPost','boardClose','boardOffer','boardDecide','boardWithdraw','boardBook','boardPrice','weeklySettings','bookingRules']) actions.add(action)
const pages = new Map([
  ['client', new Set(['reservar','reservas'])],
  ['provider', new Set(['bandeja','agenda','ingresos','perfil','documentos'])],
  ['admin', new Set(['resumen','operacion','revision','personas','configuracion','actividad'])],
])
for (const paths of pages.values()) paths.add('mural')
const pilotOnlyPages = new Set(['perfil','documentos','operacion','revision','actividad'])
const interactions = new Set(['help','notices','checkout','receipt','detail','request','contact','calendar',
  'paymentPending','paymentRejected','paymentRetry',
  'exportWeek','exportOperations','example','switch','login','logout','profile','reset'])
const demoActions = new Set([...actions,'replace','verify','reset'])
actions.add('notificationEmail')
const visitId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function exactFields(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value,field))
}
function validBatch(body) {
  const {source,role,visit,events} = body
  const allowed = pages.get(role)
  if (!exactFields(body,['source','role','visit','events']) || !['demo','pilot'].includes(source) ||
      !allowed || typeof visit !== 'string' || !visitId.test(visit) ||
      !Array.isArray(events) || !events.length || events.length > 12) return false
  return events.every(item => {
    if (!exactFields(item,['kind','event','page']) || !allowed.has(item.page)) return false
    if (source === 'demo' && pilotOnlyPages.has(item.page)) return false
    if (item.kind === 'view') return item.event === 'view'
    if (item.kind === 'interaction') return interactions.has(item.event)
    // Las operaciones del piloto solo se registran al completarse en la base.
    return item.kind === 'action' && source === 'demo' && demoActions.has(item.event)
  })
}
function validFilters(body) {
  const {days,source,query,kind,cursor} = body
  return exactFields(body,['days','source','query','kind','cursor']) &&
    [1,7,30,90].includes(days) && ['all','pilot','demo'].includes(source) &&
    typeof query === 'string' && query.length <= 64 && !/[\u0000-\u001f\u007f]/.test(query) &&
    ['all','view','interaction','action'].includes(kind) &&
    (cursor === null || (Number.isSafeInteger(cursor) && cursor > 0))
}
// El total limita también el tamaño del mapa si un visitante rota su identificador.
function eventBudget() {
  const visits = new Map()
  let expires = 0, total = 0
  return (visit,size) => {
    const now = Date.now()
    if (now >= expires) {
      expires = now + 60000
      total = 0
      visits.clear()
    }
    const count = (visits.get(visit) ?? 0) + size
    if (count > 120 || total + size > 1200) return false
    visits.set(visit,count)
    total += size
    return true
  }
}

const json = (res,status,body) => {
  if (res.writableEnded || res.destroyed || res.headersSent) return
  if ((status===429 || status===503) && !res.hasHeader('Retry-After'))
    res.setHeader('Retry-After',status===429?'60':'15')
  const data = Buffer.from(JSON.stringify(body))
  res.writeHead(status,{...security,'Content-Type':'application/json; charset=utf-8','Content-Length':data.length}).end(data)
}
const fail = (res,status,error) => json(res,status,{error})
function activityFailure(res,result) {
  if (result.data?.code === 'PT400') return fail(res,400,'Solicitud de actividad no válida.')
  if (result.status === 401 || result.data?.code === 'PT401') return fail(res,401,denied)
  if (result.status === 429 || result.data?.code === 'PT429') return fail(res,429,'Espera un minuto y vuelve a intentar.')
  if (result.status === 403 || ['P0001','PT403','42501'].includes(result.data?.code))
    return fail(res,403,'Perfil no autorizado.')
  return fail(res,503,'No fue posible conectar con el registro de actividad.')
}
const cookie = (k,v,age) => '__Host-atempo-' + k + '=' + v + '; Max-Age=' + age + '; Path=/; Secure; HttpOnly; SameSite=Strict'
const tokenPattern = /^[A-Za-z0-9._~-]{1,6400}$/
function validSession(data) {
  return typeof data?.access_token==='string' && tokenPattern.test(data.access_token) &&
    typeof data.refresh_token==='string' && tokenPattern.test(data.refresh_token) &&
    Number.isSafeInteger(data.expires_in) && data.expires_in>0
}
function session(res,user) {
  if (res.writableEnded || res.destroyed || res.headersSent) return
  res.setHeader('Set-Cookie', [
    cookie('access',user?.access_token ?? '',user ? Math.max(1,Math.min(user.expires_in,3600)-60) : 0),
    cookie('refresh',user?.refresh_token ?? '',user ? 604800 : 0),
  ])
}
function cookieValue(req,key) {
  const target='__Host-atempo-'+key+'='
  const value=(req.headers.cookie||'').split(/; */).find(c=>c.startsWith(target))?.slice(target.length)
  return value && tokenPattern.test(value) ? value : ''
}
const denied = 'Tu sesión terminó. Vuelve a ingresar.'
function expired(res) {
  session(res,null)
  return fail(res,401,denied)
}
// Solo detecta el cambio de cuenta entre pestañas. Supabase valida el token y
// PostgreSQL comprueba el rol y el titular en cada consulta o escritura.
function matchesAccount(access,expected) {
  try {
    const claims = JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString('utf8'))
    return claims.sub === expected
  } catch { return false }
}
// Las estructuras admitidas son objetos cortos, fichas y listas de identificadores.
// Acotar la forma antes de reenviar JSON impide trabajo recursivo sin límite.
function boundedShape(data) {
  let fields = 0
  function visit(value, depth) {
    if (!value || typeof value!=='object') return true
    if (depth>5) return false
    for (const field in value) {
      if (++fields>1024 || field.length>80 || !visit(value[field],depth+1)) return false
    }
    return true
  }
  return visit(data,0)
}
async function input(req,limit) {
  let size=0
  const chunks=[]
  for await(const chunk of req.iterator({destroyOnReturn:false})) {
    size+=chunk.length
    if(size>limit) { req.resume(); throw new RangeError() }
    chunks.push(chunk)
  }
  const body = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
  if (size > (body?.type==='document' ? 410000 : body?.type==='professional' ? 98304 : 16384)) throw new RangeError()
  if (!boundedShape(body)) throw new RangeError()
  return body
}

// Un fallo sostenido de un proveedor no debe ocupar todas las conexiones.
// El siguiente intento después de la pausa actúa como sonda, sin reenvíos.
export function dependencyGate(now=Date.now) {
  let failures=0, until=0, testing=false, version=0, pending=0
  return async operation => {
    if (pending>=24 || testing || now()<until) return {ok:false,status:503,data:null}
    pending++
    const startVersion=version
    testing=until>0
    let result
    try {
      result=await operation()
      return result
    } finally {
      pending--
      if (version===startVersion) {
        const failed=!result || result.status>=500
        if (failed && (testing || ++failures>=5)) {
          version++
          until=now()+15000
          failures=0
        } else if (!failed) {
          failures=0
          until=0
        }
        testing=false
      }
    }
  }
}

// Cada solicitud se ejecuta como su usuario. Nunca se utiliza una clave de servicio.
function createApi({url,key,origin,legacyOrigin,request=fetch,signupOpen=false,accessKey}, payments){
  const withinEventBudget = eventBudget()
  const origins=new Set([origin])
  if(legacyOrigin!==undefined) origins.add(legacyOrigin)
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)
     || !/^sb_publishable_[a-zA-Z0-9_-]{12,}$/.test(key)
     || (signupOpen && (typeof accessKey!=='string' || !/^[a-f0-9]{64}$/.test(accessKey)))
     || origin!=='https://sengo-qa.stepsapp.cl'
     || (legacyOrigin!==undefined && legacyOrigin!=='https://atempo-qa.stepsapp.cl'))
    throw Error('Configuración incompleta de Atempo.')
  const gates = {auth:dependencyGate(),access:dependencyGate(),activity:dependencyGate(),agenda:dependencyGate()}
  async function supabase(path,payload,access='',method=payload===undefined?'GET':'POST'){
    const group = path.startsWith('/auth/')?'auth':path.startsWith('/functions/')?'access':
      /\/(atempo_activity|atempo_track)$/.test(path)?'activity':'agenda'
    return gates[group](async()=>{
      const reply=await request(url+path,{
        method,redirect:'error',signal:AbortSignal.timeout(group==='access' ? 20000 : 10000),
        headers:{apikey:key,'Content-Type':'application/json',...(access ? {Authorization:'Bearer '+access} : {}),
          ...(path==='/functions/v1/atempo-access' ? {'X-Sengo-Access-Key':accessKey} : {})},
        body:payload===undefined ? undefined : JSON.stringify(payload)
      })
      const data=await reply.json().catch(()=>null)
      return {ok:reply.ok,status:reply.status,data}
    })
  }
  const renew = token => supabase('/auth/v1/token?grant_type=refresh_token',{refresh_token:token})
  async function revoke(access,refresh) {
    const logout = token => supabase('/auth/v1/logout?scope=local',{},token)
    if (access && (await logout(access)).status!==401) return
    // La cookie corta puede haber vencido. Revocar la sesión que aún se puede renovar.
    if (!refresh) return
    const fresh=await renew(refresh)
    if (fresh.ok && validSession(fresh.data)) await logout(fresh.data.access_token)
  }
  // Límite adicional por instancia para la pasarela de acceso.
  const attempts=new Map()
  const salt=randomBytes(32)
  let nextSweep=0
  function withinLimit(value) {
    const keyId=createHmac('sha256',salt).update(value).digest('base64url')
    const now=Date.now()
    if(now>=nextSweep) {
      nextSweep=now+60000
      for(const [id,r] of attempts) if(now>=r.until) attempts.delete(id)
    }
    let r=attempts.get(keyId)
    if(!r && attempts.size>=2000) return false
    if(!r || now>=r.until) attempts.set(keyId,r={count:0,until:now+60000})
    return ++r.count<=8
  }
  return async(req,res,name)=>{
    if(req.method!=='POST')return fail(res,405,'Usa POST.')
    if(!origins.has(req.headers.origin) || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin'))
      return fail(res,403,'Abre Sengo en su dirección oficial.')
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return fail(res,415,'Se requiere JSON.')
    if (req.headers['content-encoding'] && req.headers['content-encoding']!=='identity')
      return fail(res,415,'Se requiere JSON sin comprimir.')
    const limit = name==='action' ? 410000 : name==='track' || name==='activity' ? 4096 : 16384
    if(Number(req.headers['content-length'])>limit)return fail(res,413,'Solicitud demasiado grande.')
    if(name==='action' && !cookieValue(req,'access') && !cookieValue(req,'refresh'))return fail(res,401,denied)
    let body
    try {body=await input(req,limit)}catch(err){return fail(res,err instanceof RangeError?413:400,'Revisa la solicitud.')}
    if(res.writableEnded || res.destroyed) return
    if(!body||typeof body!=='object'||Array.isArray(body))return fail(res,400,'Revisa la solicitud.')
    if ((name==='state' || name==='logout') && !exactFields(body,[]))
      return fail(res,400,'Revisa la solicitud.')
    if (name === 'track' || name === 'activity') {
      const track = name === 'track'
      if (track && !validBatch(body)) return fail(res,400,'Lote de actividad no válido.')
      const role = req.headers['x-atempo-role']
      let token = ''
      // La demo usa exclusivamente la clave pública aunque se abra desde una sesión activa.
      if (!track || body.source === 'pilot') {
        token = cookieValue(req,'access')
        if (!token) return fail(res,401,denied)
        const account = req.headers['x-atempo-profile']
        if (!account || !matchesAccount(token,account)) return fail(res,409,'Actualiza la página antes de continuar.')
        if (role !== undefined && role !== (track ? body.role : 'admin')) return fail(res,403,'Perfil no autorizado.')
      }
      if (track) {
        const {source,role,visit,events} = body
        if (!withinEventBudget(visit.toLowerCase(),events.length)) return fail(res,429,'Límite de actividad alcanzado.')
        const result = await supabase('/rest/v1/rpc/atempo_track',{
          source_in:source, role_in:role, visit_in:visit, events_in:events,
        },token)
        if (!result.ok) return activityFailure(res,result)
        return json(res,200,{ok:true})
      }
      if (!validFilters(body)) return fail(res,400,'Filtros no válidos.')
      const {days,source,query,kind,cursor} = body
      const result = await supabase('/rest/v1/rpc/atempo_activity',{
        role_in:role ?? null, days_in:days, source_in:source, query_in:query.trim(), kind_in:kind, cursor_in:cursor,
      },token)
      if (!result.ok || !result.data || typeof result.data !== 'object' || Array.isArray(result.data))
        return activityFailure(res,result)
      return json(res,200,result.data)
    }
    let access=cookieValue(req,'access')
    const refresh=cookieValue(req,'refresh')
    if(name==='logout'){
      session(res,null)
      await revoke(access,refresh).catch(()=>null)
      return json(res,200,{ok:true})
    }
    if(name==='login'||name==='signup'||name==='recover'){
      const register = name==='signup'
      const recover = name==='recover'
      if((register || recover) && !signupOpen)return fail(res,403,'El acceso web aún no está habilitado.')
      const validCode = c => typeof c==='string' && /^[a-f0-9]{32}$/.test(c)
      const fields=['email','password']
      if (register || recover || Object.hasOwn(body,'newCode')) fields.push('newCode')
      if (recover) fields.push('recoveryCode')
      if (!exactFields(body,fields) || (Object.hasOwn(body,'newCode') && !validCode(body.newCode)))
        return fail(res,400,'Revisa los datos de acceso.')
      const handle = typeof body.email==='string' ? body.email.trim().toLowerCase() : ''
      const isAlias = /^[a-z][a-z0-9_]{3,23}$/.test(handle)
      const email = isAlias ? handle+'@piloto.atempo.invalid' : handle
      const password=body.password
      if(!validEmail(email) || typeof password!=='string'||!password||password.length>256||password.includes('\0'))
        return fail(res,400,'Revisa tu usuario y contraseña.')
      if(!withinLimit(email))return fail(res,429,'Espera un minuto antes de volver a intentar.')
      if(register || recover){
        const {newCode,recoveryCode} = body
        if (!isAlias || (recover && (!validCode(recoveryCode) || newCode===recoveryCode)))
          return fail(res,400,'Revisa el usuario y el código de recuperación.')
        if(Array.from(password).length<12 || Buffer.byteLength(password)>72)
          return fail(res,400,'Usa al menos 12 caracteres y un máximo de 72 bytes.')
        const provision = await supabase('/functions/v1/atempo-access',{
          mode:name, handle, password, newCode, ...(recover ? {recoveryCode} : {})
        })
        const code = provision.data?.code
        if(provision.status===429)return fail(res,429,'Espera un minuto antes de volver a intentar.')
        if(code==='taken')return fail(res,409,'Elige otro usuario. Si ya tienes cuenta, inicia sesión.')
        if(code==='weak')return fail(res,400,'Elige una contraseña distinta y más segura.')
        if(code==='mismatch'||code==='invalid')return fail(res,400,'Revisa el usuario y el código de recuperación.')
        if(code==='incomplete')return fail(res,503,'Tu cuenta quedó sin respaldo. Guarda el código y contacta al equipo antes de continuar.')
        if(!provision.ok || code !== (register?'created':'recovered'))
          return fail(res,503,'No pudimos confirmar la operación. Conserva tus códigos y prueba iniciar sesión antes de reintentar.')
        if(recover){
          session(res,null)
          return json(res,200,{ok:true})
        }
      }
      const result=await supabase('/auth/v1/token?grant_type=password',{email,password})
      if(!result.ok || !validSession(result.data)){
        if(register)return json(res,200,{loginRequired:true})
        if(result.status===429)return fail(res,429,'Demasiados intentos. Prueba de nuevo más tarde.')
        if(result.ok || result.status>=500)return fail(res,503,'No fue posible conectar con el servicio de cuentas.')
        return fail(res,400,'Revisa tu usuario y contraseña.')
      }
      session(res,result.data)
      return json(res,200,{ok:true})
    }
    if(!access&&!refresh)return fail(res,401,denied)
    const expected = req.headers['x-atempo-profile']
    const role = req.headers['x-atempo-role']
    const hosted = name==='checkout'||name==='payment'
    if(hosted && !payments)return fail(res,404,'Checkout Pro de prueba no está configurado.')
    if(hosted && (!expected || (role && role!=='client') || typeof body.requestId!=='string' ||
        !visitId.test(body.requestId) || !exactFields(body,['requestId','date','time','serviceId','areaId','price',
          ...(name==='payment' ? ['orderId','proof'] : [])])))return fail(res,400,'Datos de la orden no válidos.')
    if(hosted && !withinLimit(name+':'+expected))return fail(res,429,'Espera un minuto antes de volver a intentarlo.')
    if(role!==undefined && (!expected || !['client','provider','admin'].includes(role)))
      return fail(res,400,'Revisa el perfil seleccionado.')
    // Solo se pide un rol. La base comprueba la sesión y determina el perfil
    // propio que corresponde al titular, incluso si se llama directo a la RPC.
    const book=(payload,requestId)=>supabase('/rest/v1/rpc/atempo_book_once',{
      request_id:requestId,role_in:role??null,payload
    },access)
    const once=name==='action' && body.type==='book' && Object.hasOwn(body,'requestId')
    if(once && (!expected || typeof body.requestId!=='string' || !visitId.test(body.requestId)))
      return fail(res,400,'Identificador de solicitud no válido.')
    const call=()=>once ? book({...body,requestId:undefined},body.requestId) : role
      ?supabase('/rest/v1/rpc/atempo_as',{role_in:role,payload:name==='action'?body:null},access)
      :name==='action'
        ?supabase('/rest/v1/rpc/atempo_act',{payload:body},access)
        :supabase('/rest/v1/rpc/atempo_state',{},access)
    if(name==='password'){
      // La clave la elige el administrador desde su sesión autenticada de QA.
      if(!access || !req.headers['x-atempo-profile'])return fail(res,401,denied)
      if(!exactFields(body,['password']) && !(exactFields(body,['password','email']) && validEmail(body.email)))
        return fail(res,400,'Revisa los datos de acceso.')
      const next=body.password
      if(typeof next!=='string' || Array.from(next).length<14 || Buffer.byteLength(next)>72 || next.includes('\0'))
        return fail(res,400,'Usa una clave de 14 caracteres o más y hasta 72 bytes.')
      const identity=await call()
      if(identity.data?.code==='PT401')return expired(res)
      if(identity.status===429 || identity.data?.code==='PT429')return fail(res,429,'Vuelve a intentarlo en un minuto.')
      if(identity.data?.code==='P0001')return fail(res,403,'Perfil no autorizado.')
      if(!identity.ok)return fail(res,identity.status===401 ? 401 : 503,'Actualiza la página e inténtalo otra vez.')
      const actor=identity.data?.actorId
      const id=identity.data?.accountId ?? actor
      if(id!==expected || !identity.data?.users?.some(u=>u.id===actor && u.role==='admin'))
        return fail(res,403,'Solo puede cambiarla el titular de la cuenta administrativa.')
      if(!withinLimit('clave:'+id))return fail(res,429,'Vuelve a intentar en un minuto.')
      const changed=await supabase('/auth/v1/user',{password:next},access,'PUT')
      if(!changed.ok||changed.data?.id!==id)return fail(res,400,'No pudimos guardar la clave. Usa una diferente o vuelve a ingresar.')
      return json(res,200,{ok:true})
    }
    if(name==='action' && (!actions.has(body.type)||Object.hasOwn(body,'actorId')))return fail(res,400,'Acción no permitida.')
    if(name==='action' && body.type==='notificationEmail' && (!expected || !exactFields(body,['type','contactEmail'])))
      return fail(res,400,'Revisa el perfil y el correo de contacto.')
    if(name==='action' && (body.type==='notificationEmail'||body.type==='register'&&Object.hasOwn(body,'contactEmail'))){
      const email=body.contactEmail
      const removing = body.type === 'notificationEmail' && email === ''
      if(!removing && !validEmail(email))
        return fail(res,400,'Revisa el correo de contacto.')
    }
    function checkProfile() {
      // Detecta un cambio de cuenta entre pestañas antes de enviar la acción.
      // La autorización real siempre la hace PostgreSQL mediante auth.uid().
      if (!expected) return true
      return matchesAccount(access,expected)
    }
    const switched = () => fail(res,409,'Cambiaste de cuenta. Actualiza la página antes de continuar.')
    if (access && !checkProfile()) return switched()
    let result=access?await call():{status:401}
    // Una sesión revocada o caducada en PostgreSQL ya no admite renovación.
    if(result.data?.code==='PT401')return expired(res)
    if(result.status===401 && refresh) {
      const fresh=await renew(refresh)
      if(fresh.status===429)return fail(res,429,'Vuelve a intentarlo en un minuto.')
      if(fresh.status>=500 || (fresh.ok && !validSession(fresh.data)))
        return fail(res,503,'No pudimos renovar la sesión. Reintenta.')
      if(fresh.ok){
        session(res,fresh.data)
        access=fresh.data.access_token
        if (!checkProfile()) return switched()
        result=await call()
      }
    }
    if(result.status===401 || result.data?.code==='PT401')return expired(res)
    if(!result.ok||!result.data){
      if(result.status===429 || result.data?.code==='PT429')return fail(res,429,'Espera un minuto y vuelve a intentar.')
      if(result.data?.code==='PT400')return fail(res,400,'Revisa los datos ingresados.')
      if(result.data?.code==='PT403')return fail(res,403,'Este perfil no tiene permiso para continuar.')
      if(result.data?.code==='P0001')return fail(res,409,publicConflict(result.data.message))
      return fail(res,503,'No pudimos sincronizar tu cuenta. Reintenta en unos instantes.')
    }
    if(hosted){
      try {
        const payment=await payments({phase:name,state:result.data,body,book})
        return payment.error ? fail(res,payment.status,payment.error) : json(res,200,payment.data)
      } catch { return fail(res,503,'No pudimos verificar el pago de prueba en Mercado Pago. Inténtalo más tarde.') }
    }
    if(name==='state'&&result.data.actorId===null){
      const user=await supabase('/auth/v1/user',undefined,access)
      if(!user.ok||!user.data?.email)return fail(res,401,denied)
      return json(res,200,{actorId:null,email:user.data.email})
    }
    return json(res,200,result.data)
  }
}

export function createPreview(config) {
  const file=path=>readFileSync(new URL('../dist/'+path,import.meta.url))
  const html=file('Atempo.html')
  const policy=html.toString().match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1]
  if(!policy?.includes("script-src 'sha256-")||!policy.includes("default-src 'none'"))throw Error('Demo sin política de contenido.')
  const demo=[html,'text/html; charset=utf-8',policy+"; frame-ancestors 'none'"]
  const files=new Map([['/demo',demo],['/demo/',demo],['/',demo]])
  const payments=config?checkoutPro({origin:config.origin,...config.mercadoPago}):null
  const api=config?createApi(config,payments):null
  if(api){
    // La copia descargable sigue aislada. Solo la demo servida junto a la API
    // permite informes hacia su propio origen, sin modificar el script firmado.
    const marker = '<meta name="sengo-activity" content="enabled">'
    const webPolicy = policy+"; connect-src 'self'"
    const webHtml = html.toString('utf8').replace(policy,webPolicy).replace('<head>','<head>'+marker)
    const webDemo = [Buffer.from(webHtml),'text/html; charset=utf-8',webPolicy+"; frame-ancestors 'none'"]
    files.set('/demo',webDemo)
    files.set('/demo/',webDemo)
    for(const [path,name,mime] of [
      ['/','index.html','text/html; charset=utf-8'],['/main.js','pilot.js','text/javascript; charset=utf-8'],
      ['/main.css','pilot.css','text/css; charset=utf-8'],['/geist.woff2','geist.woff2','font/woff2'],['/mark.svg','mark.svg','image/svg+xml']
    ]) {
      let data = file(name)
      if(path==='/') {
        const signup = config.signupOpen ? '<meta name="atempo-signup" content="open">' : ''
        const pay = payments ? '<meta name="sengo-checkout-pro" content="test">' : ''
        data = Buffer.from(data.toString('utf8').replace('<head>','<head>'+marker+signup+pay))
      }
      files.set(path,[data,mime])
    }
  }
  const guard=createGuard({ipSource:config?.ipSource})
  return createServer({requestTimeout:15000,headersTimeout:10000,keepAliveTimeout:5000,
    connectionsCheckingInterval:2000,maxHeaderSize:16384},async(req,res)=>{
    const path=req.url.split('?',1)[0]
    const route = api && path.startsWith('/pilot/') && apiNames.has(path.slice(7)) ? path.slice(7) : ''
    if(!guard.enter(req,res,route || (files.has(path)||path==='/sesion-anterior'?'static':'unknown'))) return
    if(req.url.length>2048)return fail(res,414,'Dirección demasiado larga.')
    if(route){
      try {return await api(req,res,route)}
      catch {if(!res.headersSent)return fail(res,503,'No pudimos conectar con Sengo. Inténtalo nuevamente.')}
      return
    }
    const legacy=config?.legacyOrigin && 'https://'+req.headers.host?.toLowerCase()===config.legacyOrigin
    // Permite terminar una sesión iniciada antes de la migración. La API valida las cookies.
    const resume=legacy && path==='/sesion-anterior' && (cookieValue(req,'access')||cookieValue(req,'refresh'))
    if(!resume && !files.has(path))return res.writeHead(404,security).end()
    if(!['GET','HEAD'].includes(req.method))return res.writeHead(405,{...security,Allow:'GET, HEAD'}).end()
    // Un enlace guardado siempre lleva a Sengo, incluso si quedan cookies antiguas.
    // Se omite la consulta y el navegador conserva el fragmento de registro o recuperación.
    if(legacy && ['/','/demo','/demo/'].includes(path))
      return res.writeHead(302,{...security,Location:config.origin+path}).end()
    const [data,mime,csp]=files.get(resume ? '/' : path)
    res.writeHead(200,{...security,...(csp?{'Content-Security-Policy':csp}:{}),'Content-Type':mime,'Content-Length':data.length})
    res.end(req.method==='HEAD'?undefined:data)
  })
}

if(import.meta.main ?? (process.argv[1] === fileURLToPath(import.meta.url))){
  const port=Number(process.env.PORT??8080)
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT inválido.')
  const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key,ATEMPO_ORIGIN:origin,ATEMPO_LEGACY_ORIGIN:legacyOrigin}=process.env
  const signupOpen = process.env.ATEMPO_SIGNUP === 'open'
  const accessKey = process.env.ATEMPO_ACCESS_KEY
  const mercadoPago={token:process.env.MP_TEST_ACCESS_TOKEN,payerEmail:process.env.MP_TEST_PAYER_EMAIL}
  const ipSource=process.env.ATEMPO_IP_SOURCE ?? (process.env.K_SERVICE ? 'platform' : 'socket')
  const configured = url || key || origin || legacyOrigin || signupOpen || accessKey || mercadoPago.token || mercadoPago.payerEmail
  const server=createPreview(configured ? {url,key,origin,legacyOrigin,signupOpen,accessKey,mercadoPago,ipSource} : undefined)
  process.once('SIGTERM',()=>server.close())
  process.once('SIGINT',()=>server.close())
  server.listen(port,'0.0.0.0',()=>console.log('Atempo listo en el puerto '+port))
}

function validEmail(email) {
  if (typeof email !== 'string' || email.length > 254 || /\s/.test(email) || /[\u0000-\u001f\u007f<>]/.test(email)) return false
  const parts = email.split('@')
  if (parts.length !== 2 || !parts[0]) return false
  const labels = parts[1].split('.')
  return labels.length > 1 && labels.every(label => /^[\p{L}\p{N}][\p{L}\p{N}-]{0,62}$/u.test(label) && !label.endsWith('-'))
}

// Solo se muestran las reglas conocidas. P0001 también puede contener errores internos.
function publicConflict(message) {
  if (businessMessages.has(message) || (typeof message==='string' &&
      /^Elige un horario futuro con al menos \d{1,5} minutos de anticipación\.$/.test(message))) return message
  return 'No pudimos completar la operación. Actualiza la agenda y revisa los datos.'
}
const businessMessages = new Set([
  'El límite de aviso debe estar entre 0 y 99 %.',
  'El plazo de cancelación de esta reserva ya venció.',
  'Ingresa tres plazos enteros en minutos.',
  'Los plazos deben ser de 0 a 10080 minutos.',
  'La reserva ya se liquidó.',
  'Elige un día de la semana y una hora entera de 0 a 23.',
  'Usa un monto entero entre $1 y $9.999.999.',
  'Revisa el título y la descripción. Evita incluir teléfonos, correos y enlaces.',
  'Elige una comuna activa de tu ficha verificada.',
  'Cierra uno de tus cinco avisos antes de publicar otro.',
  'El servicio ya está disponible en el catálogo.',
  'El aviso o la oferta no está disponible.',
  'Revisa la tarjeta y el monto de la oferta.',
  'Esta oferta ya tiene una reserva. Revisa Mis reservas.',
  'El aviso está cerrado.',
  'Esta oferta ya está cerrada.',
  'Revisa el día y la hora de la oferta.',
  'Ya tienes diez ofertas en curso.',
  'Ya tienes una oferta en curso para este aviso.',
  'Revisa la tarifa mínima del mural.',
  'Esta oferta ya fue respondida o la respuesta no es válida.',
  'Solo puedes pagar una oferta aceptada.',
  'Elige una hora futura dentro de los próximos 90 días.',
  'Esta hora ya no está disponible.',
  'El aviso ya existe o el horario acaba de ocuparse.',
  'Revisa los datos del mural.',
  'Los avisos del mural se administran por separado.',
  'Esta solicitud ya fue utilizada. Revisa Mis reservas.',
  'Solicitud inválida.',
  'Tu cuenta ya está aprobada.',
  'Ya tienes una revisión en curso.',
  'Alcanzaste el máximo de reenvíos diarios.',
  'Confirma que la muestra es ficticia.',
  'Se requiere una imagen JPEG de prueba.',
  'Formato de imagen incorrecto.',
  'Imagen no válida.',
  'Esta revisión ya no está disponible.',
  'Vuelve a abrir el documento para revisarlo.',
  'Decisión no válida.',
  'Indica el motivo en una línea de 8 a 320 caracteres.',
  'El prestador ya no está pendiente.',
  'Operación no autorizada.',
  'Identificador inválido.',
  'Usa la bandeja de revisión documental.',
  'Perfil no autorizado para esta cuenta.',
  'Perfil no válido.',
  'Inicia sesión para continuar.',
  'Inicia sesión para editar tu perfil.',
  'Solo los prestadores pueden editar su ficha.',
  'Revisa el formato y el tamaño de la ficha.',
  'Revisa los campos del perfil profesional.',
  'Escribe un título de 3 a 80 caracteres.',
  'Escribe una presentación de 20 a 600 caracteres, sin etiquetas.',
  'Los años de experiencia deben ser un número entero entre 0 y 70.',
  'Elige un horario válido entre las 08:00 y las 20:00.',
  'Indica los días, servicios y comunas de tu ficha.',
  'Elige al menos un día, un servicio y una comuna.',
  'Revisa los días seleccionados y evita repetirlos.',
  'Elige servicios disponibles sin repetirlos.',
  'Elige comunas disponibles sin repetirlas.',
  'La foto supera el tamaño permitido.',
  'La foto debe estar en formato JPEG.',
  'La foto está dañada. Selecciona otra.',
  'No pudimos leer la foto JPEG. Selecciona otra.',
  'Solicitud no válida.',
  'Completa tu perfil primero.',
  'Ingresa un nombre válido de 2 a 80 caracteres.',
  'Esta cuenta ya tiene perfil.',
  'Se requiere una cuenta con correo.',
  'Revisa tu nombre y tipo de cuenta.',
  'Revisa tu fecha de nacimiento.',
  'Debes tener al menos 18 años para ser prestador.',
  'Ingresa un teléfono chileno de 9 dígitos.',
  'Revisa la fecha de la reserva.',
  'Elige un bloque de 08:00 a 19:00 dentro de los próximos 90 días.',
  'La hora elegida ya pasó.',
  'Elige una tarjeta de prueba.',
  'Este servicio ya no está disponible.',
  'Cambió el precio. Vuelve a revisar el total.',
  'Esta comuna ya no está disponible.',
  'Ya no hay prestadores disponibles para ese servicio, comuna y hora.',
  'La reserva ya no está disponible.',
  'Esta solicitud ya no está disponible.',
  'Esta solicitud ya no está disponible en tu agenda.',
  'Otro prestador ya aceptó esta solicitud.',
  'Esta reserva ya no se puede cancelar.',
  'Solo el prestador asignado puede finalizar una reserva confirmada.',
  'Podrás completar el servicio al terminar el bloque reservado.',
  'Esta reserva no admite otra evaluación.',
  'Selecciona entre 1 y 5 estrellas y escribe hasta 500 caracteres.',
  'Tu cuenta no tiene permiso para esta acción.',
  'Falta la lista de servicios.',
  'Revisa los pagos pendientes de un solo prestador y una misma semana.',
  'Usa una comisión entera entre 0 y 100.',
  'Elige un estado.',
  'Usa un precio entre $1 y $9.999.999.',
  'No encontramos el servicio.',
  'No encontramos la comuna.',
  'Acción no disponible.',
  'Ya tienes otro servicio a esa hora.',
  'Ya existe este registro.',
  'Revisa los datos ingresados.',
])
