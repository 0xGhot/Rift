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

async function computeUnits(connection: Connection, payer: PublicKey, blockhash: string, instructions: TransactionInstruction[]) {
  try {
    const probe = new VersionedTransaction(
      new TransactionMessage({
        payerKey: payer,
        recentBlockhash: blockhash,
        instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...instructions],
      }).compileToV0Message(),
    );
    const sim = await connection.simulateTransaction(probe, { sigVerify: false, replaceRecentBlockhash: true });
    const used = sim.value.unitsConsumed;
    if (sim.value.err || !used) return FALLBACK_UNITS;
    return Math.min(1_400_000, Math.ceil(used * 1.2) + 10_000);
  } catch {
    return FALLBACK_UNITS;
  }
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
  const { tx, blockhash, lastValidBlockHeight } = await buildTx(connection, payer, ixs);
  const signed = await signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, maxRetries: 3 });
  const res = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  if (res.value.err) throw new Error("Transaction failed on-chain.");
  return signature;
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
