// Solo lectura. No se aceptan credenciales por argumentos ni se imprime
// información del vendedor, el comprador o las respuestas del proveedor.
import { createMercadoPago } from '../deploy/mercadopago.mjs'

export async function checkPaymentSandbox(args, env, request = fetch) {
  if (args.length !== 1 || args[0] !== '--qa') {
    return { code: 2, message: 'Uso: node scripts/check-payment-sandbox.mjs --qa' }
  }
  const token = env.MP_TEST_ACCESS_TOKEN
  const payerEmail = env.MP_TEST_PAYER_EMAIL
  if (!token || !payerEmail) {
    return { code: 2, message: 'Falta configurar el vendedor y el comprador de prueba. Sin consultas externas.' }
  }
  try {
    const gateway = createMercadoPago({
      token, payerEmail, origin: 'https://sengo-qa.stepsapp.cl', request,
    })
    if (await gateway.preflight() === true) {
      return {
        code: 0,
        message: 'Vendedor de prueba chileno y tarjetas disponibles. Se comprobó el formato del comprador y que su correo es distinto. No se creó una orden.',
      }
    }
  } catch {
    // No propagar errores de red, de configuración ni cuerpos de respuestas.
  }
  return { code: 1, message: 'No se pudo validar el entorno de prueba. Mantén Checkout Pro desactivado.' }
}

if (import.meta.main) {
  const result = await checkPaymentSandbox(process.argv.slice(2), process.env)
  console.log(result.message)
  process.exitCode = result.code
}
