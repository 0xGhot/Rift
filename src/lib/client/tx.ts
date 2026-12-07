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

export async function buildTx(connection: Connection, payer: PublicKey, ixs: SerializedIx[]) {
  const instructions = toInstructions(ixs);
  if (!ixs.some((i) => i.programId === COMPUTE_BUDGET)) {
    instructions.unshift(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 25_000 }),
    );
  }
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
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
