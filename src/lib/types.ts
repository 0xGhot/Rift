export type Author = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  is_verified: boolean;
  x_handle: string | null;
  wallet_address: string;
};

export type Thesis = {
  id: string;
  market_symbol: string;
  direction: "long" | "short";
  entry_price: number | null;
  entry_price_high: number | null;
  target_price: number | null;
  stop_loss: number | null;
  leverage: number | null;
  reference_price: number | null;
  /** Phoenix mark captured when the author closed the idea; freezes its result. */
  close_price: number | null;
  status: "open" | "closed";
  published_at: string;
  updates: { field: string; old_value: string | null; new_value: string | null; note: string | null; created_at: string }[];
};

export type Trade = {
  id: string;
  market_id: string;
  direction: "long" | "short";
  leverage: number | null;
  position_size: number | null;
  size_base: number | null;
  collateral: number | null;
  entry_price: number | null;
  exit_price: number | null;
  realized_pnl: number | null;
  fees: number | null;
  status: "open" | "closed" | "liquidated";
  execution_id: string;
  close_signature: string | null;
  opened_at: string;
  closed_at: string | null;
  take_profit: number | null;
  stop_loss: number | null;
  /** Margin as a share of the trader's available balance at open. */
  risk_pct?: number | null;
  /** Phoenix's reason: closed | takeProfit | stopLoss | liquidated | adl | reversed. */
  close_reason?: string | null;
};

export type PredictionRef = {
  id: string;
  provider: string;
  provider_market_id: string;
  market_title: string | null;
  selected_outcome: "yes" | "no";
  participation_amount: number | null;
  avg_price: number | null;
  tx_signature: string | null;
  status: "opinion" | "open" | "closed" | "resolved" | "cancelled";
};

export type FeedPost = {
  id: string;
  content: string;
  post_type: "opinion" | "position" | "trade_idea" | "prediction";
  market_type: "perp" | "prediction" | null;
  market_id: string | null;
  media_url: string | null;
  status: string;
  like_count: number;
  repost_count: number;
  comment_count: number;
  view_count: number;
  copy_count: number;
  created_at: string;
  author: Author;
  thesis: Thesis | null;
  trade: Trade | null;
  prediction: PredictionRef | null;
  viewer: { liked: boolean; reposted: boolean; following_author: boolean };
  reposted_by: string | null;
};

export type Me = {
  id: string;
  wallet_address: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  is_admin: boolean;
  onboarded: boolean;
  unread_notifications: number;
};

export type Profile = {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  x_handle: string | null;
  is_verified: boolean;
  wallet_address: string;
  created_at: string;
  followers: number;
  following: number;
  callouts: number;
  viewer_follows: boolean;
  stats: TraderStats;
};

export type TraderStats = {
  verified_trades: number;
  closed_trades: number;
  wins: number;
  realized_pnl: number;
  return_on_collateral: number | null;
  win_rate: number | null;
  open_trades: number;
  prediction_calls: number;
  prediction_correct: number;
};

export type CommentNode = {
  id: string;
  content: string;
  created_at: string;
  parent_comment_id: string | null;
  author: Author;
};

export type NotificationItem = {
  id: string;
  type: string;
  reference_id: string | null;
  read_at: string | null;
  created_at: string;
  actor: Author | null;
  /** What the notification is about; shape depends on `type`. */
  detail: NotificationDetail | null;
};

export type NotificationDetail = {
  market?: string | null;
  direction?: "long" | "short" | null;
  leverage?: number | null;
  status?: string | null;
  close_reason?: string | null;
  pnl?: number | null;
  collateral?: number | null;
  exit_price?: number | null;
  size?: number | null;
  excerpt?: string | null;
  post_id?: string | null;
  title?: string | null;
  outcome?: string | null;
  result?: string | null;
  reward_kind?: "creator" | "tail_rebate" | "referral" | null;
  amount?: number | null;
  roi?: number | null;
  trader?: string | null;
};
