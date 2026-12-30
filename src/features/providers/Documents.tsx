import { useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Clock3, FileCheck2, FileImage, LockKeyhole, ShieldCheck, Upload } from 'lucide-react'
import { Avatar, Modal } from '../../shared/ui/ui'
import type { ReviewDocument } from '../../domain/types'
import type { ScreenProps } from '../../shared/ScreenProps'
import './documents.css'

const stamp = (value:string) => new Date(value).toLocaleString('es-CL', {
  timeZone:'America/Santiago', dateStyle:'medium',timeStyle:'short',
})
const names = {pending:'Pendiente',approved:'Aprobada',rejected:'Con observaciones'}
const reminder = 'Solo pruebas. No subas una cédula real ni datos personales.'

// Se envían los píxeles recodificados. Nunca se carga el archivo original al servidor.
async function prepare(file?: File) {
  if(file && (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>5242880))
    throw Error('Admite JPG, PNG o WebP de hasta 5 MB.')
  const pic = file ? await createImageBitmap(file) : null
  try {
    if(pic && (pic.width<240 || pic.height<140 || pic.width*pic.height>24000000))
      throw Error('Prueba con una imagen más clara y de hasta 24 megapíxeles.')
    const canvas=document.createElement('canvas')
    const scale=pic ? Math.min(1,1280/Math.max(pic.width,pic.height)) : 1
    canvas.width=pic ? Math.round(pic.width*scale) : 960
    canvas.height=pic ? Math.round(pic.height*scale) : 550
    const ctx=canvas.getContext('2d')
    if(!ctx)throw Error('No pudimos abrir la imagen.')
    ctx.fillStyle='#edf5ef'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    if(pic)ctx.drawImage(pic,0,0,canvas.width,canvas.height)
    else {
      ctx.fillStyle='#105440'
      ctx.font='bold 32px sans-serif'
      ctx.fillText('Sengo  /  Muestra de verificación',50,78)
      ctx.fillStyle='#c7dfd2'
      ctx.fillRect(50,125,230,275)
      ctx.fillStyle='#69937f'
      ctx.beginPath()
      ctx.arc(165,218,55,0,Math.PI*2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(165,388,98,Math.PI,2*Math.PI)
      ctx.fill()
      ctx.fillStyle='#173f33'
      ctx.font='bold 44px sans-serif'
      ctx.fillText('Persona de prueba',320,209)
      ctx.font='29px sans-serif'
      ctx.fillText('Sin validez oficial',320,280)
      ctx.fillText('Documento ficticio · Sengo QA',320,340)
      ctx.fillStyle='#ed792c'
      ctx.fillRect(50,445,860,6)
    }
    const h=Math.max(24,Math.round(canvas.height*.095))
    ctx.fillStyle='rgba(9,55,41,.9)'
    ctx.fillRect(0,canvas.height-h,canvas.width,h)
    ctx.fillStyle='#fff'
    ctx.font='bold '+Math.round(h*.48)+'px sans-serif'
    ctx.fillText('SENGO QA  /  MUESTRA SIN VALIDEZ',h*.4,canvas.height-h*.33,canvas.width-h*.8)
    for (const quality of [.85,.7,.55,.4]) {
      const preview=canvas.toDataURL('image/jpeg',quality)
      if (preview.startsWith('data:image/jpeg;base64,') && preview.length<400000)return preview
    }
    throw Error('Prueba con una imagen más pequeña.')
  } finally { pic?.close() }
}

function Provider({state,actor,busy,run,go}:ScreenProps) {
  const item=state.documents?.find(d=>d.userId===actor.id)
  const [image,setImage]=useState('')
  const [working,setWorking]=useState(false)
  const [error,setError]=useState('')
  const file=useRef<HTMLInputElement>(null)
  async function load(value?:File){
    setWorking(true); setError(''); setImage('')
    try {setImage(await prepare(value))}
    catch(e){setError(e instanceof Error && e.name==='Error'?e.message:'No se pudo procesar la imagen.')}
    finally {setWorking(false)}
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!image||working||busy)return
    if(await run({type:'document',image,sample:true},'Muestra enviada a revisión.'))setImage('')
    else setError('No pudimos enviar la muestra. Revisa tu conexión y vuelve a intentar.')
  }
  return <section className="doc-page">
    <p className="doc-kicker">Cuenta de prestador</p>
    <h1>Verificación de identidad</h1>
    <p>En esta prueba, el equipo revisa una imagen ficticia antes de habilitar tu agenda.</p>
    <div className="doc-layout">
      <article className="doc-panel">
        {actor.verified ? <>
          <ShieldCheck size={35}/><h2>Cuenta habilitada</h2>
          <p>Tu disponibilidad depende de los servicios, comunas y horarios que indiques en tu perfil.</p>
          <button className="btn primary" onClick={()=>go('perfil')}>Revisar disponibilidad <ArrowRight size={16}/></button>
        </> : item?.status==='pending' ? <>
          <Clock3 size={32}/><h2>En revisión</h2><p>Recibimos tu muestra el {stamp(item.submittedAt)}. Aquí verás la decisión del equipo.</p>
          <button className="btn" onClick={()=>go('perfil')}>Completar perfil</button>
        </> : <>
          {item?.status==='rejected'&&<div className="doc-warning"><b>Necesitamos otra muestra</b><p>{item.reason}</p></div>}
          <h2>Anverso de cédula de prueba</h2>
          <p className="doc-warning">{reminder}</p>
          <form onSubmit={submit}>
            {image ? <div className="doc-photo"><img src={image} alt="Vista previa de la muestra" /></div>
              : <div className="doc-placeholder"><FileImage size={38}/><strong>Usa una imagen de ejemplo</strong><small>JPG, PNG o WebP · Hasta 5 MB</small></div>}
            <div className="doc-tools">
              <button className="btn" type="button" disabled={busy||working} onClick={()=>void load()}><FileCheck2 size={17}/>Usar muestra ficticia</button>
              <button className="btn" type="button" disabled={busy||working} onClick={()=>file.current?.click()}><Upload size={16}/>{image?'Cambiar imagen':'Subir imagen'}</button>
              <input ref={file} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
                const image=e.target.files?.[0]
                if(image)void load(image)
                e.target.value=''
              }}/>
            </div>
            {image && <label className="doc-check"><input required type="checkbox" />Confirmo que la imagen contiene solo datos ficticios.</label>}
            {error&&<p className="doc-warning" role="alert">{error}</p>}
            <button type="submit" className="btn primary" disabled={!image||working||busy}>{working?'Preparando…':'Enviar a revisión'} <ArrowRight size={16}/></button>
          </form>
        </>}
      </article>
      <aside className="doc-panel doc-note">
        <LockKeyhole size={24}/><h2>Cómo se revisa</h2>
        <p>La imagen se guarda de forma privada. Solo administración puede consultarla durante la revisión.</p>
        <p>Al aprobar o pedir una corrección se elimina la imagen de la ficha y se conserva el registro de la decisión.</p>
        <p>La aprobación del piloto no acredita identidad ante terceros.</p>
        {item?.reviewedAt&&<small>Última revisión · {stamp(item.reviewedAt)}</small>}
      </aside>
    </div>
  </section>
}

