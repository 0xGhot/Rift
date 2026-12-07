export function buildSignInMessage(p: { host: string; wallet: string; nonce: string; issuedAt: string }) {
  return [
    `${p.host} wants you to sign in to RIFT with your Solana account:`,
    p.wallet,
    "",
    "Signing proves you own this wallet. It does not authorize any transaction or cost any fees.",
    "",
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt}`,
  ].join("\n");
}

export function parseSignInMessage(message: string) {
  const lines = message.split("\n");
  const nonce = lines.find((l) => l.startsWith("Nonce: "))?.slice(7) ?? null;
  const issuedAt = lines.find((l) => l.startsWith("Issued At: "))?.slice(11) ?? null;
  const host = lines[0]?.split(" wants you to sign in")[0] ?? null;
  return { host, wallet: lines[1] ?? null, nonce, issuedAt };
}
