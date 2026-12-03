PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS wards (
  id TEXT PRIMARY KEY CHECK (id IN ('A','B','C')),
  name TEXT NOT NULL,
  min_reserve INTEGER NOT NULL CHECK (min_reserve = 1),
  is_demo INTEGER NOT NULL DEFAULT 1 CHECK (is_demo = 1)
) STRICT;

CREATE TABLE IF NOT EXISTS ward_distances (
  from_ward TEXT NOT NULL REFERENCES wards(id),
  to_ward TEXT NOT NULL REFERENCES wards(id),
  minutes INTEGER NOT NULL CHECK (minutes > 0),
  PRIMARY KEY (from_ward, to_ward),
  CHECK (from_ward <> to_ward)
) STRICT;

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  ward_id TEXT NOT NULL REFERENCES wards(id),
  status TEXT NOT NULL CHECK (status IN ('avail','reserved','inuse','cleaning','repair')),
  used_by TEXT REFERENCES wards(id),
  source_ward TEXT REFERENCES wards(id),
  current_request TEXT REFERENCES reservations(id),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  is_demo INTEGER NOT NULL DEFAULT 1 CHECK (is_demo = 1),
  CHECK (
    (status = 'reserved' AND used_by IS NOT NULL AND source_ward IS NOT NULL AND current_request IS NOT NULL)
    OR (status = 'inuse' AND used_by IS NOT NULL)
    OR (status IN ('avail','cleaning','repair') AND used_by IS NULL AND source_ward IS NULL AND current_request IS NULL)
  )
) STRICT;

CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  target_ward TEXT NOT NULL REFERENCES wards(id),
  source_ward TEXT NOT NULL REFERENCES wards(id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 5),
  cross_only INTEGER NOT NULL CHECK (cross_only IN (0,1)),
  created_at TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 1 CHECK (is_demo = 1)
) STRICT;

CREATE TABLE IF NOT EXISTS reservation_items (
  reservation_id TEXT NOT NULL REFERENCES reservations(id),
  device_id TEXT NOT NULL REFERENCES devices(id),
  status TEXT NOT NULL CHECK (status IN ('reserved','inuse','cancelled','returned')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (reservation_id, device_id)
) STRICT;

-- 最後一道資料庫防線：同一設備只能有一筆進行中的預約／借用。
CREATE UNIQUE INDEX IF NOT EXISTS one_active_reservation_per_device
  ON reservation_items(device_id) WHERE status IN ('reserved','inuse');

-- 此表只記錄教學種子位置與人工登錄；絕不混入 BLE 觀測。
CREATE TABLE IF NOT EXISTS manual_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id),
  area TEXT NOT NULL CHECK (area IN ('A 病房','B 病房','C 病房','走廊','清潔室','維修室')),
  source TEXT NOT NULL CHECK (source IN ('teaching_seed','manual')),
  recorded_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS manual_location_latest ON manual_locations(device_id, id DESC);

-- 僅預留資料結構，本階段不寫入、不推定位置，也不產生假訊號。
CREATE TABLE IF NOT EXISTS ble_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  observation_id TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL REFERENCES devices(id),
  gateway_id TEXT NOT NULL,
  rssi INTEGER NOT NULL CHECK (rssi BETWEEN -127 AND 0),
  observed_at TEXT NOT NULL,
  received_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  device_id TEXT REFERENCES devices(id),
  reservation_id TEXT REFERENCES reservations(id),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 1 CHECK (is_demo = 1)
) STRICT;
