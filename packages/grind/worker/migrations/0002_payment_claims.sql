-- One row per signed payment authorization, written before the GPU runs.
-- The primary key is what stops one payment from buying two grinds.
CREATE TABLE IF NOT EXISTS payment_claims (
  payer TEXT NOT NULL,
  auth_nonce TEXT NOT NULL,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (payer, auth_nonce)
);
