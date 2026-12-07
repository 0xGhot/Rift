-- RIFT initial schema
-- All application access goes through the Next.js server using the database
-- connection string. Row-level security is enabled on every table with no
-- public policies, so the Supabase anon/authenticated roles (PostgREST) cannot
-- read or write anything directly.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
create table public.users (
  id uuid primary key default gen_random_uuid(),
  wallet_address text not null unique,
  username text not null,
  display_name text,
  avatar_url text,
  bio text,
  x_handle text,
  is_verified boolean not null default false,
  is_admin boolean not null default false,
  is_suspended boolean not null default false,
  onboarded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint users_username_format check (username ~ '^[a-zA-Z0-9_]{3,20}$'),
  constraint users_bio_len check (bio is null or char_length(bio) <= 280)
);
create unique index users_username_lower_idx on public.users (lower(username));

-- ---------------------------------------------------------------------------
-- follows
-- ---------------------------------------------------------------------------
create table public.follows (
  follower_id uuid not null references public.users(id) on delete cascade,
  following_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self check (follower_id <> following_id)
);
create index follows_following_idx on public.follows (following_id);

-- ---------------------------------------------------------------------------
-- posts (callouts)
-- ---------------------------------------------------------------------------
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  content text not null,
  post_type text not null,
  market_type text,
  market_id text,
  media_url text,
  visibility text not null default 'public',
  status text not null default 'active',
  like_count integer not null default 0,
  repost_count integer not null default 0,
  comment_count integer not null default 0,
  view_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint posts_type_check check (post_type in ('opinion', 'position', 'trade_idea', 'prediction')),
  constraint posts_market_type_check check (market_type is null or market_type in ('perp', 'prediction')),
  constraint posts_visibility_check check (visibility in ('public')),
  constraint posts_status_check check (status in ('active', 'hidden', 'removed')),
  constraint posts_content_len check (char_length(content) between 1 and 2000)
);
create index posts_created_idx on public.posts (created_at desc, id desc);
create index posts_user_idx on public.posts (user_id, created_at desc);
create index posts_market_idx on public.posts (market_type, market_id, created_at desc);

-- ---------------------------------------------------------------------------
-- theses (structured trade ideas attached to a post)
-- Published values are immutable; changes go to thesis_updates.
-- ---------------------------------------------------------------------------
create table public.theses (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null unique references public.posts(id) on delete cascade,
  market_symbol text not null,
  direction text not null,
  entry_price numeric,
  entry_price_high numeric,
  target_price numeric,
  stop_loss numeric,
  leverage numeric,
  reference_price numeric,
  status text not null default 'open',
  published_at timestamptz not null default now(),
  closed_at timestamptz,
  close_price numeric,
  constraint theses_direction_check check (direction in ('long', 'short')),
  constraint theses_status_check check (status in ('open', 'closed'))
);
create index theses_market_idx on public.theses (market_symbol, status);

create table public.thesis_updates (
  id uuid primary key default gen_random_uuid(),
  thesis_id uuid not null references public.theses(id) on delete cascade,
  field text not null,
  old_value text,
  new_value text,
  note text,
  created_at timestamptz not null default now(),
  constraint thesis_updates_field_check check (field in ('target_price', 'stop_loss', 'status', 'note'))
);
create index thesis_updates_thesis_idx on public.thesis_updates (thesis_id, created_at);

-- Guard: published thesis numbers cannot be edited in place.
create or replace function public.theses_immutable_guard() returns trigger
language plpgsql as $$
begin
  if new.market_symbol is distinct from old.market_symbol
     or new.direction is distinct from old.direction
     or new.entry_price is distinct from old.entry_price
     or new.entry_price_high is distinct from old.entry_price_high
     or new.target_price is distinct from old.target_price
     or new.stop_loss is distinct from old.stop_loss
     or new.leverage is distinct from old.leverage
     or new.reference_price is distinct from old.reference_price
     or new.published_at is distinct from old.published_at then
    raise exception 'Published thesis fields are immutable; record a thesis_update instead';
  end if;
  return new;
end $$;
create trigger theses_immutable before update on public.theses
  for each row execute function public.theses_immutable_guard();

-- ---------------------------------------------------------------------------
-- trades (verified perp executions through Phoenix)
-- ---------------------------------------------------------------------------
create table public.trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  post_id uuid references public.posts(id) on delete set null,
  thesis_id uuid references public.theses(id) on delete set null,
  copied_from_post_id uuid references public.posts(id) on delete set null,
  provider text not null default 'phoenix',
  market_id text not null,
  direction text not null,
  execution_id text not null unique,
  close_signature text unique,
  provider_position_id text unique,
  subaccount_index integer,
  position_size numeric,
  size_base numeric,
  collateral numeric,
  leverage numeric,
  entry_price numeric,
  exit_price numeric,
  realized_pnl numeric,
  fees numeric,
  take_profit numeric,
  stop_loss numeric,
  status text not null default 'open',
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint trades_direction_check check (direction in ('long', 'short')),
  constraint trades_status_check check (status in ('open', 'closed', 'liquidated'))
);
create index trades_user_idx on public.trades (user_id, opened_at desc);
create index trades_market_idx on public.trades (market_id, status);
create index trades_post_idx on public.trades (post_id);
create index trades_copied_idx on public.trades (copied_from_post_id);

