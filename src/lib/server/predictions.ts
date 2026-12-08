import "server-only";
import { VersionedTransaction } from "@solana/web3.js";
import { sql } from "./db";
import { HttpError } from "./http";
import { notify } from "./posts";
import { recordTx } from "./perps";
import { getMarket, executeSigned, JUPITER_PREDICTION_PROGRAM_ID } from "@/lib/predictions/jupiter";
import { rpc, verifyTransaction } from "@/lib/solana/verify";

/** Applies provider-confirmed resolution to RIFT prediction records. Never resolves on its own. */
export async function syncPredictionStatuses(tickers: string[]) {
  if (!tickers.length) return;
  for (const ticker of [...new Set(tickers)].slice(0, 25)) {
    let m;
    try {
      m = await getMarket(ticker);
    } catch {
      continue;
    }
    const outcome = m.result;
    if (m.status === "resolved" && outcome) {
      const changed = await sql<{ id: string; user_id: string; post_id: string | null }[]>`
        update predictions set status = 'resolved', resolved_outcome = ${outcome}, resolved_at = now()
        where provider_market_id = ${ticker} and status in ('opinion', 'open', 'closed') returning id, user_id, post_id`;
      for (const c of changed) await notify(c.user_id, null, "prediction_resolved", c.post_id ?? c.id);
    } else if (m.status === "cancelled") {
      await sql`update predictions set status = 'cancelled' where provider_market_id = ${ticker} and status in ('opinion', 'open', 'closed')`;
    } else if (m.status === "closed") {
      await sql`update predictions set status = 'closed' where provider_market_id = ${ticker} and status in ('opinion', 'open')`;
    }
  }
}

type TxKind = "prediction_buy" | "prediction_sell" | "prediction_claim";

/** Checks a wallet-signed transaction before RIFT relays it: the user signed it and it calls Jupiter's prediction program. */
function checkSigned(signedBase64: string, wallet: string) {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(signedBase64, "base64"));
  } catch {
    throw new HttpError(400, "That transaction couldn't be read.");
  }
  const keys = tx.message.staticAccountKeys.map((k) => k.toBase58());
  const i = keys.slice(0, tx.message.header.numRequiredSignatures).indexOf(wallet);
  if (i < 0 || !tx.signatures[i]?.some((b) => b !== 0)) throw new HttpError(403, "This transaction was not signed by your wallet.", "wrong_signer");
  // Invoked programs can't come from lookup tables, so they're always in the static keys.
  if (!keys.includes(JUPITER_PREDICTION_PROGRAM_ID)) throw new HttpError(422, "This transaction is not a prediction market transaction.", "wrong_program");
  return tx;
}

/**
 * Submits a wallet-signed prediction transaction, then verifies on-chain that it landed,
 * was signed by the user and ran Jupiter's prediction program before RIFT records it.
 * Orders and sells go through Jupiter's /execute; claims are sent straight to Solana.
 */
export async function submitPredictionTx(
  user: { id: string; wallet_address: string },
  kind: TxKind,
  signedBase64: string,
  context: Record<string, unknown> | null | undefined,
  details: Record<string, unknown>,
): Promise<string> {
  const tx = checkSigned(signedBase64, user.wallet_address);
  const signature =
    kind === "prediction_claim"
      ? await rpc()
          .sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 })
          .catch((e: Error) => {
            throw new HttpError(422, `The claim was rejected: ${e.message.split("\n")[0]}`, "tx_rejected");
          })
      : await executeSigned(signedBase64, context);
  await recordTx(user.id, signature, kind, "jupiter", "submitted", details);
  try {
    await verifyTransaction(signature, user.wallet_address, [JUPITER_PREDICTION_PROGRAM_ID]);
  } catch (e) {
    if ((e as HttpError).code !== "not_confirmed") await recordTx(user.id, signature, kind, "jupiter", "failed", undefined, (e as Error).message);
    throw e;
  }
  await recordTx(user.id, signature, kind, "jupiter", "confirmed");
  return signature;
}
