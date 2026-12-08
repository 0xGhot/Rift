-- Winning Jupiter prediction positions are claimed with their own transaction.
alter table public.transactions drop constraint transactions_type_check;
alter table public.transactions add constraint transactions_type_check check (transaction_type in (
  'phoenix_register', 'phoenix_deposit', 'phoenix_withdraw', 'perp_open', 'perp_close',
  'prediction_buy', 'prediction_sell', 'prediction_claim'
));