function Desk({state,busy,run}:ScreenProps){
  const [filter,setFilter]=useState('pending')
  const [search,setSearch]=useState('')
  const [opened,setOpened]=useState<{id:string;image:string}>()
  const [error,setError]=useState('')
  const [reason,setReason]=useState('')
  const [reject,setReject]=useState(false)
  const [readable,setReadable]=useState(false)
  const all=state.documents??[]
  const provider=(d:ReviewDocument)=>state.users.find(u=>u.id===d.userId)
  const list=all.filter(d=>(filter==='all'||d.status===filter)&&provider(d)?.name.toLowerCase().includes(search.trim().toLowerCase()))
  const active=opened && all.find(d=>d.id===opened.id && d.status==='pending')
  async function open(id:string){
    setError('');setReject(false);setReason('');setReadable(false)
    const response=await run({type:'documentView',id})
    if(response?.image)setOpened({id,image:response.image})
  }
  async function resolve(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(!active||busy)return
    if(reject && reason.trim().length<8){setError('Explica la corrección en al menos 8 caracteres.');return}
    if(await run({type:'documentReview',id:active.id,decision:reject?'rejected':'approved',reason:reject?reason.trim():''},
      reject?'Se solicitaron correcciones.':'Prestador habilitado.'))setOpened(undefined)
    else setError('No se pudo guardar la revisión. Vuelve a abrir la solicitud.')
  }
  return <section className="doc-page">
    <p className="doc-kicker">Administración · Identidad</p><h1>Revisión documental</h1>
    <p>Último envío por prestador. Las imágenes están disponibles únicamente mientras se revisan.</p>
    <div className="doc-filter">
      <select aria-label="Filtrar revisiones" value={filter} onChange={e=>setFilter(e.target.value)}>
        {Object.entries(names).map(([key,label])=><option value={key} key={key}>{label} ({all.filter(d=>d.status===key).length})</option>)}
        <option value="all">Todas ({all.length})</option>
      </select>
      <input type="search" placeholder="Buscar por nombre" aria-label="Buscar prestador" value={search} onChange={e=>setSearch(e.target.value)}/>
    </div>
    <div className="doc-list">
      {!list.length && <div className="doc-placeholder"><FileCheck2 size={32}/><b>Sin solicitudes en esta vista</b><small>Prueba con otro filtro o revisa los nuevos envíos más tarde.</small></div>}
      {list.map(d=><div className="doc-item" key={d.id}>
        <Avatar name={provider(d)?.name??'Prestador'} />
        <div><strong>{provider(d)?.name}</strong><small>Recibida el {stamp(d.submittedAt)}</small>
        {d.reviewedAt&&<small>{state.users.find(u=>u.id===d.reviewerId)?.name??'Equipo'} · {stamp(d.reviewedAt)}</small>}
        {d.reason&&<p>{d.reason}</p>}</div>
        <span className={'doc-label '+d.status}>{names[d.status]}</span>
        {d.status==='pending'&&<button className="btn" disabled={busy} onClick={()=>void open(d.id)}>Revisar <ArrowRight size={16}/></button>}
      </div>)}
    </div>
    {active && opened && <Modal title="Revisar muestra" onClose={()=>{if(!busy)setOpened(undefined)}}>
      <form className="doc-review" onSubmit={resolve}>
        <strong>{provider(active)?.name}</strong>
        <small>Fecha de nacimiento declarada · {provider(active)?.birth.split('-').reverse().join('/')}</small>
        <div className="doc-photo"><img src={opened.image} alt="Anverso de prueba" onLoad={()=>setReadable(true)} onError={()=>setError('La imagen no se puede leer. Solicita otra.')}/></div>
        <p>Solo QA. La imagen se retirará de la ficha cuando guardes tu decisión.</p>
        <div className="doc-tools">
          <button className="btn" type="button" aria-pressed={!reject} onClick={()=>{setReject(false);setError('')}}>Aprobar</button>
          <button className="btn" type="button" aria-pressed={reject} onClick={()=>{setReject(true);setError('')}}>Pedir corrección</button>
        </div>
        {reject ? <label>Motivo para el prestador<input required value={reason} maxLength={320} onChange={e=>setReason(e.target.value)} placeholder="Indica qué debe corregir sin copiar datos"/></label> :
          <label className="doc-check"><input type="checkbox" required />Revisé la muestra y autorizo al prestador para operar en QA.</label>}
        {error&&<p role="alert" className="doc-warning">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy||(!reject&&!readable)}><Check size={16}/>{reject?'Solicitar corrección':'Confirmar aprobación'}</button>
      </form>
    </Modal>}
  </section>
}

export default function Documents(props:ScreenProps){
  return props.actor.role==='admin'?<Desk {...props}/>:<Provider {...props}/>
}
