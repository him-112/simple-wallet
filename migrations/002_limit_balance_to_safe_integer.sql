ALTER TABLE accounts
  ADD CONSTRAINT accounts_balance_paise_safe_integer
  CHECK (balance_paise <= 9007199254740991);
