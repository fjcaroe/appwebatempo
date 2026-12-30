import { forecast, type Settings, type Variant } from '../../domain/forecast/forecast'
import { budget, type Load } from '../../domain/forecast/scaleBudget'
import { toTarget, trajectory } from '../../domain/forecast/growth'

import { fmt, cash, signed, el, plot } from './chart'

const cases: [Variant,string][] = [['adverse','Adverso'],['base','Base'],['favorable','Favorable']]

function button(parent:HTMLElement,text:string,click:()=>void){
  const b=el(parent,'button','',text)
  b.type='button'
  b.onclick=click
  return b
}
export function mountGrowth(root:HTMLElement,s:Settings,setTarget:(n:number)=>void,
  plan:()=>Pick<Load,'fx'|'floor'|'extras'|'manual'>, update:()=>void){
  let months=12, variant:Variant='base', accumulated=false, cloudChart=false
  const panel=el(root,'section','sg-growth')
  panel.setAttribute('aria-label','Proyección de crecimiento mensual')
  const head=el(panel,'div','sg-head')
  const heading=el(head,'div')
  el(heading,'span','sg-kicker','CRECIMIENTO PROYECTADO')
  const title=el(heading,'h3')
  const periods=el(head,'div','sg-switch')
  periods.setAttribute('role','group')
  periods.setAttribute('aria-label','Plazo para alcanzar la meta')
  for(const n of [6,12,24]){
    const b=button(periods,n+' meses',()=>{months=n;update()})
    b.dataset['months']=String(n)
  }
  const campaign=el(panel,'div','sg-campaign')
  const reach=button(campaign,'Simular 100.000 usuarios activos',()=>{
    if (!conversion.validity.valid) {
      tech.open = true
      conversion.reportValidity()
      return
    }
    setTarget(Math.round(100000 * conversion.valueAsNumber / 100))
  })
  const audience=el(campaign,'span')
  const options=el(panel,'details','sg-options')
  const assumptions=el(options,'summary')
  const inputs=el(options,'div','sg-inputs')
  function field(key:string,name:string,value:number,max:number,step=1) {
    const label=el(inputs,'label','',name)
    const entry=el(label,'input')
    entry.type='number'
    entry.inputMode=step===1?'numeric':'decimal'
    entry.min='0'
    entry.max=String(max)
    entry.step=String(step)
    entry.value=String(value)
    entry.required=true
    entry.dataset['key']=key
    entry.autocomplete='off'
    return entry
  }
  const base=field('initial','Clientes en el mes 1',10,10000)
  const back=field('retentionPct','Vuelven al mes siguiente (%)',90,100,.1)
  const ramp=field('growthPct','Aumento mensual de altas (%)',5,20,.1)
  el(options,'p','sg-caption','Quienes vuelven se suman a los clientes nuevos. Desde el mes 3, las altas crecen al ritmo indicado. Los cálculos conservan decimales y se muestran en personas enteras.')
  const alt=el(options,'div','sg-alt')
  const start=field('newClients','Nuevos en el mes 2',10,10000)
  alt.append(start.parentElement!)
  const message=el(options,'p','sg-validation')
  message.setAttribute('role','status')
  button(alt,'Estimar meta desde las altas',()=>{
    if(![base,back,ramp,start].every(i=>i.reportValidity()))return
    const result=trajectory({months,initial:base.valueAsNumber,retentionPct:back.valueAsNumber,growthPct:ramp.valueAsNumber,newClients:start.valueAsNumber})
    const last=result[result.length-1]
    if(!last || last.active>100000 || last.active<base.valueAsNumber){
      message.textContent='Para usar esta meta, el resultado debe quedar entre la base inicial y 100.000 activos. Ajusta la captación.'
      return
    }
    setTarget(last.active)
    message.textContent='Meta actualizada a '+fmt(last.active)+' clientes en el mes '+months+'.'
  })
  const tech=el(panel,'details','sg-options sg-tech')
  const techTitle=el(tech,'summary','','Configurar tráfico y costos')
  const settings=el(tech,'div','sg-inputs')
  function service(key:string,label:string,value:number,max:number,step=1,min=0){
    const item=field(key,label,value,max,step)
    item.min=String(min)
    settings.append(item.parentElement!)
    item.addEventListener('input',update)
    return item
  }
  const conversion=service('conversion','Usuarios que reservan (%)',25,100,.1,1)
  const views=service('views','Vistas de mural por usuario',20,2000)
  const cpu=service('cpu','Tiempo facturable por solicitud (ms)',100,5000,1,1)
  const size=service('kb','Respuesta media (kB)',10,10000,.1,.1)
  const network=service('network','Red presupuestada (US$/GB)',.12,5,.01)
  const db=service('db','Base histórica (GB)',.1,100000,.01)
  const files=service('files','Archivos guardados (GB)',.5,100000,.01)
  const hit=service('hit','Aciertos de caché (%)',80,100,.1)
  const cost=service('cost','Publicidad adicional por alta ($)',0,1000000)
  const ops=service('ops','Atención extra por reserva ($)',0,100000)
  const redisLabel=el(settings,'label','','Redis para el mural')
  const mode=el(redisLabel,'select')
  for(const [value,text] of [['auto','Desde 1 millón de vistas'],['on','Incluir siempre'],['off','Sin caché']]){
    el(mode,'option','',text).value=value
  }
  mode.onchange=update
  el(tech,'p','sg-caption','Los usuarios activos incluyen a quienes inician sesión pero no reservan. La captación adicional se cobra por cliente nuevo, incluida la base inicial. El presupuesto fijo de publicidad se suma aparte. El plan mínimo y el dólar se ajustan en Infraestructura.')
  const error=el(panel,'p','sg-validation')
  error.setAttribute('role','alert')
  const area=el(panel,'div','sg-output')
  const metrics=el(area,'div','sg-metrics')
  metrics.setAttribute('aria-live','polite')
  const controls=el(area,'div','sg-controls')
  const scenarios=el(controls,'div','sg-switch')
  scenarios.setAttribute('role','group')
  scenarios.setAttribute('aria-label','Escenario de la proyección')
  for(const [key,label] of cases){
    const b=button(scenarios,label,()=>{variant=key;update()})
    b.dataset['variant']=key
  }
  const units=el(controls,'div','sg-switch')
  units.setAttribute('role','group')
  units.setAttribute('aria-label','Período del saldo')
  const single=button(units,'Mensual',()=>{cloudChart=false;accumulated=false;refresh()})
  const running=button(units,'Acumulado',()=>{cloudChart=false;accumulated=true;refresh()})
  const cloudButton=button(units,'Nube',()=>{cloudChart=true;refresh()})
  const charts=el(area,'div','sg-charts')
  const period=el(area,'div','sg-period')
  const month=el(period,'strong')
  const slider=el(period,'input')
  slider.type='range'
  slider.min='1'
  slider.step='1'
  slider.setAttribute('aria-label','Explorar mes de la proyección')
  const readout=el(period,'div','sg-readout')
  const insight=el(area,'p','sg-insight')
  const infra=el(area,'details','sg-details')
  const infraLabel=el(infra,'summary')
  const infraBody=el(infra,'div','sg-infra')
  const tableDetails=el(area,'details','sg-details')
  el(tableDetails,'summary','','Ver el detalle mes a mes')
  const scroll=el(tableDetails,'div','sg-overflow')
  scroll.tabIndex=0
  scroll.setAttribute('role','region')
  scroll.setAttribute('aria-label','Desglose mensual de clientes y saldos')
  const ledger=el(scroll,'table','sg-ledger')
  const row=el(el(ledger,'thead'),'tr')
  for(const label of ['Mes','Nuevos','Vuelven','Bajas','Activos','Reservas','Comisión','Nube','Gastos totales','Saldo','Acumulado']){
    el(row,'th','',label).scope='col'
  }
  const body=el(ledger,'tbody')
  el(tableDetails,'p','sg-caption','La primera fila cuenta la base inicial como nuevos clientes. El acumulado suma saldos desde cero, antes de retiros. Los gastos incluyen cargos por reserva y costos fijos. Revisa los gastos de captación y nube al crecer.')
  const source=el(area,'p','sg-caption')
  for(const input of [base,back,ramp]) input.addEventListener('input',update)
  start.addEventListener('input',()=>{message.textContent=''})
  const mandatory=[base,back,ramp,conversion,views,cpu,size,network,db,files,hit,cost,ops]
  const valid=()=>mandatory.every(input=>input.validity.valid)
  const values=():Load=>({...plan(),conversion:conversion.valueAsNumber,views:views.valueAsNumber,
    cpuMs:cpu.valueAsNumber,kb:size.valueAsNumber,networkRate:network.valueAsNumber,
    databaseGB:db.valueAsNumber,filesGB:files.valueAsNumber,hit:hit.valueAsNumber,cache:mode.value as Load['cache']})
  function path(target:number){
    return toTarget({initial:Math.min(target,base.valueAsNumber),growthPct:ramp.valueAsNumber,
      retentionPct:back.valueAsNumber,months},target)
  }
  function project(id:Variant,n:number,acquired?:number){
    const orders=forecast(s,id,n).orders
    const load=budget(values(),n,orders)
    const last=acquired??path(n)[months-1].acquired
    const acquisition=last*cost.valueAsNumber
    const operation=orders*ops.valueAsNumber
    const result=forecast({...s,cloud:load.total,other:s.other+operation+acquisition},id,n)
    return {...result,load,acquisition,operation}
  }
  function refresh(){
    const invalid=mandatory.find(i=>!i.validity.valid)
    message.textContent=''
    panel.dataset['target']=String(s.customers)
    panel.dataset['months']=String(months)
    area.hidden=!!invalid
    error.textContent=invalid?'Revisa «'+invalid.parentElement?.textContent+'». Rango de '+invalid.min+' a '+invalid.max+'.':''
    if(invalid){
      assumptions.textContent='Editar valores de crecimiento'
      techTitle.textContent='Revisar costos y tráfico'
      title.textContent='Corrige los supuestos'
      audience.textContent=''
      return
    }
    const series=path(s.customers)
    let total=0
    const data=series.map(r=>{
      const f=project(variant,r.active,r.acquired)
      total+=f.balance
      return {...r,...f,total}
    })
    const finish=data[months-1]
    const upfront=Math.max(0,-Math.min(...data.map(r=>r.total)))
    const first=data.find(r=>r.balance>=0)
    const recovered=data.find(r=>r.total>=0)
    const hundred=data.find(r=>r.active>=100)
    const load=finish.load
    const name=cases.find(([id])=>id===variant)![1]
    title.textContent='De '+fmt(data[0].active)+' a '+fmt(finish.active)+' clientes en '+months+' meses'
    reach.setAttribute('aria-pressed',String(s.customers===Math.round(100000*conversion.valueAsNumber/100)))
    audience.textContent=fmt(load.users)+' usuarios al mes × '+fmt(conversion.valueAsNumber)+' % de conversión'
    assumptions.textContent='Inicio con '+fmt(data[0].active)+' · Retención '+fmt(back.valueAsNumber)+' % · Altas +'+fmt(ramp.valueAsNumber)+' % al mes'
    techTitle.textContent='Tráfico y costos · '+fmt(views.valueAsNumber)+' vistas del mural por usuario · '+(load.redisEnabled?'Con Redis':'Sin Redis')
    for(const b of Array.from(periods.children)) b.setAttribute('aria-pressed',String(Number(b.getAttribute('data-months'))===months))
    for(const b of Array.from(scenarios.children)) b.setAttribute('aria-pressed',String(b.getAttribute('data-variant')===variant))
    single.setAttribute('aria-pressed',String(!accumulated&&!cloudChart))
    running.setAttribute('aria-pressed',String(accumulated&&!cloudChart))
    cloudButton.setAttribute('aria-pressed',String(cloudChart))
    metrics.replaceChildren()
    function metric(label:string,value:string,desc:string,negative=false){
      const item=el(metrics,'div')
      el(item,'span','',label)
      el(item,'strong',negative?'sg-negative':'',value)
      el(item,'small','',desc)
    }
    metric('Saldo del mes '+months,signed(finish.balance),fmt(finish.orders)+' reservas · '+name,finish.balance<0)
    metric('Primer mes sin pérdida',first?'Mes '+first.month:'Sin alcanzar',first?fmt(first.active)+' clientes activos':'En este período')
    metric('Saldo acumulado',signed(total),recovered?'Primera cobertura en M'+recovered.month:'Aún por recuperar',total<0)
    metric('Nube en el mes '+months,cash(load.total),load.tier+(load.redisEnabled?' + Redis':'')+' · '+fmt(load.peak)+' sol/s pico')
    charts.replaceChildren()
    body.replaceChildren()
    for(const r of data){
      const line=el(body,'tr')
      line.dataset['active']=String(r.active)
      line.dataset['balance']=String(r.balance)
      line.dataset['total']=String(r.total)
      el(line,'th','','M'+r.month).scope='row'
      for(const value of [r.acquired,r.retained,r.lost,r.active,r.orders])el(line,'td','',fmt(value))
      for(const value of [r.fees,r.load.total,r.fees-r.balance,r.balance,r.total])el(line,'td',value<0?'sg-negative':'',cash(value))
    }
    let lastIndex=-1
    function select(i:number){
      if(i===lastIndex)return
      lastIndex=i
      const r=data[i]
      month.textContent='Mes '+(i+1)
      slider.value=String(i+1)
      slider.setAttribute('aria-valuetext','Mes '+(i+1)+' de '+months)
      selectActive(i)
      selectBalance(i)
      readout.textContent=fmt(r.acquired)+' nuevos + '+fmt(r.retained)+' que vuelven · '+fmt(r.orders)+' reservas · '+cash(r.load.total)+' de nube'
      for(const line of Array.from(body.children))line.classList.toggle('sg-current',line===body.children[i])
    }
    const selectActive=plot(charts,data.map(r=>r.active),'Clientes activos',false,select)
    const selectBalance=plot(charts,data.map(r=>cloudChart?r.load.total:accumulated?r.total:r.balance),cloudChart?'Gasto en nube ($)':accumulated?'Acumulado ($)':'Saldo del mes ($)',true,select)
    slider.max=String(months)
    slider.oninput=()=>select(slider.valueAsNumber-1)
    select(months-1)
    insight.textContent='Para llegar a la meta necesitas '+fmt(data[1].acquired)+' clientes nuevos en el mes 2 y '+fmt(finish.acquired)+' en el mes '+months+'. '+
      (hundred?'Alcanzarías los 100 activos en el mes '+hundred.month+'. ':'')+
      (upfront?'El déficit acumulado máximo sería de '+cash(upfront)+' antes de retiros.':'El saldo acumulado se mantiene en cero o por encima de cero.')+
      (series.some((r,i)=>i>0&&r.active<series[i-1].active)?' En algunos meses las bajas superarían las altas.':'')
    if (load.users >= 10000 && !cost.valueAsNumber && !ops.valueAsNumber) {
      insight.textContent += ' El saldo supone que la publicidad y el soporte no aumentan con el volumen. Ajusta los costos por alta y reserva en Tráfico y costos antes de estimar retiros.'
    }
    source.textContent='Proyección ilustrativa en pesos chilenos. El saldo descuenta los costos ingresados. No incluye impuestos sobre utilidades ni garantiza ventas. Revisa soporte, personal y publicidad para campañas masivas.'
    infraLabel.textContent='¿Qué infraestructura conviene? · '+cash(load.total)+' al mes con '+fmt(load.users)+' usuarios'
    explain(load,finish.orders,finish.acquisition,finish.operation,series.map((r,i)=>({month:r.month,load:data[i].load})))
  }
  function explain(load:ReturnType<typeof budget>,orders:number,acquisition:number,operation:number,timeline:{month:number;load:ReturnType<typeof budget>}[]){
    infraBody.replaceChildren()
    const p=(text:string)=>el(infraBody,'p','sg-caption',text)
    const heading=(text:string)=>el(infraBody,'h4','',text)
    const list=(items:[string,string][])=>{
      const dl=el(infraBody,'dl','sg-costs')
      for(const [label,value] of items){el(dl,'dt','',label);el(dl,'dd','',value)}
    }
    heading('Presupuesto del mes '+months+' · '+fmt(orders)+' reservas')
    p(fmt(load.users)+' usuarios autenticados, '+fmt(load.views)+' vistas de mural y '+fmt(load.requests)+' solicitudes al mes. El pico simulado es de '+fmt(load.peak)+' solicitudes por segundo. Valida la capacidad antes de una campaña.')
    if(load.tier==='Manual'){
      p('El presupuesto manual fija la nube en '+cash(load.total)+' todos los meses. Selecciona un plan en Infraestructura para volver al cálculo por uso.')
    }else{
      list([
        ['Supabase · '+load.tier,cash(load.postgres)],
        ['Excesos de usuarios, disco, archivos y salida',cash(load.overage)],
        ['Cloud Run · CPU, memoria y solicitudes',cash(load.run)],
        ['Salida del servidor a los usuarios',cash(load.transfer)],
        ['Redis · '+fmt(load.commands)+' comandos',cash(load.redis)],
        ['Reserva disponible para otros servicios',cash(load.other)],
        ['Nube al mes',cash(load.total)]
      ])
      const changes=timeline.filter((r,i)=>i===0||r.load.tier!==timeline[i-1].load.tier||r.load.redisEnabled!==timeline[i-1].load.redisEnabled)
      el(infraBody,'p','sg-upgrades',changes.map(r=>'M'+r.month+' · '+r.load.tier+(r.load.redisEnabled?' + Redis':'')).join('   →   '))
      p('El plan de abajo es el mínimo. La estimación usa '+fmt(load.dbRequests)+' accesos a datos, '+fmt(load.gb)+' GB de base y '+fmt(load.egress)+' GB de salida de Supabase. Para el presupuesto de Cloud Run y red se cobra el mayor entre el uso estimado y la reserva configurada.')
    }
    p('Publicidad y atención de reservas añaden '+cash(acquisition+operation)+'. '+(acquisition+operation===0?'Están en cero. Agrega un costo por alta y por reserva en Tráfico y costos para evaluar una campaña pagada.':'Ya están descontados en el saldo.'))
    heading('¿Seguir con PostgreSQL o cambiar?')
    p('Mantén reservas, pagos y liquidaciones en PostgreSQL. Primero pagina el mural, revisa índices y limita las conexiones. Mide tiempos p95, CPU, errores y concurrencia durante una prueba de carga. Un número de usuarios por sí solo no demuestra capacidad.')
    list([
      ['Supabase con excesos · excluye servidor y caché',load.tier==='Manual'?'Manual':cash(load.postgres+load.overage)],
      ['Cloud SQL PostgreSQL · una zona',cash(load.cloudSql)],
      ['Cloud SQL · alta disponibilidad regional',cash(load.cloudSqlHA)],
      ['Firestore · solo lecturas del mural',cash(load.firestore)]
    ])
    p('Son alcances distintos. Cloud SQL estima '+fmt(load.sqlCpu)+' vCPU y '+fmt(4*load.sqlCpu)+' GiB de RAM durante 730 h, SSD y respaldo. Presupuesta aparte autenticación, API, archivos, tráfico y migración. Compara cuando necesites alta disponibilidad o cuando una prueba en la misma región mejore el costo total y la latencia.')
    p('Si el mural necesita sincronización en vivo o uso sin conexión, prueba Firestore como copia de lectura. Se estiman '+fmt(load.reads)+' documentos leídos, 20 por vista, sin cuota gratuita. Faltan escrituras, índices, almacenamiento, red y sincronización. Evita duplicar la lógica de pagos.')
    p('Para consultas públicas repetidas, prueba Redis con caducidad e invalidación al editar el mural. Deja fuera datos personales y saldos. Compara aciertos, latencia y costo contra PostgreSQL sin caché. Si persiste la saturación tras optimizar, evalúa réplicas o AlloyDB para PostgreSQL.')
    p('Antes de migrar a GCP, haz un inventario de las funciones SQL, permisos, identidad y archivos vinculados a Supabase. Restaura una copia aislada, comprueba reservas y conciliaciones en paralelo, mide costos y ensaya la vuelta atrás.')
    const details=el(infraBody,'details','sg-details')
    el(details,'summary','','Supuestos de carga y tarifas de referencia')
    const note=(t:string)=>el(details,'p','sg-caption',t)
    note('Modelo de 30 días con 30 solicitudes por usuario, 15 por reserva y una por vista del mural. El pico equivale a 30 veces la media. En modo automático se prueba Redis desde un millón de vistas al mes, con una lectura por vista y una escritura por fallo. Upstash cuesta US$0,20 por 100.000 comandos en este ejemplo.')
    note('Los saltos a Small, Medium, Large, XL y 2XL se presupuestan al superar 250 mil, 1, 3, 10 y 30 millones de accesos mensuales a datos. Son reglas de planificación. El proveedor no garantiza capacidad según esas cifras. Se estima el histórico ingresado más 20 kB por reserva y 10 kB por usuario del mes. Actualiza el histórico si conservas más datos.')
    note('Supabase Pro para un proyecto con crédito de cómputo. Incluye 100.000 usuarios autenticados al mes, 8 GB de disco, 100 GB en archivos y 250 GB de salida sin caché. Excedentes en US$ de 0,00325 por usuario y 0,125 / 0,0213 / 0,09 por GB respectivamente.')
    note('Google Cloud en Iowa, sin descuentos. Cloud Run con una CPU y 0,5 GiB por instancia, franquicia mensual disponible, red con tarifa editable. Cloud SQL Enterprise usa al menos 20 GiB SSD o el 130 % de la base, con respaldo del tamaño de la base. Firestore Standard a US$0,03 por 100.000 lecturas. Dólar de presupuesto a '+cash(plan().fx)+'. Verifica tarifas, impuestos y niveles de servicio antes de contratar.')
    const links=el(details,'div','sg-links')
    for(const [name,url] of [['Supabase','https://supabase.com/pricing'],['Cloud Run','https://cloud.google.com/run/pricing'],['Cloud SQL','https://cloud.google.com/sql/pricing'],['Firestore','https://cloud.google.com/firestore/pricing'],['Redis','https://upstash.com/pricing/redis'],['AlloyDB','https://cloud.google.com/alloydb/pricing']]){
      const a=el(links,'a','',name)
      a.href=url
      a.target='_blank'
      a.rel='noopener noreferrer'
    }
  }
  return {panel,refresh,valid,project}
}