-- ---------------------------------------------------------------------------
-- predictions (prediction market participation / prediction callouts)
-- ---------------------------------------------------------------------------
create table public.predictions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.posts(id) on delete set null,
  user_id uuid not null references public.users(id) on delete cascade,
  provider text not null default 'world',
  provider_market_id text not null,
  market_title text,
  selected_outcome text not null,
  participation_amount numeric,
  avg_price numeric,
  tx_signature text unique,
  status text not null default 'opinion',
  resolved_outcome text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint predictions_outcome_check check (selected_outcome in ('yes', 'no')),
  constraint predictions_status_check check (status in ('opinion', 'open', 'closed', 'resolved', 'cancelled'))
);
create index predictions_market_idx on public.predictions (provider, provider_market_id);
create index predictions_user_idx on public.predictions (user_id, created_at desc);
create index predictions_post_idx on public.predictions (post_id);

-- ---------------------------------------------------------------------------
-- engagement
-- ---------------------------------------------------------------------------
create table public.likes (
  user_id uuid not null references public.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index likes_post_idx on public.likes (post_id);

create table public.reposts (
  user_id uuid not null references public.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index reposts_post_idx on public.reposts (post_id);
create index reposts_user_idx on public.reposts (user_id, created_at desc);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  parent_comment_id uuid references public.comments(id) on delete cascade,
  content text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  constraint comments_status_check check (status in ('active', 'hidden', 'removed')),
  constraint comments_content_len check (char_length(content) between 1 and 1000)
);
create index comments_post_idx on public.comments (post_id, created_at);

create table public.post_views (
  post_id uuid not null references public.posts(id) on delete cascade,
  viewer_key text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_key)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.users(id) on delete cascade,
  post_id uuid references public.posts(id) on delete cascade,
  comment_id uuid references public.comments(id) on delete cascade,
  reason text not null,
  status text not null default 'open',
  resolved_by uuid references public.users(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint reports_status_check check (status in ('open', 'actioned', 'dismissed')),
  constraint reports_target_check check (post_id is not null or comment_id is not null)
);
create unique index reports_once_post_idx on public.reports (reporter_id, post_id) where post_id is not null;
create index reports_status_idx on public.reports (status, created_at desc);

-- Counter maintenance
create or replace function public.bump_post_counter() returns trigger
language plpgsql as $$
declare
  col text := tg_argv[0];
  pid uuid;
  delta int;
begin
  if tg_op = 'INSERT' then pid := new.post_id; delta := 1;
  else pid := old.post_id; delta := -1; end if;
  execute format('update public.posts set %I = greatest(0, %I + $1) where id = $2', col, col)
    using delta, pid;
  return null;
end $$;

create trigger likes_count after insert or delete on public.likes
  for each row execute function public.bump_post_counter('like_count');
create trigger reposts_count after insert or delete on public.reposts
  for each row execute function public.bump_post_counter('repost_count');
create trigger comments_count after insert or delete on public.comments
  for each row execute function public.bump_post_counter('comment_count');
create trigger views_count after insert on public.post_views
  for each row execute function public.bump_post_counter('view_count');

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  actor_id uuid references public.users(id) on delete cascade,
  type text not null,
  reference_id text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notifications_type_check check (type in (
    'follow', 'like', 'comment', 'reply', 'repost', 'new_callout',
    'copy_executed', 'position_event', 'reward', 'prediction_update', 'prediction_resolved'
  ))
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- ---------------------------------------------------------------------------
-- transactions (every signed transaction RIFT asked a user to submit)
-- ---------------------------------------------------------------------------
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  transaction_signature text not null unique,
  transaction_type text not null,
  status text not null default 'submitted',
  provider text not null,
  error text,
  details jsonb,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  constraint transactions_type_check check (transaction_type in (
    'phoenix_register', 'phoenix_deposit', 'phoenix_withdraw', 'perp_open', 'perp_close',
    'prediction_buy', 'prediction_sell'
  )),
  constraint transactions_status_check check (status in ('submitted', 'confirmed', 'failed'))
);
create index transactions_user_idx on public.transactions (user_id, created_at desc);
create index transactions_failed_idx on public.transactions (status, created_at desc) where status = 'failed';

-- ---------------------------------------------------------------------------
-- creator rewards ledger
-- ---------------------------------------------------------------------------
create table public.creator_rewards (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.users(id) on delete cascade,
  follower_id uuid not null references public.users(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  thesis_id uuid references public.theses(id) on delete set null,
  trade_id uuid not null unique references public.trades(id) on delete cascade,
  execution_id text not null unique,
  eligible_platform_fee numeric not null,
  reward_rate numeric not null,
  reward_amount numeric not null,
  status text not null default 'pending',
  payout_signature text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  constraint creator_rewards_no_self check (creator_id <> follower_id),
  constraint creator_rewards_status_check check (status in ('pending', 'claimable', 'paid', 'void')),
  constraint creator_rewards_amounts check (eligible_platform_fee >= 0 and reward_amount >= 0 and reward_rate between 0 and 1)
);
create index creator_rewards_creator_idx on public.creator_rewards (creator_id, created_at desc);

-- ---------------------------------------------------------------------------
-- admin audit log
-- ---------------------------------------------------------------------------
create table public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.users(id),
  action text not null,
  target_type text not null,
  target_id text not null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index admin_audit_created_idx on public.admin_audit_log (created_at desc);

-- ---------------------------------------------------------------------------
-- Row-level security: deny-by-default for API roles.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'users', 'follows', 'posts', 'theses', 'thesis_updates', 'trades', 'predictions',
    'likes', 'reposts', 'comments', 'post_views', 'reports', 'notifications',
    'transactions', 'creator_rewards', 'admin_audit_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
