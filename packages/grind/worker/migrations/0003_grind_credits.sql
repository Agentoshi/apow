-- Prepaid grinds. One x402 payment buys a pack; each grind then spends one credit
-- without waiting for an on-chain settlement. Only a hash of the bearer token is stored.
CREATE TABLE IF NOT EXISTS grind_credits (
  token_hash TEXT PRIMARY KEY,
  payer TEXT NOT NULL,
  grinds_total INTEGER NOT NULL,
  grinds_left INTEGER NOT NULL CHECK (grinds_left >= 0),
  unit_price_usd REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
