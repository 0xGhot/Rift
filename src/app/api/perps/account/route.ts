import { json, route, requireUser } from "@/lib/server/http";
import { getTraderAccount } from "@/lib/phoenix/server";
import { walletUsdcBalance } from "@/lib/server/perps";

export const GET = route(async () => {
  const user = await requireUser();
  const [account, walletUsdc] = await Promise.all([getTraderAccount(user.wallet_address), walletUsdcBalance(user.wallet_address)]);
  return json({ account, walletUsdc });
});
