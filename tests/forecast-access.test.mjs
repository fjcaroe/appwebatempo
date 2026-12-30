import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from '../scripts/coverage-client.mjs'
import { JSDOM } from 'jsdom'
import { createElement as h, act } from 'react'
import { createRoot } from 'react-dom/client'

// Compilar el componente real con las dos variantes de la aplicación, sin conectarse a QA.
async function component(pilot) {
  const output = await build({
    entryPoints: ['src/features/forecast/PrivateForecast.tsx'], bundle: true, write: false,
    format: 'cjs', platform: 'node', jsx: 'automatic', target: 'es2022',
    define: { PILOT: String(pilot) }, external: ['react','react/jsx-runtime'],
    loader: { '.css': 'empty' },
  })
  const { createRequire } = await import('node:module')
  const mod = { exports: {} }
  Function('require','module','exports',output.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports)
  return mod.exports.default
}

const assumptions = {
  customers: 40, cloud: 20000, support: 25000, domain: 12000, marketing: 0, other: 0,
  verification: 10, transfer: 15, owner: 50, retain: 20, target: 100000, fee: 12,
  adverse:{freq:1,price:10000,card:3,bank:3000},
  base:{freq:1,price:14000,card:2.7,bank:0},
  favorable:{freq:2,price:17000,card:2.7,bank:0}
}

test('solo el perfil administrador habilitado en el piloto monta el simulador privado', async () => {
  const [Pilot, Demo] = await Promise.all([component(true),component(false)])
  const { window } = new JSDOM('<main></main>', {url:'https://example.invalid/'})
  const previous = [globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]
  Object.assign(globalThis,{window,document:window.document,IS_REACT_ACT_ENVIRONMENT:true})
  const host = window.document.querySelector('main')
  const root = createRoot(host)
  const show = async (View, role, allowed, actorId='A') => {
    const actor={role,id:'A'}
    const state={actorId,...(allowed ? {privateForecast:assumptions} : {})}
    await act(async()=>{root.render(h(View,{state,actor}))})
  }
  try {
    for(const args of [[Demo,'admin',true],[Pilot,'admin',false],[Pilot,'provider',true],
      [Pilot,'client',true],[Pilot,'admin',true,'different'],[Pilot,'admin',true,null]]){
      await show(...args)
      assert.equal(host.querySelector('summary'),null)
    }
    await show(Pilot,'admin',true)
    assert.match(host.querySelector('summary').textContent,/Simulador de ingresos/)
    const toggle = host.querySelector('details')
    await act(async()=>{
      toggle.open=true
      toggle.dispatchEvent(new window.Event('toggle'))
    })
    assert.equal(host.querySelectorAll('article').length,3)
    assert.match(host.textContent,/Infraestructura/)
    await show(Pilot,'provider',false)
    assert.equal(host.textContent,'')
    await show(Pilot,'admin',true)
    assert.equal(host.querySelector('details').open,false)
    await show(Pilot,'admin',false)
    assert.equal(host.textContent,'')
    assert.equal(window.localStorage.length+window.sessionStorage.length,0)
  } finally {
    await act(async()=>root.unmount())
    window.close()
    ;[globalThis.window,globalThis.document,globalThis.IS_REACT_ACT_ENVIRONMENT]=previous
  }
})
