import { forecast, type Settings, type Variant } from '../../domain/forecast/forecast'
import { mountGrowth } from './growthView'

const variants: Variant[] = ['adverse','base','favorable']
const titles = ['Adverso','Base','Favorable']
const numberFormat = new Intl.NumberFormat('es-CL', {maximumFractionDigits: 2})
const fmt = (n: number) => numberFormat.format(n)
const cash = (n: number) => (n < 0 ? '−$' : '$') + fmt(Math.abs(n))
const sign = (n: number) => (n > 0 ? '+' : '') + cash(n)
const clients = (n: number | null) => n === null ? 'No se alcanza' : fmt(n)
type Shared = Exclude<keyof Settings,Variant | 'qaDatabaseMB'>
type Field = [Shared, string, number, number, number]
const mainFields: Field[] = [
  ['customers','Clientes activos al mes',0,100000,1],
  ['fee','Comisión de Sengo (%)',0,100,0.01],
  ['target','Meta mensual de retiro ($)',1,100000000,1],
]
const sharedFields: Field[] = [
  ['cloud','Nube ($/mes) · editable en modo manual',0,100000000,1],
  ['support','Soporte ($/mes)',0,100000000,1],
  ['domain','Dominio ($/año)',0,10000000,1],
  ['marketing','Publicidad y captación ($/mes)',0,100000000,1],
  ['other','Otros y provisiones ($/mes)',0,100000000,1],
  ['verification','Verificación por reserva ($)',0,1000000,1],
  ['transfer','Transferencias por reserva ($)',0,1000000,1],
  ['retain','Reinversión del excedente (%)',0,100,0.01],
  ['owner','Participación del socio (%)',0,100,0.01],
]
const scenarioFields: [keyof Settings['base'],string,number,number,number][] = [
  ['freq','Reservas por cliente',1,50,0.01],
  ['price','Precio promedio ($)',1,1000000,1],
  ['card','Tarifa de cobro sin IVA (%)',0,100,0.01],
  ['bank','Fijo bancario ($/mes)',0,100000000,1],
]

