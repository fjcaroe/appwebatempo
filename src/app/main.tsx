import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ServicesProvider } from '../shared/services'
import { createDemoServices } from './demoServices'

declare const PORTABLE: boolean

const services = createDemoServices(PORTABLE)
createRoot(document.getElementById('root')!).render(
  <ServicesProvider value={services}><App /></ServicesProvider>
)
