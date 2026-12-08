-- Why a position closed, as Phoenix reports it: closed | takeProfit | stopLoss | liquidated | adl | reversed.
-- Drives specific notifications ("Take-profit hit on BTC 5x short") instead of a generic "a position closed".
alter table public.trades add column if not exists close_reason text;

-- Margin the trader committed, as a share (0..1) of what they had available when they opened.
-- Copiers start from the same share of their own balance.
alter table public.trades add column if not exists risk_pct numeric;
alter table public.trades drop constraint if exists trades_risk_pct_check;
alter table public.trades add constraint trades_risk_pct_check check (risk_pct is null or (risk_pct > 0 and risk_pct <= 1));

-- Trades are recorded as soon as the open transaction confirms, before Phoenix's indexer has the
-- position; sync links them to the Phoenix position afterwards.
create index if not exists trades_unlinked_idx on public.trades (user_id) where provider_position_id is null and status = 'open';

-- Concurrent syncs used to notify the same close twice: keep the earliest of each duplicate.
delete from public.notifications n using public.notifications k
where n.type = 'position_event' and k.type = 'position_event'
  and n.user_id = k.user_id and n.reference_id is not distinct from k.reference_id
  and (n.created_at, n.id) > (k.created_at, k.id);
