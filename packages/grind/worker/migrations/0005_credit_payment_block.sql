-- Where to start looking for the pack payment on chain. A pack switches on only when USDC shows
-- AuthorizationUsed for its nonce and, in the same transaction, a Transfer of at least the pack
-- price from the payer to the service wallet (a cancelled authorization moves no money).
ALTER TABLE grind_credits ADD COLUMN from_block INTEGER;
