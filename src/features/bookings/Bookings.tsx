import { useState } from 'react'
import { BookingDialog } from './BookingDialog'
import { History } from './BookingHistory'
import { Earnings } from './Earnings'
import { Mailbox } from './Mailbox'
import type { Dialog, Open, Props } from './bookingViews'
import './bookings.css'

function Workspace(props: Props) {
  const { page, focusId } = props
  const [dialog, setDialog] = useState<Dialog | null>(
    focusId ? { view: page === 'bandeja' ? 'request' : 'detail', id: focusId } : null,
  )
  const open: Open = (view, id) => setDialog({ view, id })
  return (
    <div className="bookings">
      {page === 'bandeja' ? (
        <Mailbox {...props} open={open} />
      ) : page === 'ingresos' ? (
        <Earnings {...props} open={open} />
      ) : (
        <History {...props} open={open} />
      )}
      {dialog && (
        <BookingDialog
          {...props}
          key={dialog.view + dialog.id}
          dialog={dialog}
          open={open}
          close={() => setDialog(null)}
        />
      )}
    </div>
  )
}

export default function Bookings(props: Props) {
  return <Workspace key={[props.actor.id, props.page, props.focusId].join('-')} {...props} />
}
