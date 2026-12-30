PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  fee INTEGER NOT NULL CHECK(fee BETWEEN 0 AND 100)
) STRICT;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('client', 'provider', 'admin')),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT NOT NULL,
  birth TEXT NOT NULL,
  verified INTEGER NOT NULL CHECK(verified IN (0, 1)),
  createdAt TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  price INTEGER NOT NULL CHECK(price BETWEEN 1 AND 9999999),
  active INTEGER NOT NULL CHECK(active IN (0, 1))
) STRICT;

CREATE TABLE IF NOT EXISTS areas (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL CHECK(active IN (0, 1))
) STRICT;

-- En la demo cada reserva representa un cargo simulado. Una cancelación lo
-- revierte íntegramente. Los importes se congelan al crear la reserva.
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  clientId TEXT NOT NULL REFERENCES users(id),
  providerId TEXT REFERENCES users(id),
  serviceId TEXT NOT NULL REFERENCES services(id),
  areaId TEXT NOT NULL REFERENCES areas(id),
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  price INTEGER NOT NULL CHECK(price > 0),
  commission INTEGER NOT NULL CHECK(commission BETWEEN 0 AND price),
  card TEXT NOT NULL CHECK(card IN ('credit', 'debit')),
  status TEXT NOT NULL CHECK(status IN ('pending', 'accepted', 'completed', 'cancelled')),
  createdAt TEXT NOT NULL,
  completedAt TEXT,
  cancelledBy TEXT REFERENCES users(id),
  paid INTEGER NOT NULL DEFAULT 0 CHECK(paid IN (0, 1)),
  rating INTEGER CHECK(rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  CHECK((status = 'completed') = (completedAt IS NOT NULL)),
  CHECK((status = 'cancelled') = (cancelledBy IS NOT NULL)),
  CHECK(status = 'completed' OR (paid = 0 AND rating IS NULL)),
  CHECK(status NOT IN ('accepted', 'completed') OR providerId IS NOT NULL)
) STRICT;

-- Los bloques de una hora son exclusivos por persona. Al cancelar se liberan.
CREATE UNIQUE INDEX IF NOT EXISTS client_slot ON bookings(clientId, date, time)
  WHERE status <> 'cancelled';
CREATE UNIQUE INDEX IF NOT EXISTS provider_slot ON bookings(providerId, date, time)
  WHERE status <> 'cancelled' AND providerId IS NOT NULL;

CREATE TABLE IF NOT EXISTS withdrawn (
  bookingId TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  providerId TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY(bookingId, providerId)
) STRICT;

CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES users(id),
  bookingId TEXT NOT NULL REFERENCES bookings(id),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0 CHECK(read IN (0, 1))
) STRICT;
