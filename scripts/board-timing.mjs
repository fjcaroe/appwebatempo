// Se ejecuta en Chrome. El segundo cuadro da una oportunidad de pintar, no
// mide la salida física del monitor. Las dos marcas de DOM son observaciones
// de cambios, no mediciones del tiempo de CPU de React.
export function observeBoardUI({ initial = false, title }) {
  const menu = () => [...document.querySelectorAll('nav[aria-label="Principal"] button')]
    .find(button => button.textContent.startsWith('Mural'))
  const offer = () => [...document.querySelectorAll('.board-card .board-bottom button:enabled')]
    .find(button => button.textContent.trim() === 'Hacer una oferta' &&
      (!title || button.closest('article').getAttribute('aria-label') === title))
  const hour = () => document.querySelector('dialog[open] .board-hours button:enabled')
  const times = {}
  let observer, frame

  function hit(button) {
    const box = button.getBoundingClientRect()
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return button.matches(':enabled') && button.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && button.contains(target)
  }

  function watch(find, key) {
    function ready() {
      const button = find()
      if (!button || !hit(button)) {
        frame = requestAnimationFrame(ready)
        return
      }
      times[key + 'Ready'] = performance.now()
      if (initial) {
        performance.mark('menuDom', { startTime: times.menuDom })
        performance.mark('menuReady', { startTime: times.menuReady })
      }
    }
    function mounted() {
      const button = find()
      if (!button) return
      times[key + 'Dom'] = performance.now()
      observer.disconnect()
      frame = requestAnimationFrame(() => {
        if (!hit(button)) button.scrollIntoView({ block: 'center', behavior: 'instant' })
        frame = requestAnimationFrame(ready)
      })
    }
    observer = new MutationObserver(mounted)
    observer.observe(document, { childList: true, subtree: true, attributes: true })
  }

  function click(event) {
    if (!event.isTrusted) return
    const now = performance.now()
    const button = event.target.closest('button')
    if (button && button === menu()) {
      times.boardClick = now
      watch(offer, 'board')
    } else if (button && button === offer()) {
      times.offerClick = now
      watch(hour, 'offer')
    }
  }
  if (initial) watch(menu, 'menu')
  else document.addEventListener('click', click, true)
  return {
    times,
    stop() {
      document.removeEventListener('click', click, true)
      observer?.disconnect()
      cancelAnimationFrame(frame)
    },
  }
}

// Debe partir fuera del mural y sin ofertas pendientes que cambien la pestaña
// inicial. Deja el formulario abierto. Nunca envía la oferta.
export async function measureBoardClick(page, title) {
  const menu = page.locator('nav[aria-label="Principal"]').getByRole('button', { name: /^Mural/ })
  const scope = title ? page.getByRole('article', { name: title, exact: true }) : page
  const offer = scope.getByRole('button', { name: 'Hacer una oferta', exact: true, disabled: false }).first()
  const hour = page.locator('dialog[open] .board-hours button:enabled').first()
  const watcher = await page.evaluateHandle(observeBoardUI, { title })
  try {
    await menu.click()
    await page.waitForFunction(w => w.times.boardReady, watcher)
    await offer.click()
    await page.waitForFunction(w => w.times.offerReady, watcher)
    const t = await watcher.evaluate(w => w.times)
    if (await hour.getAttribute('aria-pressed') !== 'false') throw new Error('Hora ya seleccionada')
    await hour.click()
    if (await hour.getAttribute('aria-pressed') !== 'true') throw new Error('No se seleccionó la hora')
    return {
      boardDomMs: t.boardDom - t.boardClick,
      boardPaintMs: t.boardReady - t.boardDom,
      autoMs: t.offerClick - t.boardReady,
      offerDomMs: t.offerDom - t.offerClick,
      offerPaintMs: t.offerReady - t.offerDom,
      totalMs: t.offerReady - t.boardClick,
    }
  } finally {
    await watcher.evaluate(w => w.stop())
    await watcher.dispose()
  }
}
