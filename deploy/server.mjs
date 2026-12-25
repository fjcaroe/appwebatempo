import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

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

const apiNames = new Set(['login','signup','recover','logout','state','action','password'])
const actions = new Set(['professional','register','book','cancel','accept','complete','rate','read','fee','service','area','payout','document','documentView','documentReview'])
const json = (res,status,body) => {
  const data = Buffer.from(JSON.stringify(body))
  res.writeHead(status,{...security,'Content-Type':'application/json; charset=utf-8','Content-Length':data.length}).end(data)
}
const fail = (res,status,error) => json(res,status,{error})
const cookie = (k,v,age) => '__Host-atempo-' + k + '=' + v + '; Max-Age=' + age + '; Path=/; Secure; HttpOnly; SameSite=Strict'
function session(res,user) {
  res.setHeader('Set-Cookie', [
    cookie('access',user?.access_token ?? '',user ? Math.max(1,Number(user.expires_in || 3600)-60) : 0),
    cookie('refresh',user?.refresh_token ?? '',user ? 604800 : 0),
  ])
}
function cookieValue(req,key) {
  const target='__Host-atempo-'+key+'='
  const value=(req.headers.cookie||'').split(/; */).find(c=>c.startsWith(target))?.slice(target.length)
  return value && /^[A-Za-z0-9._~-]{1,6400}$/.test(value) ? value : ''
}
const denied = 'Tu sesión terminó. Vuelve a ingresar.'
async function input(req,limit) {
  let size=0
  const chunks=[]
  for await(const chunk of req) {
    size+=chunk.length
    if(size>limit) throw new RangeError()
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (size > (body?.type==='document' ? 410000 : body?.type==='professional' ? 98304 : 16384)) throw new RangeError()
  return body
}

// Cada solicitud se ejecuta como su usuario. Nunca se utiliza una clave de servicio.
function createApi({url,key,origin,legacyOrigin,request=fetch,signupOpen=false}){
  const origins=new Set([origin])
  if(legacyOrigin!==undefined) origins.add(legacyOrigin)
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)
     || !/^sb_publishable_[a-zA-Z0-9_-]{12,}$/.test(key)
     || legacyOrigin===origin
     || [...origins].some(value=>!/^https:\/\/[a-z0-9.-]+$/.test(value)))
    throw Error('Configuración incompleta de Atempo.')
  async function supabase(path,payload,access='',method=payload===undefined?'GET':'POST'){
    const reply=await request(url+path,{
      method,redirect:'error',signal:AbortSignal.timeout(path.startsWith('/functions/') ? 20000 : 10000),
      headers:{apikey:key,'Content-Type':'application/json',...(access ? {Authorization:'Bearer '+access} : {})},
      body:payload===undefined ? undefined : JSON.stringify(payload)
    })
    const data=await reply.json().catch(()=>null)
    return {ok:reply.ok,status:reply.status,data}
  }
  // Límite adicional por instancia para la pasarela de acceso.
  const attempts=new Map()
  function withinLimit(email) {
    const now=Date.now()
    if(attempts.size>2000) {
      for(const [id,r] of attempts) if(now>=r.until) attempts.delete(id)
      if(attempts.size>2000 && !attempts.has(email)) return false
    }
    let r=attempts.get(email)
    if(!r || now>=r.until) attempts.set(email,r={count:0,until:now+60000})
    return ++r.count<=8
  }
  return async(req,res,name)=>{
    if(req.method!=='POST')return fail(res,405,'Usa POST.')
    if(!origins.has(req.headers.origin) || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin'))
      return fail(res,403,'Abre Sengo en su dirección oficial.')
    if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return fail(res,415,'Se requiere JSON.')
    const limit = name==='action' ? 410000 : 16384
    if(Number(req.headers['content-length'])>limit)return fail(res,413,'Solicitud demasiado grande.')
    let body
    try {body=await input(req,limit)}catch(err){return fail(res,err instanceof RangeError?413:400,'Revisa la solicitud.')}
    if(!body||typeof body!=='object'||Array.isArray(body))return fail(res,400,'Revisa la solicitud.')
    let access=cookieValue(req,'access')
    const refresh=cookieValue(req,'refresh')
    if(name==='logout'){
      session(res,null)
      if(access)await supabase('/auth/v1/logout?scope=local',{},access).catch(()=>null)
      return json(res,200,{ok:true})
    }
    if(name==='login'||name==='signup'||name==='recover'){
      const register = name==='signup'
      const recover = name==='recover'
      if((register || recover) && !signupOpen)return fail(res,403,'El acceso web aún no está habilitado.')
      const handle = typeof body.email==='string' ? body.email.trim().toLowerCase() : ''
      const isAlias = /^[a-z][a-z0-9_]{3,23}$/.test(handle)
      const email = isAlias ? handle+'@piloto.atempo.invalid' : handle
      const password=body.password
      if(email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password!=='string'||!password||password.length>256)
        return fail(res,400,'Revisa tu usuario y contraseña.')
      if(!withinLimit(email))return fail(res,429,'Espera un minuto antes de volver a intentar.')
      if(register || recover){
        const {newCode,recoveryCode} = body
        const valid = c => typeof c==='string' && /^[a-f0-9]{32}$/.test(c)
        if (!isAlias || !valid(newCode) || (recover && (!valid(recoveryCode) || newCode===recoveryCode)))
          return fail(res,400,'Revisa el usuario y el código de recuperación.')
        if(Array.from(password).length<12 || Buffer.byteLength(password)>72 || password.includes('\0'))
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
      if(!result.ok || !result.data?.access_token || !result.data?.refresh_token){
        if(register)return json(res,200,{loginRequired:true})
        if(result.status===429)return fail(res,429,'Demasiados intentos. Prueba de nuevo más tarde.')
        if(result.status>=500)return fail(res,503,'No fue posible conectar con el servicio de cuentas.')
        return fail(res,400,'Revisa tu usuario y contraseña.')
      }
      session(res,result.data)
      return json(res,200,{ok:true})
    }
    if(!access&&!refresh)return fail(res,401,denied)
    if(name==='password'){
      // La clave la elige el administrador desde su sesión autenticada de QA.
      if(!access || !req.headers['x-atempo-profile'])return fail(res,401,denied)
      const next=body.password
      if(typeof next!=='string' || Array.from(next).length<14 || Buffer.byteLength(next)>72 || next.includes('\0'))
        return fail(res,400,'Usa una clave de 14 caracteres o más y hasta 72 bytes.')
      const identity=await supabase('/rest/v1/rpc/atempo_state',{},access)
      if(!identity.ok)return fail(res,identity.status===401 ? 401 : 503,'Actualiza la página e inténtalo otra vez.')
      const id=identity.data?.actorId
      if(id!==req.headers['x-atempo-profile'] || !identity.data?.users?.some(u=>u.id===id && u.role==='admin'))
        return fail(res,403,'Solo puede cambiarla el titular de la cuenta administrativa.')
      if(!withinLimit('clave:'+id))return fail(res,429,'Vuelve a intentar en un minuto.')
      const changed=await supabase('/auth/v1/user',{password:next},access,'PUT')
      if(!changed.ok||changed.data?.id!==id)return fail(res,400,'No pudimos guardar la clave. Usa una diferente o vuelve a ingresar.')
      return json(res,200,{ok:true})
    }
    if(name==='action' && (!actions.has(body.type)||Object.hasOwn(body,'actorId')))return fail(res,400,'Acción no permitida.')
    const expected = req.headers['x-atempo-profile']
    function checkProfile() {
      // Detecta un cambio de cuenta entre pestañas antes de enviar la acción.
      // La autorización real siempre la hace PostgreSQL mediante auth.uid().
      if (name !== 'action' || !expected) return true
      try {
        const claims = JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString('utf8'))
        return claims.sub === expected
      } catch { return false }
    }
    const switched = () => fail(res,409,'Cambiaste de cuenta. Actualiza la página antes de continuar.')
    if (access && !checkProfile()) return switched()
    const call=()=>name==='state'
      ?supabase('/rest/v1/rpc/atempo_state',{},access)
      :supabase('/rest/v1/rpc/atempo_act',{payload:body},access)
    let result=access?await call():{status:401}
    if(result.status===401 && refresh) {
      const fresh=await supabase('/auth/v1/token?grant_type=refresh_token',{refresh_token:refresh})
      if(fresh.status>=500 || fresh.status===429)return fail(res,503,'No pudimos renovar la sesión. Reintenta.')
      if(fresh.ok && fresh.data?.access_token && fresh.data?.refresh_token){
        session(res,fresh.data)
        access=fresh.data.access_token
        if (!checkProfile()) return switched()
        result=await call()
      }
    }
    if(result.status===401){session(res,null);return fail(res,401,denied)}
    if(!result.ok||!result.data){
      if(result.data?.code==='P0001')return fail(res,409,String(result.data.message).slice(0,240))
      return fail(res,503,'No pudimos sincronizar tu cuenta. Reintenta en unos instantes.')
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
  const api=config?createApi(config):null
  if(api){
    for(const [path,name,mime] of [
      ['/','index.html','text/html; charset=utf-8'],['/main.js','pilot.js','text/javascript; charset=utf-8'],
      ['/main.css','pilot.css','text/css; charset=utf-8'],['/geist.woff2','geist.woff2','font/woff2'],['/mark.svg','mark.svg','image/svg+xml']
    ]) {
      let data = file(name)
      if(path==='/' && config.signupOpen) {
        data = Buffer.from(data.toString('utf8').replace('<head>','<head><meta name="atempo-signup" content="open">'))
      }
      files.set(path,[data,mime])
    }
  }
  return createServer({requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
    const path=req.url.split('?',1)[0]
    if(api && path.startsWith('/pilot/') && apiNames.has(path.slice(7))){
      try {return await api(req,res,path.slice(7))}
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
  const server=createPreview(url||key||origin||legacyOrigin?{url,key,origin,legacyOrigin,signupOpen}:undefined)
  process.once('SIGTERM',()=>server.close())
  process.once('SIGINT',()=>server.close())
  server.listen(port,'0.0.0.0',()=>console.log('Atempo listo en el puerto '+port))
}
