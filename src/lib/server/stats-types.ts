export type LeaderRow = {
  rank: number;
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  is_verified: boolean;
  realized_pnl: number;
  return_on_collateral: number | null;
  win_rate: number | null;
  closed_trades: number;
  markets: string[];
  prediction_accuracy: number | null;
  viewer_follows: boolean;
};
