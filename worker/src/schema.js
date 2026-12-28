// The tables. Every statement can run again harmlessly, and does, the first time each copy of the Worker wakes up.
export const SCHEMA = [
  // one row per address. status: active, unsubscribed
  `CREATE TABLE IF NOT EXISTS subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'active',
    frequency TEXT NOT NULL DEFAULT 'daily', token_version INTEGER NOT NULL DEFAULT 1, last_event INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, confirmed_at TEXT, unsubscribed_at TEXT, updated_at TEXT NOT NULL)`,
  // the bills someone follows, and the states (or US, for all) whose new bills and new laws they want to hear of
  `CREATE TABLE IF NOT EXISTS follows (subscriber_id INTEGER NOT NULL, bill_id TEXT NOT NULL, PRIMARY KEY (subscriber_id, bill_id))`,
  `CREATE TABLE IF NOT EXISTS watches (subscriber_id INTEGER NOT NULL, state TEXT NOT NULL, PRIMARY KEY (subscriber_id, state))`,
  // a sign-up waiting for its confirmation link. Only the link's hash is kept
  `CREATE TABLE IF NOT EXISTS pending (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)`,
  // what happened to the bills, kept 30 days
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, bill_id TEXT NOT NULL, state TEXT NOT NULL, kind TEXT NOT NULL,
    data TEXT NOT NULL, UNIQUE (date, bill_id, kind))`,
  `CREATE INDEX IF NOT EXISTS events_date ON events (date)`,
  // which emails went out, so a second run on the same day sends nothing twice
  `CREATE TABLE IF NOT EXISTS digests (subscriber_id INTEGER NOT NULL, date TEXT NOT NULL, items INTEGER NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY (subscriber_id, date))`,
  // limits on the sign-up form. The keys are hashes, not addresses
  `CREATE TABLE IF NOT EXISTS throttle (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at TEXT NOT NULL)`,
  // emails kept instead of sent, when EMAIL_MODE is "log"
  `CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, to_addr TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, html TEXT NOT NULL)`,
  // the signing secret, the bill names, the time of the last publish
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
];
