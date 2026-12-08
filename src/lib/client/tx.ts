"use client";
import {
  ComputeBudgetProgram,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import type { SerializedIx } from "@/lib/phoenix/types";

export type SignTx = <T extends VersionedTransaction>(tx: T) => Promise<T>;

const COMPUTE_BUDGET = ComputeBudgetProgram.programId.toBase58();

export function toInstructions(ixs: SerializedIx[]): TransactionInstruction[] {
  return ixs.map(
    (ix) =>
      new TransactionInstruction({
        programId: new PublicKey(ix.programId),
        keys: ix.keys.map((k) => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
        data: Buffer.from(ix.data, "base64"),
      }),
  );
}

// Priority fee per compute unit. The fee is price × the requested limit, so the limit is sized to
// what the transaction actually uses (≈0.001–0.003 SOL) instead of a flat 800k units (≈0.02 SOL).
const PRIORITY_MICROLAMPORTS = 10_000;
const FALLBACK_UNITS = 400_000;

/**
 * Sizes the compute limit from a simulation. Also catches the commonest failure before the wallet
 * is asked to sign: not enough SOL (fees, or rent for accounts the transaction creates).
 */
async function computeUnits(connection: Connection, payer: PublicKey, blockhash: string, instructions: TransactionInstruction[]) {
  let sim;
  try {
    const probe = new VersionedTransaction(
      new TransactionMessage({
        payerKey: payer,
        recentBlockhash: blockhash,
        instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...instructions],
      }).compileToV0Message(),
    );
    sim = await connection.simulateTransaction(probe, { sigVerify: false, replaceRecentBlockhash: true });
  } catch {
    return FALLBACK_UNITS;
  }
  const short = solShortfall(sim.value.logs);
  if (short) throw new Error(short);
  const used = sim.value.unitsConsumed;
  if (sim.value.err || !used) return FALLBACK_UNITS;
  return Math.min(1_400_000, Math.ceil(used * 1.2) + 10_000);
}

/** Reads the System Program's "insufficient lamports X, need Y" log into a plain message. */
function solShortfall(logs: string[] | null | undefined): string | null {
  for (const l of logs || []) {
    const m = /insufficient lamports (\d+), need (\d+)/.exec(l);
    if (!m) continue;
    const need = Number(m[2]) / 1e9;
    // The balance in the log is after the fee was taken; add a little headroom for fees.
    const missing = Math.max(0, Number(m[2]) - Number(m[1])) / 1e9 + 0.002;
    return `Not enough SOL. This step needs ${need.toFixed(4)} SOL in your wallet (plus fees). Add about ${(Math.ceil(missing * 1000) / 1000).toFixed(3)} SOL and try again.`;
  }
  return null;
}

export async function buildTx(connection: Connection, payer: PublicKey, ixs: SerializedIx[]) {
  const instructions = toInstructions(ixs);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  if (!ixs.some((i) => i.programId === COMPUTE_BUDGET)) {
    const units = await computeUnits(connection, payer, blockhash, instructions);
    instructions.unshift(
      ComputeBudgetProgram.setComputeUnitLimit({ units }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }),
    );
  }
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message();
  return { tx: new VersionedTransaction(message), blockhash, lastValidBlockHeight };
}

/** Builds, has the wallet sign, sends, and waits for confirmation. Returns the signature. */
export async function signAndSend(connection: Connection, payer: PublicKey, signTransaction: SignTx, ixs: SerializedIx[]) {
  const { tx, lastValidBlockHeight } = await buildTx(connection, payer, ixs);
  const signed = await signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, maxRetries: 3 });
  await confirmSignature(connection, signature, lastValidBlockHeight);
  return signature;
}

/**
 * Waits for a signature to reach "confirmed" by polling over HTTP (no websocket, so it works
 * through the /api/rpc proxy). Gives up once the blockhash has expired, or after ~90s.
 */
export async function confirmSignature(connection: Connection, signature: string, lastValidBlockHeight?: number) {
  const deadline = Date.now() + 90_000;
  for (let i = 0; Date.now() < deadline; i++) {
    const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: i > 0 && i % 5 === 0 });
    const st = value[0];
    if (st?.err) throw new Error("Transaction failed on-chain.");
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return;
    if (lastValidBlockHeight && i % 4 === 3 && (await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
      throw new Error("Transaction expired before it confirmed. Please try again.");
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("Couldn't confirm the transaction in time. Check your wallet history before retrying.");
}

export function toBase64(tx: VersionedTransaction) {
  return Buffer.from(tx.serialize()).toString("base64");
}

export function fromBase64(b64: string) {
  return VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
}

export function friendlyTxError(e: unknown): string {
  const msg = (e as Error)?.message || String(e);
  if (/user rejected|rejected the request|declined|cancel/i.test(msg)) return "You cancelled the request in your wallet.";
  if (/insufficient (funds|lamports)|0x1\b/i.test(msg)) return "Not enough SOL for network fees.";
  if (/blockhash not found|expired/i.test(msg)) return "The transaction expired before it landed. Please try again.";
  return msg.length > 160 ? `${msg.slice(0, 160)}…` : msg;
}
