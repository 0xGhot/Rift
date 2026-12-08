import { json, route, requireUser } from "@/lib/server/http";
import { getTraderAccount } from "@/lib/phoenix/server";
import { dayPnl, walletUsdcBalance } from "@/lib/server/perps";

export const GET = route(async () => {
  const user = await requireUser();
  const [account, walletUsdc] = await Promise.all([getTraderAccount(user.wallet_address), walletUsdcBalance(user.wallet_address)]);
  // Secondary: the header still shows the balance if Phoenix's position history is slow.
  const day = account.registered ? await dayPnl(user.wallet_address, account.portfolioValue).catch(() => null) : null;
  return json({ account, walletUsdc, day });
});
