import { addDays, clock, daytimeIso } from './calendar.mjs'

export function seed(db, instant) {
  db.exec(`
    DELETE FROM notices;
    DELETE FROM bookings;
    DELETE FROM users;
    DELETE FROM services;
    DELETE FROM areas;
    DELETE FROM settings;
    INSERT INTO settings VALUES (1, 12);
    INSERT INTO services VALUES
      ('s1', 'Asistencia personal', 24990, 1),
      ('s2', 'Acompañamiento', 19990, 1),
      ('s3', 'Gestión de trámites', 29990, 1);
    INSERT INTO areas VALUES
      ('area1', 'Providencia', 1),
      ('area2', 'Ñuñoa', 1),
      ('area3', 'San Miguel', 1),
      ('area4', 'Vitacura', 1);
  `)
  const { today, now } = clock(instant)
  const minutesAgo = (minutes) => new Date(instant.getTime() - minutes * 60000).toISOString()
  const people = [
    ['c1', 'client', 'Valentina Rojas', '1993-07-18', 80],
    ['p1', 'provider', 'Martín Silva', '1988-05-04', 89],
    ['p2', 'provider', 'Camila Soto', '1994-09-12', 67],
    ['p3', 'provider', 'Diego López', '1995-01-17', 0],
    ['a1', 'admin', 'Antonia Fuentes', '1986-02-27', 90],
    ['c2', 'client', 'Matías Vidal', '1980-07-16', 50],
    ['c3', 'client', 'Josefina Díaz', '1998-01-28', 50],
    ['c4', 'client', 'Gabriel Herrera', '1985-03-07', 47],
    ['c5', 'client', 'Claudia Castro', '1979-02-13', 40],
    ['c6', 'client', 'Nicolás Pérez', '1990-10-05', 1],
    ['c7', 'client', 'Paula Vera', '1986-12-20', 0],
  ]
  const addPerson = db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  people.forEach(([id, role, name, birth, ageDays], idx) => {
    const email =
      name.normalize('NFD').replace(/\p{M}/gu, '').replace(' ', '.').toLowerCase() + '@example.test'
    const created = ageDays ? daytimeIso(addDays(today, -ageDays), '08:00') : minutesAgo(30)
    addPerson.run(
      id,
      role,
      name,
      email,
      '+569000000' + String(idx + 1).padStart(2, '0'),
      birth,
      Number(id !== 'p3'),
      created,
    )
  })

  const monday = addDays(today, -(new Date(today).getUTCDay() + 6) % 7)
  const history = [
    [-18, '10:00', 'c1', 'p1', 1, 1, 5, 'Muy puntual y atento.'],
    [-13, '16:00', 'c3', 'p2', 2, 2, 5, 'La coordinación fue muy sencilla.'],
    [-12, '11:00', 'c4', 'p1', 3, 2, 4, 'Buena experiencia.'],
    [-10, '10:00', 'c5', 'p2', 1, 3, 5, 'Excelente atención.'],
    [-8, '09:00', 'c4', 'p1', 2, 1, 5, 'Martín cumplió con todo lo acordado.'],
    [-6, '17:00', 'c2', 'p2', 3, 3, 4, 'Muy amable.'],
    [-5, '14:00', 'c1', 'p2', 1, 2, 5, 'Camila me ayudó en cada paso.'],
    [-4, '11:00', 'c3', 'p1', 1, 1, 5, 'Un servicio impecable.'],
    [-3, '15:00', 'c4', 'p2', 3, 3, 5, 'Todo salió muy bien.'],
    [-2, '13:00', 'c5', 'p1', 2, 2, 5, 'Se agradece la puntualidad.'],
    [-1, '10:00', 'c2', 'p1', 3, 3, 5, 'Excelente disposición.'],
    [-1, '13:00', 'c3', 'p2', 1, 1, 5, 'Llegó a la hora convenida.'],
    [-1, '16:00', 'c1', 'p1', 2, 2, null, ''],
    [0, '09:00', 'c2', 'p1', 1, 1, 5, 'Muy buena atención.'],
    [0, '11:00', 'c4', 'p2', 3, 2, null, ''],
    [0, '14:00', 'c5', 'p1', 2, 3, 5, 'Muy recomendable.'],
  ]
  const next = [
    [3, '17:00', 'c2', 'p1', 3, 1],
    [2, '16:00', 'c3', 'p2', 1, 2],
    [2, '13:00', 'c4', null, 1, 3],
    [1, '15:00', 'c6', null, 2, 2],
    [1, '11:00', 'c7', null, 1, 1],
  ]
  const insert = db.prepare(`INSERT INTO bookings
    (id,clientId,providerId,serviceId,areaId,date,time,price,commission,card,status,createdAt,completedAt,paid,rating,comment)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  const prices = db.prepare('SELECT price FROM services ORDER BY rowid').all()
  let counter = 1000
  for (const [days, time, clientId, providerId, service, area, rating = null, comment = ''] of [
    ...history,
    ...next,
  ]) {
    const date = addDays(today, days)
    const done = days <= 0
    const end = String(Number(time.slice(0, 2)) + 1).padStart(2, '0') + ':00'
    if (days === 0 && end > now) continue
    const price = prices[service - 1].price
    const completedAt = done ? daytimeIso(date, end) : null
    const status = done ? 'completed' : providerId ? 'accepted' : 'pending'
    const createdAt = done
      ? daytimeIso(date, '08:00')
      : minutesAgo(5 * (1001 + history.length + next.length - counter))
    const id = 'AT-' + ++counter
    insert.run(
      id,
      clientId,
      providerId,
      's' + service,
      'area' + area,
      date,
      time,
      price,
      Math.round(price * 0.12),
      counter % 2 ? 'credit' : 'debit',
      status,
      createdAt,
      completedAt,
      Number(done && date < monday),
      rating,
      comment,
    )
    if (status === 'accepted') {
      const providerName = people.find(([key]) => key === providerId)[2]
      db.prepare('INSERT INTO notices VALUES (?,?,?,?,?,?,1)').run(
        'mail-' + counter,
        clientId,
        id,
        'Reserva confirmada · ' + id,
        providerName +
          ' aceptó tu solicitud para el ' +
          date.split('-').reverse().join('/') +
          ' a las ' +
          time +
          '.',
        minutesAgo(5),
      )
    }
  }
}
