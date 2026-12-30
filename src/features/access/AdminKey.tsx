import { useState, type FormEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { Modal } from '../../shared/ui/ui'
import { useServices } from '../../shared/services'
import { PilotOverload } from '../../application/errors'
import type { User } from '../../domain/types'

export default function AdminKey({actor,headers,close}:{actor:User;headers:HeadersInit;close:()=>void}){
  const { pilotFetch } = useServices()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [done,setDone]=useState(false)
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(busy)return
    setError('')
    const values=new FormData(e.currentTarget)
    const password=String(values.get('password')??'')
    if(Array.from(password).length<14 || new Blob([password]).size>72)
      return setError('Usa al menos 14 caracteres y hasta 72 bytes.')
    if(password!==values.get('confirm'))return setError('Las contraseñas no coinciden.')
    setBusy(true)
    try{
      const res=await pilotFetch('/pilot/password',{method:'POST',
        headers,
        body:JSON.stringify({password}),signal:AbortSignal.timeout(18000)})
      if(!res.ok)return setError((await res.json()).error||'No se pudo guardar la clave.')
      setDone(true)
    }catch(err){setError(err instanceof PilotOverload ? err.message : 'No pudimos confirmar el cambio. Revisa tu conexión.')}
    finally{setBusy(false)}
  }
  const username=actor.email.endsWith('@piloto.atempo.invalid')?actor.email.split('@')[0]:actor.email
  return <Modal title="Mi contraseña" onClose={()=>{if(!busy)close()}}>
    <form onSubmit={save} className="doc-review">
      <strong>Administración · {username}</strong>
      {done ? <>
        <p role="status">Contraseña guardada. Podrás iniciar sesión con tu usuario y la clave que elegiste.</p>
        <button type="button" className="btn primary" onClick={close}>Volver al panel</button>
      </> : <>
        <p>Elige una clave exclusiva y guárdala en tu gestor de contraseñas. La recuperación pública por código está deshabilitada para administración.</p>
        <input type="text" name="username" autoComplete="username" value={username} readOnly hidden/>
        <label>Nueva contraseña<input name="password" type="password" minLength={14} required autoComplete="new-password"/></label>
        <small>Al menos 14 caracteres</small>
        <label>Repite la contraseña<input name="confirm" type="password" required autoComplete="new-password"/></label>
        {error&&<p role="alert" className="doc-warning">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}><KeyRound size={16}/>Guardar contraseña</button>
      </>}
    </form>
  </Modal>
}
