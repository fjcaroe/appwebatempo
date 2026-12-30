import type { ReactNode } from 'react'
import type { ScreenProps } from '../../shared/ScreenProps'
import './admin.css'
import Operations from './Operations'
import { Overview } from './Overview'
import { People } from './People'
import { Settings } from './Settings'

export default function Admin({ children, ...props }: ScreenProps & { page: string; children?: ReactNode }) {
  return (
    <div className="admin">
      {children}
      {props.page === 'operacion' && props.state.actorId ? (
        <Operations {...props} />
      ) : props.page === 'personas' ? (
        <People {...props} />
      ) : props.page === 'configuracion' ? (
        <Settings {...props} />
      ) : (
        <Overview {...props} />
      )}
    </div>
  )
}
