import "server-only";
import { Connection } from "@solana/web3.js";
import { serverEnv } from "@/lib/server/env";
import { HttpError } from "@/lib/server/http";

let conn: Connection | null = null;
export function rpc() {
  if (!conn) conn = new Connection(serverEnv.solanaRpcUrl(), "confirmed");
  return conn;
}

export type VerifiedTx = { signature: string; slot: number; blockTime: number | null };

/**
 * Confirms a transaction landed successfully, was signed by `wallet`, and
 * invoked `programId`. Polls briefly because RPC nodes can lag confirmation.
 */
export async function verifyTransaction(signature: string, wallet: string, programIds: string[]): Promise<VerifiedTx> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw new HttpError(400, "Invalid transaction signature.");
  let tx: Awaited<ReturnType<Connection["getTransaction"]>> | null = null;
  for (let i = 0; i < 12; i++) {
    tx = await rpc()
      .getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
      .catch(() => null);
    if (tx) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!tx) throw new HttpError(409, "Transaction not confirmed yet. It may still land; check again shortly.", "not_confirmed");
  if (tx.meta?.err) throw new HttpError(422, "The transaction failed on-chain.", "tx_failed");

  const msg = tx.transaction.message;
  const header = msg.header;
  const staticKeys = msg.staticAccountKeys.map((k) => k.toBase58());
  const signers = staticKeys.slice(0, header.numRequiredSignatures);
  if (!signers.includes(wallet)) throw new HttpError(403, "This transaction was not signed by your wallet.", "wrong_signer");

  const loaded = tx.meta?.loadedAddresses;
  const allKeys = [
    ...staticKeys,
    ...(loaded?.writable || []).map((k) => k.toBase58()),
    ...(loaded?.readonly || []).map((k) => k.toBase58()),
  ];
  const invoked = new Set<string>();
  for (const ix of msg.compiledInstructions) invoked.add(allKeys[ix.programIdIndex]);
  for (const inner of tx.meta?.innerInstructions || []) {
    for (const ix of inner.instructions) invoked.add(allKeys[ix.programIdIndex]);
  }
  if (!programIds.some((p) => invoked.has(p))) {
    throw new HttpError(422, "This transaction did not interact with the expected protocol.", "wrong_program");
  }
  return { signature, slot: tx.slot, blockTime: tx.blockTime ?? null };
}
