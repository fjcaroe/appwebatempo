// Solo se informa la familia del dato. Nunca devolver ni registrar una coincidencia.
const patterns = [
  ['clave privada', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
  ['Supabase', /\bsb_(?:secret_[\w-]{20,}|publishable_[\w-]{21,})/],
  ['JWT', /\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{16,}/],
  ['Mercado Pago', /\b(?:APP_USR|TEST)-[\w-]{20,}/],
  ['GitHub', /\b(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_\w{40,})/],
  ['Google Cloud', /\bAIza[\w-]{35}/],
  ['AWS', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['token de API', /\b(?:sk-(?:proj-)?|sk_live_|xox[baprs]-)[\w-]{24,}/],
  ['URL con contraseña', /\b(?:postgres(?:ql)?|https?|mongodb(?:\+srv)?|mysql):\/\/[^/\s:@]+:[^/\s@]+@/i],
  ['credencial literal', /\b(?:ATEMPO_ACCESS_KEY|SUPABASE_SERVICE_ROLE_KEY|MP_TEST_ACCESS_TOKEN|SONAR_TOKEN|api[_-]?key|client[_-]?secret|access[_-]?token|private[_-]?key|_authToken)["']?\s*[:=]\s*["']?[\w.+/~-]{20,}/i],
]

export function credentialKind(content) {
  return patterns.find(([, pattern]) => pattern.test(content))?.[0]
}
