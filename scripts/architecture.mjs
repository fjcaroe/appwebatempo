import ts from 'typescript'
import { readFileSync } from 'node:fs'
import { posix as path } from 'node:path'
import { sourceFiles } from './upload.mjs'

// Las entradas del navegador son la única capa que conoce los adaptadores concretos.
const dependencies = {
  domain: [],
  application: ['domain'],
  infrastructure: ['application', 'domain'],
  shared: ['application', 'domain'],
  features: ['application', 'domain', 'shared'],
  app: ['application', 'domain', 'shared', 'features', 'infrastructure'],
}
const browserGlobals = new Set([
  'document', 'window', 'navigator', 'sessionStorage', 'localStorage', 'fetch', 'XMLHttpRequest',
])
const unsafeHtml = new Set(['dangerouslySetInnerHTML','innerHTML','outerHTML','insertAdjacentHTML','srcdoc','srcDoc'])
const files = sourceFiles()
const modules = new Set(files)
const errors = new Set()
const graph = new Map()

function resolve(source, specifier) {
  const target = path.join(path.dirname(source), specifier)
  return [target, target + '.ts', target + '.tsx'].find(name => modules.has(name))
}

function checkDependency(file, specifier, edges) {
  const [, layer, feature] = file.split('/')
  if (!specifier.startsWith('.')) {
    if (!['app','shared','features'].includes(layer) || !['react','react-dom/client','lucide-react'].includes(specifier)) {
      errors.add(file + ' no debe importar ' + specifier)
    }
    return
  }
  const target = resolve(file, specifier)
  if (!target) return errors.add(file + ' → ruta no encontrada ' + specifier)
  const [, other, destination] = target.split('/')
  if (layer !== other && !dependencies[layer]?.includes(other)) {
    errors.add(file + ' → dependencia prohibida ' + target)
  }
  if (other === 'features' && destination === 'forecast' &&
      !(layer === 'features' && feature === destination) && file !== 'src/app/pilot.tsx') {
    errors.add('Solo el punto de entrada del piloto puede montar ' + target)
  }
  edges.add(target)
}

function checkFile(file) {
  const edges = new Set()
  graph.set(file, edges)
  if (file.endsWith('.css')) return
  const text = readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const core = /^src\/(?:domain|application)\//.test(file)
  function visit(node) {
    if ((ts.isIdentifier(node) || ts.isStringLiteral(node)) && unsafeHtml.has(node.text)) {
      errors.add(file + ' debe renderizar texto o nodos sin inyectar HTML con ' + node.text)
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) checkDependency(file, node.moduleSpecifier.text, edges)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      checkDependency(file, node.argument.literal.text, edges)
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const argument = node.arguments[0]
      if (argument && ts.isStringLiteral(argument)) checkDependency(file, argument.text, edges)
      else errors.add('Importación no verificable en ' + file)
    }
    if (ts.isIdentifier(node) && (core && browserGlobals.has(node.text) ||
        file.startsWith('src/features/') && ['fetch','sessionStorage','localStorage'].includes(node.text))) {
      errors.add(file + ' debe usar un servicio para acceder a ' + node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const visited = new Set()
const pending = new Set()
function walk(file) {
  if (pending.has(file)) {
    errors.add('Ciclo de dependencias: ' + [...pending, file].join(' → '))
    return
  }
  if (visited.has(file)) return
  pending.add(file)
  for (const target of graph.get(file) ?? []) walk(target)
  pending.delete(file)
  visited.add(file)
}

files.forEach(checkFile)
for (const entry of ['src/app/main.tsx', 'src/app/pilot.tsx']) walk(entry)
for (const file of files) {
  if (!visited.has(file)) errors.add('Módulo sin uso: ' + file)
}
if (errors.size) {
  console.error([...errors].join('\n'))
  process.exitCode = 1
} else {
  console.log('Arquitectura verificada en ' + files.length + ' archivos de Sengo')
}
