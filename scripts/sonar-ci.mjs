import { appendFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

const host = 'http://127.0.0.1:9000'
const key = 'sengo-qa'
const basic = password => 'Basic ' + Buffer.from('admin:' + password).toString('base64')
const mask = value => console.log('::add-mask::' + value)

async function request(path, authorization, fields) {
  const response = await fetch(host + '/api/' + path, {
    ...(fields && { method: 'POST', body: new URLSearchParams(fields) }),
    headers: { authorization },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('SonarQube ' + path.split('?')[0] + ' HTTP ' + response.status)
  if (response.status !== 204) return response.json()
}

async function ready() {
  for (let attempt = 0; attempt < 90; attempt++) {
    const result = await request('system/status', '').catch(() => null)
    if (result?.status === 'UP') return
    await wait(2000)
  }
  throw new Error('SonarQube no inició dentro de 3 minutos')
}

async function initialize() {
  await ready()
  // La imagen oficial inicia con la cuenta bootstrap. Rotarla antes de crear el proyecto.
  const login = 'admin'
  const password = randomBytes(28).toString('hex') + 'Q!7a'
  mask(password)
  await request('users/change_password', basic(login), { login, previousPassword: login, password })
  const auth = basic(password)
  await request('projects/create', auth, { project: key, name: 'Sengo', visibility: 'private' })
  const { token } = await request('user_tokens/generate', auth, {
    name: 'ci', type: 'PROJECT_ANALYSIS_TOKEN', projectKey: key,
  })
  if (!token || !/^[\w-]+$/.test(token)) throw new Error('Token de análisis inválido')
  mask(token)
  appendFileSync(process.env.GITHUB_OUTPUT, 'token=' + token + '\nreport=' + password + '\n')
}

async function summary() {
  const metrics = {
    bugs: 'Errores', vulnerabilities: 'Vulnerabilidades', security_hotspots: 'Puntos de revisión',
    code_smells: 'Problemas de mantenibilidad', blocker_violations: 'Bloqueantes',
    coverage: 'Cobertura (%)', duplicated_lines_density: 'Duplicación (%)',
  }
  const query = new URLSearchParams({ component: key, metricKeys: Object.keys(metrics).join(',') })
  const auth = basic(process.env.SONAR_REPORT_PASSWORD)
  const { component } = await request('measures/component?' + query, auth)
  const values = new Map(component.measures.map(m => [m.metric, m.value]))
  const rows = Object.entries(metrics).map(([id, name]) => '| ' + name + ' | ' + (values.get(id) ?? '—') + ' |')
  console.log(rows.join('\n'))
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    ['## SonarQube · análisis completo', '', '| Métrica | Resultado |', '| --- | ---: |', ...rows, ''].join('\n'))
  if (values.get('blocker_violations') !== '0' || values.get('vulnerabilities') !== '0') {
    for (const filter of ['severities=BLOCKER', 'types=VULNERABILITY']) {
      const { issues } = await request('issues/search?componentKeys=' + key + '&resolved=false&' + filter, auth)
      for (const issue of issues) console.log(issue.rule, issue.component, issue.line)
    }
    throw new Error('Revisar bloqueantes o vulnerabilidades de SonarQube antes de publicar')
  }
}

if (process.argv[2] === 'init') await initialize()
else if (process.argv[2] === 'summary') await summary()
else throw new Error('Usar init o summary')
