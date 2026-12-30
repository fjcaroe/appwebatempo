import { forecast } from '../src/domain/forecast/forecast.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { build } from '../scripts/coverage-client.mjs'

const output = await build({
  stdin: { contents: "export {mountForecast} from './src/features/forecast/forecastView'", resolveDir:process.cwd() },
  platform:'node', bundle:true, write:false, format:'esm', target:'es2022'
})
const { mountForecast } = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].contents).toString('base64'))
// Datos sintéticos. Los supuestos efectivos llegan únicamente en el estado autorizado.
const model = {
  customers:100, fee:10, target:150000, cloud:40000, support:25000, other:5000,
  marketing:9000, domain:12000, verification:50, transfer:100, owner:100, retain:0,
  adverse:{freq:1,price:10000,card:3,bank:30000},
  base:{freq:1,price:20000,card:2.5,bank:0},
  favorable:{freq:2,price:25000,card:2,bank:0}
}

test('redondea por transacción y separa ventas, comisiones, gastos y retiro',()=>{
  const result = forecast(model,'base')
  assert.equal(result.card,59500)
  assert.equal(result.provider,1800000)
  assert.equal(result.unit,1255)
  assert.equal(result.fixed,80000)
  assert.equal(result.balance,45500)
  assert.equal(forecast({...model,owner:50,retain:20},'base').ownerCash,18200)
  assert.equal(forecast(model,'adverse',0).balance,-110000)
  assert.equal(forecast(model,'adverse',0).ownerCash,0)
  assert.equal(forecast({...model,fee:0},'adverse').breakEven,null)
  assert.equal(forecast({...model,retain:100},'base').goal,null)
})
test('umbral de equilibrio y meta personal son mínimos enteros',()=>{
  for(const id of ['adverse','base','favorable']){
    for(const freq of [1,1.25,1.37,2]){
      const s={...model,owner:40,retain:15,[id]:{...model[id],freq}}
      const {goal,breakEven}=forecast(s,id)
      assert.ok(forecast(s,id,goal).ownerCash>=s.target)
      assert.ok(forecast(s,id,goal-1).ownerCash<s.target)
      assert.ok(forecast(s,id,breakEven).balance>=0)
      assert.ok(forecast(s,id,breakEven-1).balance<0)
    }
  }
})
test('interacción sin persistencia, con errores de entrada y restablecimiento',()=>{
  const {window}=new JSDOM('<main></main>')
  const previous=globalThis.document
  try {
    globalThis.document=window.document
    const root=window.document.querySelector('main')
    mountForecast(root,model)
    assert.equal(root.querySelectorAll('article').length,3)
    const field=root.querySelector('input')
    field.value='-1'
    field.dispatchEvent(new window.Event('input'))
    assert.equal(root.querySelector('.sf-results').hidden,true)
    root.querySelector('[aria-label="Calcular para 500 clientes"]').click()
    assert.equal(root.querySelector('.sf-results').hidden,false)
    assert.equal(field.value,'500')
    root.querySelector('.sf-actions button').click()
    assert.equal(root.querySelector('input').value,'100')
    assert.equal(model.customers,100)
    const choose = text => Array.from(root.querySelectorAll('.sf-choice button')).find(b=>b.textContent===text).click()
    choose('Pro · Medium')
    assert.match(root.querySelector('.sf-scale-table').textContent,/US\$75/)
    assert.equal(root.querySelector('.sf-base strong').textContent,'+$500')
    choose('Free · pruebas')
    const space=root.querySelectorAll('.sf-scale input')[2]
    space.value='401'
    space.dispatchEvent(new window.Event('input'))
    assert.match(root.querySelector('.sf-scale .sf-criteria').textContent,/Prepara el paso a Pro/)
    choose('Usar presupuesto manual')
    assert.equal(root.querySelector('.sf-base strong').textContent,'+$45.500')
  } finally {
    if(previous===undefined)delete globalThis.document
    else globalThis.document=previous
    window.close()
  }
})
