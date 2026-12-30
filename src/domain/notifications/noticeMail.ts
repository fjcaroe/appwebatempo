import type { Notice, User } from '../types'

export const noticeSender = 'Sengo QA <avisos@sengo.invalid>'

// Un solo buzón, sin nombres, listas ni separadores de cabeceras. El piloto
// conserva el destino del aviso y nunca recurre al correo de autenticación.
function validMailbox(value?: string | null): value is string {
  if (!value || value.length > 254 || /[^\x21-\x7e]/.test(value)) return false
  const [local, domain, extra] = value.split('@')
  if (extra !== undefined || !domain?.includes('.') || !local || local.length > 64) return false
  return local.split('.').every(part => /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/i.test(part)) &&
    domain.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
}

export function recipientFor(notice: Notice, actor: Pick<User, 'id' | 'email'>, pilot: boolean) {
  const to = pilot ? notice.mailTo : actor.email
  return notice.userId === actor.id && validMailbox(to) ? to : null
}

function base64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
}

// Cada palabra codificada de la cabecera cabe en una línea de 78 caracteres,
// incluido «Subject». Evitamos separar los bytes de una letra o un emoji.
function encodeSubject(subject: string) {
  const utf8 = new TextEncoder()
  const parts: string[] = []
  let bytes: number[] = []
  const clean = subject.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()
  for (const char of clean || 'Aviso de Sengo') {
    const next = utf8.encode(char)
    if (bytes.length + next.length > 42) {
      parts.push(btoa(String.fromCharCode(...bytes)))
      bytes = []
    }
    bytes.push(...next)
  }
  parts.push(btoa(String.fromCharCode(...bytes)))
  return parts.map(part => '=?UTF-8?B?' + part + '?=').join('\r\n ')
}

export function noticeMessage(notice: Notice, to: string) {
  const date = new Date(notice.createdAt)
  if (!validMailbox(to) || !Number.isFinite(date.getTime())) throw Error('No se puede crear este correo de prueba.')
  const body = new TextEncoder().encode(notice.body.replace(/\r\n?|\n/g, '\r\n'))
  const lines: string[] = []
  // 57 octetos producen 76 caracteres Base64 sin relleno entre líneas.
  for (let i = 0; i < body.length; i += 57) lines.push(base64(body.subarray(i, i + 57)))
  return [
    'From: ' + noticeSender,
    'To: ' + to,
    'Date: ' + date.toUTCString().replace('GMT', '+0000'),
    'Subject: ' + encodeSubject(notice.subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...lines,
    '',
  ].join('\r\n')
}
