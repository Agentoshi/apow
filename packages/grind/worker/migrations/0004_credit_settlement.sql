-- The client now chooses the credit token and sends only its hash, so a lost reply can't lose
-- a pack. A pack starts unsettled and switches on once USDC shows the payment's EIP-3009
-- authorization nonce as used. Packs from before this change were already delivered.
ALTER TABLE grind_credits ADD COLUMN auth_nonce TEXT;
ALTER TABLE grind_credits ADD COLUMN settled INTEGER NOT NULL DEFAULT 1;
