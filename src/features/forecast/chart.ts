const digits = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 1 })
export const fmt = (value:number) => digits.format(value)
export const cash = (value:number) => (value < 0 ? '−' : '') + '$' + fmt(Math.abs(value))
export const signed = (value:number) => (value > 0 ? '+' : '') + cash(value)

export function el<K extends keyof HTMLElementTagNameMap>(parent:HTMLElement,tag:K,css='',text='') {
  const node = parent.ownerDocument.createElement(tag)
  if (css) node.className=css
  if (text) node.textContent=text
  parent.append(node)
  return node
}

function svg(parent:Element,tag:string,props:Record<string,string|number>,text='') {
  const node=parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [key,value] of Object.entries(props))node.setAttribute(key,String(value))
  if(text) node.textContent=text
  parent.append(node)
  return node
}
function compact(n:number) {
  const unit = Math.abs(n)>=1e12 ? 1e12 : Math.abs(n)>=1e9 ? 1e9 : Math.abs(n)>=1e6 ? 1e6 : Math.abs(n)>=1e3 ? 1e3 : 1
  return fmt(n/unit) + (unit===1e12?' bill.':unit===1e9?' mil M':unit===1e6?' M':unit===1e3?' mil':'')
}
function stepSize(span:number,parts:number){
  const raw=Math.max(1,span/parts)
  const unit=10**Math.floor(Math.log10(raw))
  return Math.ceil(raw/unit)*unit
}

// Los dos gráficos comparten el mes seleccionado y conservan una línea de cero visible.
export function plot(parent:HTMLElement, values:number[], title:string, money:boolean, choose:(i:number)=>void) {
  const frame=el(parent,'div','sg-plot')
  const head=el(frame,'div','sg-plot-head')
  el(head,'h4','',title)
  const current=el(head,'strong')
  const host=el(frame,'div','sg-svg')
  const width=420, height=204, left=money?78:49, right=width-17, top=15, bottom=height-30
  const chart=svg(host,'svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':title+' de mes 1 a '+values.length+'. Detalle en la tabla mensual.'})
  const min=Math.min(0,...values), max=Math.max(0,...values)
  const step=stepSize((max-min)||4,4)
  const low=Math.floor(min/step)*step, high=(Math.ceil(max/step)*step)||(low===0?step*4:0)
  const band=(right-left)/values.length
  const x=(i:number)=>left+(i+0.5)*band
  const y=(v:number)=>bottom-(bottom-top)*(v-low)/(high-low)
  const coords=values.map((v,i)=>x(i)+' '+y(v))
  const textStyle={'font-size':12,'font-weight':500,fill:'#526b65'}
  for(let tick=low;tick<=high;tick+=step) {
    const pos=y(tick)
    svg(chart,'line',{x1:left,x2:right,y1:pos,y2:pos,stroke:tick===0?'#9ab2ac':'#dfeae6','stroke-dasharray':tick===0?'0':'3 4'})
    svg(chart,'text',{...textStyle,x:left-7,y:pos+4,'text-anchor':'end'},(tick<0?'−':'')+compact(Math.abs(tick)))
  }
  if(!money){
    svg(chart,'path',{d:'M'+x(0)+' '+bottom+' L'+coords.join(' L')+' L'+x(values.length-1)+' '+bottom+' Z',fill:'#d7f1e6','fill-opacity':.86})
    svg(chart,'path',{d:'M'+coords.join(' L'),stroke:'#00715d','stroke-linejoin':'round','stroke-width':3.2,fill:'none'})
  }
  const cursor=svg(chart,'line',{x1:0,x2:0,y1:top,y2:bottom,stroke:'#365e54','stroke-dasharray':'3 4'})
  const marks=values.map((v,i)=>{
    const n=i+1
    if(i===0||n===values.length||n%(values.length===24?4:values.length===12?2:1)===0){
      svg(chart,'text',{...textStyle,x:x(i),y:height-8,'text-anchor':'middle'},'M'+n)
    }
    const node=money
      ? svg(chart,'rect',{x:x(i)-band*.34,y:Math.min(y(v),y(0)),width:band*.68,height:Math.abs(y(v)-y(0)),rx:Math.min(3,band*.15),fill:v<0?'#bf563e':'#08755d'})
      : svg(chart,'circle',{cx:x(i),cy:y(v),r:3.8,fill:'#fff',stroke:'#00715d','stroke-width':2.1})
    svg(node,'title',{},'Mes '+n+' · '+(money?signed(v):fmt(v)+' clientes'))
    return node
  })
  function point(e:PointerEvent|MouseEvent){
    const rect=chart.getBoundingClientRect()
    if(!rect.width) return
    const position=(e.clientX-rect.left)/rect.width*width
    choose(Math.max(0,Math.min(values.length-1,Math.floor((position-left)/band))))
  }
  host.onpointermove=e=>{ if(e.pointerType==='mouse')point(e) }
  host.onclick=point
  return (index:number)=>{
    current.textContent='M'+(index+1)+' · '+(money?signed(values[index]):fmt(values[index]))
    current.classList.toggle('sg-negative',values[index]<0)
    cursor.setAttribute('x1',String(x(index)))
    cursor.setAttribute('x2',String(x(index)))
    marks.forEach((mark,i)=>{
      if(money)mark.setAttribute('opacity',i===index?'1':'.74')
      else {
        mark.setAttribute('r',i===index?'5.6':values.length===24?'2.6':'3.8')
        mark.setAttribute('fill',i===index?'#ffcd85':'#fff')
      }
    })
  }
}
