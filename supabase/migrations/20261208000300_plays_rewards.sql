-- Plays rewards: shares of RIFT's Phoenix builder fee, settled when the trade that paid it closes.
--   creator      the caller, when someone copies their play: 0–50% by the copier's return on margin
--   tail_rebate  the copier, when their copy closes at a loss: 10% cashback
--   referral     whoever invited the trader: 10% of every trade for 12 months
create table public.rewards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null,
  trade_id uuid not null references public.trades(id) on delete cascade,
  trader_id uuid not null references public.users(id) on delete cascade,
  post_id uuid references public.posts(id) on delete set null,
  fee_bps numeric not null,
  open_notional numeric not null default 0,
  close_notional numeric not null default 0,
  eligible_fee numeric not null default 0,
  roi numeric,
  share numeric not null default 0,
  amount numeric not null default 0,
  status text not null default 'accruing',
  note text,
  claimable_at timestamptz,
  payout_signature text,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  paid_at timestamptz,
  constraint rewards_kind_check check (kind in ('creator', 'tail_rebate', 'referral')),
  constraint rewards_status_check check (status in ('accruing', 'pending', 'claimable', 'paid', 'void')),
  constraint rewards_amounts check (eligible_fee >= 0 and amount >= 0 and share between 0 and 1),
  constraint rewards_not_self check (kind = 'tail_rebate' or user_id <> trader_id),
  constraint rewards_once unique (trade_id, kind)
);
create index rewards_user_idx on public.rewards (user_id, created_at desc);
create index rewards_status_idx on public.rewards (status, claimable_at);
alter table public.rewards enable row level security;

-- Builder fee rate in effect when the trade opened (0 or null: nothing to share).
alter table public.trades add column if not exists builder_fee_bps numeric;

-- Referrals. The code is stable even when the username changes; the referrer is set once, at sign-up.
alter table public.users add column if not exists referral_code text;
create unique index if not exists users_referral_code_idx on public.users (referral_code) where referral_code is not null;
alter table public.users add column if not exists referred_by uuid references public.users(id) on delete set null;
alter table public.users add column if not exists referred_at timestamptz;
alter table public.users drop constraint if exists users_no_self_referral;
alter table public.users add constraint users_no_self_referral check (referred_by is null or referred_by <> id);

-- The flat creator ledger is replaced by public.rewards. It was never written to (the builder fee
-- was off); refuse to drop it if that ever changed.
do $$
begin
  if to_regclass('public.creator_rewards') is not null then
    if exists (select 1 from public.creator_rewards) then
      raise exception 'creator_rewards has rows: migrate them into rewards before dropping';
    end if;
    drop table public.creator_rewards;
  end if;
end $$;