export function mountForecast(root: HTMLElement, original: Settings) {
  const s = structuredClone(original)
  const allInputs: HTMLInputElement[] = []
  function add(parent: HTMLElement, tag: string, name = '', content = '') {
    const el = document.createElement(tag)
    if (name) el.className = name
    el.textContent = content
    parent.appendChild(el)
    return el
  }
  function field(parent: HTMLElement, name: string, min: number, max: number, step: number, value: number, change: (v: number) => void) {
    const label = add(parent,'label','sf-label',name)
    const input = document.createElement('input')
    input.type = 'number'
    input.inputMode = step === 1 ? 'numeric' : 'decimal'
    input.min = String(min)
    input.max = String(max)
    input.step = String(step)
    input.required = true
    input.autocomplete = 'off'
    input.value = String(value)
    input.addEventListener('input',()=>{
      if (input.validity.valid) change(input.valueAsNumber)
      update()
    })
    label.appendChild(input)
    allInputs.push(input)
  }
  root.replaceChildren()
  const intro = add(root,'section','sf-intro')
  add(intro,'div','sf-tag','SENGO    /    PLANIFICACIÓN PRIVADA    /    CLP')
  const heading=add(intro,'h2','','Proyección de crecimiento')
  add(intro,'p','','Elige cuántos clientes quieres alcanzar al final del período. Cuenta a cada persona que completa al menos una reserva pagada en ese mes.')
  const top = add(intro,'div','sf-grid')
  for (const [key,name,min,max,step] of mainFields) field(top,name,min,max,step,s[key],v=>{s[key]=v})
  const quick = add(intro,'div','sf-quick')
  const volumes=[0,50,100,200,300,500,1000,5000,10000,25000,50000,100000]
  for (const n of volumes) {
    const b = add(quick,'button','',fmt(n))
    b.setAttribute('type','button')
    b.setAttribute('aria-label','Calcular para '+fmt(n)+' clientes')
    b.onclick=()=>{
      allInputs[0].value=String(n)
      s.customers=n
      update()
    }
  }
  const error = add(root,'p','sf-error')
  error.setAttribute('role','alert')
  const trend = mountGrowth(root, s, n=>{
    allInputs[0].value=String(n)
    s.customers=n
    update()
  },()=>({fx,floor:current,extras,manual:priced?null:s.cloud}),update)
  const results = add(root,'div','sf-results')
  const scopeTitle = add(results,'h3','sg-scope')
  const cards = add(results,'div','sf-grid')
  const live = add(results,'p','sf-summary')
  live.setAttribute('aria-live','polite')
  const params = add(root,'details','sf-edit')
  add(params,'summary','','Ajustar la frecuencia, los precios y los gastos')
  add(params,'p','','Cada escenario admite sus propios valores. La tarifa de cobro se aplica al precio completo y se le suma un 19 % de IVA.')
  const options = add(params,'div','sf-grid')
  variants.forEach((key,i)=>{
    const box=add(options,'fieldset')
    add(box,'legend','',titles[i])
    for (const [k,name,min,max,step] of scenarioFields) field(box,name,min,max,step,s[key][k],v=>{s[key][k]=v})
  })
  add(params,'h3','','Supuestos comunes')
  const common=add(params,'div','sf-grid')
  for (const [key,name,min,max,step] of sharedFields) field(common,name,min,max,step,s[key],v=>{s[key]=v})
  add(params,'p','','Ingresa otros costos mensuales como remuneraciones, cuotas de desarrollo, devoluciones e impuestos estimados. Cada cambio afecta únicamente a esta simulación.')
  const cloudInput=allInputs[mainFields.length + variants.length * scenarioFields.length + sharedFields.findIndex(([key])=>key==='cloud')]
  const scales = [
    {name:'Free · pruebas', usd:0, ram:'0,5 GB', label:'Solo pruebas con datos ficticios. Mantén una copia externa y revisa al llegar a 400 MB de base, 0,8 GB de archivos o 4 GB de salida al mes.'},
    {name:'Pro · Micro', usd:25, ram:'1 GB', label:'Para empezar a cobrar, separa producción y QA. Comprueba que se pueda restaurar la base y respalda los archivos aparte.'},
    {name:'Pro · Small', usd:30, ram:'2 GB', label:'Prueba Small si falta memoria en Micro después de optimizar las consultas. Mide de nuevo en la misma hora punta.'},
    {name:'Pro · Medium', usd:75, ram:'4 GB', label:'Prueba Medium cuando Small siga limitado por memoria o conexiones y el tiempo de respuesta empeore en horas punta.'},
    {name:'Pro · Large', usd:125, ram:'8 GB', label:'Evalúa CPU dedicada si el procesador compartido sigue limitando las reservas. Compara rendimiento, gasto y continuidad con otras opciones.'},
    {name:'Pro · XL', usd:225, ram:'16 GB', label:'Antes de subir, prueba la carga del mural con caché y revisa el uso del grupo de conexiones.'},
    {name:'Pro · 2XL', usd:425, ram:'32 GB', label:'Compara réplicas, Cloud SQL y separación de cargas con tráfico representativo.'}
  ]
  let current = 1
  let fx = 1000
  let extras = 10000
  let priced = s.cloud === scales[current].usd * fx + extras
  let manual = s.cloud

  let db = s.qaDatabaseMB ?? 0
  let growth = 0
  let files = 0
  let outbound = 0
  let outboundKnown = false
  let busyDb = 0
  let ms = 0
  let runUtil = 0
  const scaleBox = add(root,'details','sf-edit sf-scale')
  add(scaleBox,'summary','','Infraestructura · ¿Cuándo conviene ampliar?')
  add(scaleBox,'p','','Para producción recomendamos empezar con Pro Micro. Simula cuánto cambia el saldo si amplías la base. El selector cambia los cálculos. Ningún servicio se contrata ni se mueve.')
  const costInputs=add(scaleBox,'div','sf-grid')
  field(costInputs,'Dólar de presupuesto ($)',1,5000,1,fx,v=>{fx=v})
  field(costInputs,'Cloud Run, correo y otros ($/mes)',0,10000000,1,extras,v=>{extras=v})
  const priceInfo=add(scaleBox,'p','sf-note')
  const planButtons=add(scaleBox,'div','sf-choice')
  const buttons=scales.map((p,index)=>{
    const b=add(planButtons,'button','',p.name)
    b.setAttribute('type','button')
    b.onclick=()=>{
      if (!priced && !cloudInput.validity.valid) cloudInput.value=String(manual)
      current=index
      priced=true
      update()
    }
    return b
  })
  const keep = add(planButtons,'button','','Usar presupuesto manual')
  keep.setAttribute('type','button')
  keep.onclick=()=>{ priced=false; cloudInput.value=String(manual); update() }
  const totals=add(scaleBox,'div','sf-scale-table')
  add(scaleBox,'h3','','¿Qué recurso está llegando a su límite?')
  add(scaleBox,'p','','Ingresa mediciones del mismo entorno y periodo. '+(s.qaDatabaseMB ? 'La referencia de QA es de '+fmt(s.qaDatabaseMB)+' MB al 30 dic 2026. En producción sustituye esa cifra por el disco usado. ' : '')+'El resto parte en cero. En los indicadores de rendimiento significa que falta medir. La simulación no consulta proveedores.')
  const readings=add(scaleBox,'div','sf-grid')
  field(readings,'Base o disco usado (MB)',0,100000000,0.01,db,v=>{db=v})
  field(readings,'Crecimiento de la base (MB/mes)',0,10000000,0.01,growth,v=>{growth=v})
  field(readings,'Archivos almacenados (GB)',0,100000,0.01,files,v=>{files=v})
  field(readings,'Salida sin caché (GB/mes)',0,100000,0.01,outbound,v=>{outbound=v;outboundKnown=true})
  field(readings,'CPU de base sostenida (%)',0,100,1,busyDb,v=>{busyDb=v})
  field(readings,'Tiempo de reserva p95 (ms)',0,100000,1,ms,v=>{ms=v})
  field(readings,'Instancias activas sobre el máximo (%)',0,100,1,runUtil,v=>{runUtil=v})
  const advice=add(scaleBox,'div','sf-criteria')
  add(scaleBox,'h3','','Cómo crecer sin mover todo a la vez')
  add(scaleBox,'p','','1. Para el piloto usa Free con datos ficticios. Antes de cobrar, prueba reservas y cancelaciones con el doble del pico esperado en un entorno de ensayo. Pasa a Pro para tener respaldos diarios de la base durante siete días y evitar pausas por inactividad. Separa producción de las pruebas, define alertas y ensaya la recuperación de datos.')
  add(scaleBox,'p','','2. Si aumentan los archivos, mueve fotos y documentos a almacenamiento privado con acceso temporal. Conserva en PostgreSQL las referencias y los permisos. Guarda y prueba una copia independiente de los archivos.')
  add(scaleBox,'p','','3. Si las reservas se demoran, mide la latencia entre Cloud Run y Supabase, revisa índices, consultas y conexiones. Separa avisos y reportes de la reserva. Aumenta capacidad solo en el componente que limita el servicio.')
  add(scaleBox,'p','','4. Si persiste la demora o el gasto, compara regiones y proveedores. Incluye migración, tráfico y soporte. Prueba una copia, concilia registros, ensaya la vuelta atrás y cambia el tráfico por etapas antes de retirar el origen.')
  const sources=add(scaleBox,'p','sf-links')
  for(const [label,url] of [['Planes de Supabase','https://supabase.com/pricing'],['Cómputo y disco','https://supabase.com/docs/guides/platform/compute-and-disk'],['Respaldos','https://supabase.com/docs/guides/platform/backups'],['Escalado de Cloud Run','https://cloud.google.com/run/docs/about-instance-autoscaling']]){
    const link=add(sources,'a','',label)
    link.setAttribute('href',url)
    link.setAttribute('target','_blank')
    link.setAttribute('rel','noopener noreferrer')
  }
  function pricePlan() {
    const p=scales[current]
    const monthly=p.usd*fx+extras
    cloudInput.disabled=priced
    if(priced){ s.cloud=monthly; cloudInput.value=String(monthly) }
    else { s.cloud=cloudInput.valueAsNumber; manual=s.cloud }
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===current && priced)))
    keep.setAttribute('aria-pressed',String(!priced))
    priceInfo.textContent=(priced?'Mínimo elegido · '+p.name:'Presupuesto manual')+' · '+cash(s.cloud)+' al mes. El resumen suma los excesos estimados y amplía el plan según el tráfico. El modo manual fija el gasto total en nube.'
    totals.replaceChildren()
    const wrap=add(totals,'div','sf-scroll')
    const t=add(wrap,'table')
    const head=add(add(t,'thead'),'tr')
    for(const text of ['Plan y memoria','Supabase','Nube al mes','Saldo base','Equilibrio']) add(head,'th','',text).setAttribute('scope','col')
    const body=add(t,'tbody')
    for(const [index,plan] of scales.entries()){
      const expense=plan.usd*fx+extras
      const f=forecast({...s,cloud:expense},'base')
      row(body,plan.name+' · '+plan.ram,['US$'+fmt(plan.usd),cash(expense),sign(f.balance),f.breakEven===null?'No se alcanza':fmt(f.breakEven)+' clientes'],priced && index===current)
    }
    const initialPlan=forecast({...s,cloud:scales[1].usd*fx+extras},'base')
    const chosenPlan=forecast(s,'base')
    const difference=s.cloud-(scales[1].usd*fx+extras)
    if (difference>0 && initialPlan.breakEven!==null && chosenPlan.breakEven!==null) {
      add(totals,'p','sf-summary','Frente a Micro, este presupuesto suma '+cash(difference)+' al mes. El equilibrio pasa de '+fmt(initialPlan.breakEven)+' a '+fmt(chosenPlan.breakEven)+' clientes en el caso base.')
    }
    add(totals,'p','sf-note','Esta comparación a tarifa fija aísla el costo de cada plan sin excesos, Redis ni gastos adicionales por alta o reserva. El resumen superior incorpora el uso proyectado. Free es solo para pruebas.')
    advice.replaceChildren()
    const trial=current===0
    const limit=trial?500:8000
    const threshold=0.8*limit
    add(advice,'h3','',p.name+' · '+(priced?'escenario elegido':'referencia para las alertas'))
    add(advice,'p','',p.label)
    add(advice,'p','','Uso de referencia de '+fmt(db)+' MB sobre '+fmt(limit)+' MB '+(trial?'de base gratuita.':'de disco incluido. Verifica el espacio realmente aprovisionado.'))
    const warnings: string[]=[]
    if(!trial) add(advice,'p','','En Pro se incluyen 8 GB de disco, 100 GB de archivos y 250 GB de salida sin caché. Si se ocupa el 90 % del disco, Supabase puede ampliarlo automáticamente. Pasar de 8 a 12 GB añade unos US$0,50 por mes completo. Agrega los excesos al presupuesto de otros servicios.')
    if(db===0) warnings.push('Completa la medición de base o disco antes de estimar su capacidad.')
    else if(db>=threshold || db+growth>=limit) warnings.push(trial?'Prepara el paso a Pro y revisa el crecimiento de la base.':'Revisa el espacio y el costo del disco. Aumentar memoria es una decisión aparte.')
    else if(growth>0) warnings.push('A este ritmo llegarías al 80 % de referencia en unos '+fmt(Math.ceil((threshold-db)*30/growth))+' días.')
    else warnings.push('Mide el crecimiento mensual para estimar cuándo revisar el espacio.')
    if(files>=(trial?0.8:80)) warnings.push('Revisa el peso de fotos y documentos, la retención y el costo de archivos.')
    if(outbound>=(trial?4:200)) warnings.push('Revisa el tráfico de salida. Reduce respuestas grandes y descargas repetidas.')
    if(!outboundKnown) warnings.push('Falta medir el tráfico mensual de salida.')
    if(!ms || !busyDb || !runUtil) warnings.push('Faltan mediciones de hora punta para recomendar más cómputo.')
    if(busyDb>=75) warnings.push(ms>=1000?'Coinciden lentitud y CPU alta. Optimiza consultas y compara el siguiente tamaño de base si persiste.':'Revisa las consultas que más CPU usan antes de ampliar la base.')
    if(runUtil>=80) warnings.push('Cloud Run se acerca al tope de instancias. Revisa esperas y errores 429. Antes de subir el máximo comprueba que la base admite más conexiones.')
    if(ms>=1000 && busyDb<75 && runUtil<80) warnings.push('La reserva está lenta. Revisa la red, las dependencias y los tiempos por etapa antes de cambiar de plan.')
    if(ms>0 && ms<1000 && busyDb>0 && busyDb<75 && runUtil>0 && runUtil<80) warnings.push('Con esas mediciones no hay una señal clara para aumentar cómputo.')
    const list=add(advice,'ul')
    for(const warning of warnings) add(list,'li','',warning)
    add(advice,'p','','Proponemos revisar capacidad al llegar al 80 % de la cuota o menos de 30 días para agotarla. Revisa picos repetidos de 15 minutos con CPU desde 75 %, uso de instancias desde 80 % o p95 de reserva desde 1 segundo. El p95 es el tiempo en que termina el 95 % de las reservas.')
  }
  const footer = add(root,'div','sf-bottom')
  const actions = add(root,'div','sf-actions')
  const reset = add(actions,'button','','Restablecer supuestos')
  reset.setAttribute('type','button')
  reset.onclick=()=>mountForecast(root, original)
  add(actions,'span','','Los cambios se descartan al salir. No se envían ni se guardan.')
  function table(parent: HTMLElement,title: string,lead: string) {
    add(parent,'h3','',title)
    const wrap = add(parent,'div','sf-scroll')
    wrap.setAttribute('tabindex','0')
    wrap.setAttribute('role','region')
    wrap.setAttribute('aria-label',title)
    const t=add(wrap,'table')
    const header=add(add(t,'thead'),'tr')
    for (const text of [lead,...titles]) add(header,'th','',text).setAttribute('scope','col')
    return add(t,'tbody')
  }
  function row(parent: HTMLElement, label: string, vals: string[], highlight=false) {
    const r = add(parent,'tr',highlight?'sf-emphasis':'')
    add(r,'th','',label).setAttribute('scope','row')
    for (const value of vals) add(r,'td',value.startsWith('−')?'sf-loss':'',value)
  }
  function update(){
    const invalid = allInputs.find(x=>!x.validity.valid)
    error.hidden = !invalid
    results.hidden = footer.hidden = !!invalid
    trend.panel.hidden = !!invalid
    heading.textContent=invalid ? 'Proyección de crecimiento' : 'Meta de '+fmt(s.customers)+(s.customers===1?' cliente activo':' clientes activos')
    error.textContent = invalid ? 'Revisa «'+invalid.parentElement?.textContent+'». Usa un valor entre '+invalid.min+' y '+invalid.max+(invalid.step==='1'?' sin decimales.':' con hasta dos decimales.') : ''
    totals.hidden=advice.hidden=priceInfo.hidden=!!invalid
    if (invalid) return
    pricePlan()
    trend.refresh()
    scopeTitle.textContent='Saldo mensual con '+fmt(s.customers)+(s.customers===1?' cliente':' clientes')
    Array.from(quick.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(volumes[i]===s.customers)))
    if(!trend.valid()){
      results.hidden=footer.hidden=true
      return
    }
    const cases=variants.map(k=>trend.project(k,s.customers))
    cards.replaceChildren()
    footer.replaceChildren()
    cases.forEach((r,i)=>{
      const c=s[variants[i]]
      const panel=add(cards,'article','sf-card sf-'+variants[i])
      add(panel,'span','sf-tag',titles[i])
      add(panel,'strong',r.balance<0?'sf-loss':'',sign(r.balance))
      add(panel,'div','sf-small','Saldo mensual de Sengo')
      add(panel,'p','',fmt(r.orders)+' reservas a '+cash(c.price)+' · '+fmt(c.freq)+' por cliente')
      const dl=add(panel,'dl')
      for (const [label,value] of [['Retiro potencial',cash(r.ownerCash)],['Equilibrio en clientes',clients(r.breakEven)],['Clientes para la meta',clients(r.goal)]]) {
        add(dl,'dt','',label)
        add(dl,'dd','',value)
      }
    })
    const base=cases[1]
    const explanation = base.goal===null ? 'La meta de retiro no se alcanza con estos parámetros.' :
      'Con el gasto de ese mes, para retirar '+cash(s.target)+' al mes harían falta '+fmt(base.goal)+' clientes activos'+(base.goal>s.customers?' ('+fmt(base.goal-s.customers)+' adicionales).':'.')
    live.textContent='Con '+fmt(s.customers)+' clientes, el escenario base '+(base.balance<0?'deja un déficit de '+cash(-base.balance):'deja un saldo de '+cash(base.balance))+'. '+explanation
    const infrastructure=add(footer,'p','sf-infra')
    infrastructure.textContent='Escenario base · '+base.load.tier+' · '+cash(base.load.total)+' de nube en el último mes. '+(priced ? 'El costo cambia según la demanda estimada.' : 'El presupuesto manual reemplaza la estimación por uso.')
    const volume=table(footer,'Saldo mensual según la cantidad de clientes','Clientes activos')
    const counts=[...new Set([...volumes,s.customers])].sort((a,b)=>a-b)
    for (const n of counts) {
      row(volume,fmt(n),variants.map(k=>sign(trend.project(k,n).balance)),n===s.customers)
      const tr=volume.lastElementChild as HTMLTableRowElement
      const cell=tr.cells[0]
      cell.replaceChildren()
      const choose=document.createElement('button')
      choose.type='button'
      choose.className='sg-volume'
      choose.textContent=fmt(n)
      choose.setAttribute('aria-label','Proyectar '+fmt(n)+' clientes desde la tabla')
      choose.setAttribute('aria-pressed',String(n===s.customers))
      cell.append(choose)
      tr.classList.add('sg-row')
      tr.onclick=()=>{
        allInputs[0].value=String(n)
        s.customers=n
        update()
        const selected=Array.from(quick.querySelectorAll('button')).find(x=>x.getAttribute('aria-pressed')==='true')
        ;(selected ?? allInputs[0]).focus({preventScroll:true})
        quick.scrollIntoView?.({block:'start'})
      }
    }
    add(footer,'p','sf-note','Elige una fila para recalcular la proyección. La nube se ajusta al uso salvo en el presupuesto manual. Cotiza de nuevo soporte y publicidad al crecer. Los escenarios son ejemplos y pueden cambiar de orden.')
    const breakdown=table(footer,'Destino del dinero con '+fmt(s.customers)+' clientes','Por mes')
    row(breakdown,'Total pagado por clientes',cases.map(r=>cash(r.gross)))
    row(breakdown,'Para los prestadores',cases.map(r=>cash(r.provider)))
    row(breakdown,'Comisión de Sengo · '+fmt(s.fee)+' %',cases.map(r=>cash(r.fees)),true)
    row(breakdown,'Cobro con tarjeta e IVA',cases.map(r=>cash(-r.card)))
    row(breakdown,'Verificación y abonos',cases.map(r=>cash(-r.variable)))
    row(breakdown,'Nube',cases.map(r=>cash(-r.load.total)))
    row(breakdown,'Publicidad y atención adicionales',cases.map(r=>cash(-r.operation-r.acquisition)))
    row(breakdown,'Otros costos fijos',cases.map(r=>cash(-r.fixed+r.load.total+r.operation+r.acquisition)))
    row(breakdown,'Saldo de Sengo',cases.map(r=>sign(r.balance)),true)
    row(breakdown,'Posible retiro del socio',cases.map(r=>cash(r.ownerCash)))
    row(breakdown,'Aporte por reserva antes de fijos',cases.map(r=>cash(r.unit)))
    const note=add(footer,'div','sf-criteria')
    add(note,'h3','','Cómo leer las cifras')
    add(note,'p','','El retiro usa el '+fmt(s.owner)+' % del saldo positivo después de reinvertir el '+fmt(s.retain)+' %. Una pérdida queda a cargo del negocio. El retiro es una referencia antes de impuestos personales y depende de la caja disponible.')
    add(note,'p','','Se descuentan '+cash(s.verification)+' de verificación y '+cash(s.transfer)+' de transferencia por reserva. El anexo original presupuestaba cantidades fijas de verificaciones y abonos. Aquí ambos costos cambian al variar las reservas. Se redondean hacia abajo las reservas fraccionarias.')
    add(note,'p','','Cada mes incluye soporte de '+cash(s.support)+', dominio de '+cash(Math.round(s.domain/12))+', captación fija de '+cash(s.marketing)+' y otros por '+cash(s.other)+'. Se suman nube, banco y gastos adicionales. El equilibrio en clientes y la meta de retiro mantienen el presupuesto del último mes. La curva recalcula el gasto de cada mes.')
    add(note,'p','',variants.map((k,i)=>titles[i]+' · '+fmt(s[k].card)+' % + IVA por cobro y '+cash(s[k].bank)+' fijos al mes').join('  /  ')+'.')
    add(note,'p','','Estimación de operación, sujeta a cotización. Solo se descuentan los gastos ingresados. Revisa impuestos, remuneraciones, desarrollo, contracargos, devoluciones y capital de trabajo antes de repartir el saldo.')
  }
  update()
}
