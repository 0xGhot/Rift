"use client";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";
import { Shield } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { useAuth } from "@/components/providers";
import { Button, Chip, Empty, ErrorState, Skeleton, Tabs, cx, inputCls, useToast } from "@/components/ui";
import { api } from "@/lib/client/api";
import { fmtUsd, shortAddr, solscanTx, timeAgo } from "@/lib/format";

type TabKey = "overview" | "reports" | "users" | "rewards";

export default function AdminPage() {
  const { me } = useAuth();
  const [tab, setTab] = useState<TabKey>("overview");
  if (!me?.is_admin) return (<><PageHeader title="Admin" /><Empty icon={<Shield className="size-5" />} title="Admins only" /></>);
  return (
    <>
      <PageHeader title="Admin" sub="All actions are written to the audit log" />
      <Tabs value={tab} onChange={setTab} items={[{ value: "overview", label: "Overview" }, { value: "reports", label: "Reports" }, { value: "users", label: "Users" }, { value: "rewards", label: "Rewards" }]} />
      {tab === "overview" && <Overview />}
      {tab === "reports" && <Reports />}
      {tab === "users" && <Users />}
      {tab === "rewards" && <Rewards />}
    </>
  );
}

type Probe = { ok: boolean; ms: number; error: string | null };
function Overview() {
  const { data, error } = useSWR<{
    counts: Record<string, number>;
    failed: { id: string; transaction_signature: string; transaction_type: string; provider: string; error: string | null; created_at: string; username: string }[];
    audit: { id: string; action: string; target_type: string; target_id: string; created_at: string; admin: string }[];
    providers: { phoenix: Probe; jupiter: Probe };
  }>("/api/admin/overview", { refreshInterval: 30_000 });
  if (error) return <ErrorState message={(error as Error).message} />;
  if (!data) return <div className="p-4"><Skeleton className="h-40" /></div>;
  return (
    <div className="space-y-5 p-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {Object.entries(data.counts).map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-line-soft bg-surface p-3">
            <div className="text-[12px] capitalize text-faint">{k.replace(/_/g, " ")}</div>
            <div className="num text-xl font-bold">{v}</div>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-bold">Provider health</h3>
        {(["phoenix", "jupiter"] as const).map((p) => (
          <div key={p} className="flex items-center justify-between border-b border-line-soft py-2 text-[13px]">
            <span className="font-semibold capitalize">{p}</span>
            <span className={data.providers[p].ok ? "text-bull" : "text-bear"}>{data.providers[p].ok ? `OK · ${data.providers[p].ms}ms` : data.providers[p].error}</span>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-bold">Failed transactions</h3>
        {!data.failed.length ? <p className="text-[13px] text-faint">None.</p> : data.failed.map((f) => (
          <div key={f.id} className="border-b border-line-soft py-2 text-[13px]">
            <div className="flex justify-between"><span>@{f.username} · {f.transaction_type}</span><a href={solscanTx(f.transaction_signature)} target="_blank" rel="noreferrer" className="num text-rift">{shortAddr(f.transaction_signature, 6)}</a></div>
            <div className="text-[12px] text-bear">{f.error}</div>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-bold">Audit log</h3>
        {!data.audit.length ? <p className="text-[13px] text-faint">No admin actions yet.</p> : data.audit.map((a) => (
          <div key={a.id} className="flex justify-between border-b border-line-soft py-2 text-[13px]">
            <span>@{a.admin} <span className="text-muted">{a.action}</span> {a.target_type}</span>
            <span className="text-faint">{timeAgo(a.created_at)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, url: string, body: unknown, after: () => unknown) {
    setBusy(key);
    try {
      await api(url, "POST", body);
      await after();
    } catch (e) {
      toast({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }
  return { busy, run };
}

function Reports() {
  const { data, error, mutate } = useSWR<{ reports: { id: string; reason: string; status: string; created_at: string; post_id: string | null; content: string | null; post_status: string | null; author: string | null; reporter: string }[] }>("/api/admin/reports");
  const { busy, run } = useAction();
  if (error) return <ErrorState message={(error as Error).message} />;
  if (!data) return <div className="p-4"><Skeleton className="h-24" /></div>;
  if (!data.reports.length) return <Empty title="No reports" />;
  return (
    <div className="divide-y divide-line-soft">
      {data.reports.map((r) => (
        <div key={r.id} className="space-y-2 p-4">
          <div className="flex items-center justify-between text-[13px]">
            <span>@{r.reporter} reported <b>@{r.author}</b> · <span className="text-warn">{r.reason}</span></span>
            <Chip tone={r.status === "open" ? "warn" : "neutral"}>{r.status}</Chip>
          </div>
          {r.post_id && <Link href={`/post/${r.post_id}`} className="block rounded-xl bg-surface p-3 text-[13px] text-muted hover:text-text">{r.content?.slice(0, 240)}<span className="ml-2 text-[11px] text-faint">({r.post_status})</span></Link>}
          <div className="flex flex-wrap gap-2">
            {(["hide", "remove", "restore", "dismiss"] as const).map((a) => (
              <Button key={a} size="sm" variant={a === "remove" ? "danger" : "outline"} loading={busy === r.id + a} onClick={() => void run(r.id + a, "/api/admin/reports", { reportId: r.id, action: a }, mutate)}>
                {a[0].toUpperCase() + a.slice(1)}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function Users() {
  const [q, setQ] = useState("");
  const { data, error, mutate } = useSWR<{ users: { id: string; username: string; wallet_address: string; is_admin: boolean; is_suspended: boolean; is_verified: boolean; created_at: string; posts: number; trades: number }[] }>(`/api/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  const { busy, run } = useAction();
  return (
    <>
      <div className="p-4"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Username or wallet" className={inputCls} /></div>
      {error && <ErrorState message={(error as Error).message} />}
      <div className="divide-y divide-line-soft">
        {data?.users.map((u) => (
          <div key={u.id} className="flex items-center gap-3 px-4 py-3 text-[13px]">
            <div className="min-w-0 flex-1">
              <Link href={`/u/${u.username}`} className="font-semibold hover:underline">@{u.username}</Link>
              {u.is_admin && <Chip className="ml-1" tone="rift">admin</Chip>}
              {u.is_suspended && <Chip className="ml-1" tone="bear">suspended</Chip>}
              {u.is_verified && <Chip className="ml-1" tone="bull">verified</Chip>}
              <div className="num text-[12px] text-faint">{shortAddr(u.wallet_address)} · {u.posts} posts · {u.trades} trades</div>
            </div>
            <Button size="sm" variant="outline" loading={busy === u.id + "v"} onClick={() => void run(u.id + "v", "/api/admin/users", { userId: u.id, action: u.is_verified ? "unverify" : "verify" }, mutate)}>
              {u.is_verified ? "Unverify" : "Verify"}
            </Button>
            <Button size="sm" variant={u.is_suspended ? "outline" : "danger"} loading={busy === u.id + "s"} onClick={() => void run(u.id + "s", "/api/admin/users", { userId: u.id, action: u.is_suspended ? "unsuspend" : "suspend" }, mutate)}>
              {u.is_suspended ? "Restore" : "Suspend"}
            </Button>
          </div>
        ))}
      </div>
    </>
  );
}

function Rewards() {
  const { data, error, mutate } = useSWR<{
    payouts: { user_id: string; username: string; wallet_address: string; amount: number; rewards: number }[];
    recent: { id: string; kind: string; status: string; amount: number; eligible_fee: number; roi: number | null; note: string | null; created_at: string; payout_signature: string | null; recipient: string; trader: string; market: string }[];
  }>("/api/admin/rewards");
  const { busy, run } = useAction();
  const [sig, setSig] = useState<Record<string, string>>({});
  if (error) return <ErrorState message={(error as Error).message} />;
  if (!data) return <div className="p-4"><Skeleton className="h-24" /></div>;
  return (
    <div className="space-y-5 p-4">
      <section>
        <h3 className="mb-1 font-bold">Payout queue</h3>
        <p className="mb-3 text-[12px] text-faint">Send each user one USDC transfer from the builder fee wallet, then record its signature.</p>
        {!data.payouts.length ? (
          <p className="text-[13px] text-muted">Nothing claimable.</p>
        ) : (
          <div className="divide-y divide-line-soft rounded-2xl border border-line-soft">
            {data.payouts.map((p) => (
              <div key={p.user_id} className="space-y-2 p-3 text-[13px]">
                <div className="flex items-center justify-between">
                  <span>@{p.username} <span className="num text-faint">{shortAddr(p.wallet_address, 6)}</span></span>
                  <span className="num font-bold">{fmtUsd(p.amount, { decimals: 4 })} <span className="font-normal text-faint">· {p.rewards}</span></span>
                </div>
                <div className="flex gap-2">
                  <input value={sig[p.user_id] ?? ""} onChange={(e) => setSig((x) => ({ ...x, [p.user_id]: e.target.value }))} placeholder="Payout tx signature" className={cx(inputCls, "h-9 flex-1 py-1 text-[12px]")} />
                  <Button size="sm" variant="primary" disabled={!sig[p.user_id]} loading={busy === p.user_id} onClick={() => void run(p.user_id, "/api/admin/rewards", { action: "pay", userId: p.user_id, payoutSignature: sig[p.user_id] }, mutate)}>Mark paid</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <h3 className="mb-3 font-bold">Recent rewards</h3>
        {!data.recent.length ? (
          <Empty title="No rewards yet" />
        ) : (
          <div className="divide-y divide-line-soft rounded-2xl border border-line-soft">
            {data.recent.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 p-3 text-[13px]">
                <div className="min-w-0">
                  <div>@{r.recipient} · {r.kind.replace("_", " ")} · @{r.trader} {r.market}</div>
                  <div className="text-[12px] text-faint">
                    {timeAgo(r.created_at)} · fee <span className="num">{fmtUsd(r.eligible_fee, { decimals: 4 })}</span>
                    {r.roi != null && <> · ROI <span className="num">{(r.roi * 100).toFixed(1)}%</span></>}
                    {r.note && ` · ${r.note}`}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="num font-semibold">{fmtUsd(r.amount, { decimals: 4 })}</span>
                  <Chip tone={r.status === "paid" ? "bull" : r.status === "void" ? "bear" : r.status === "claimable" ? "rift" : "neutral"}>{r.status}</Chip>
                  {r.status !== "paid" && r.status !== "void" && (
                    <Button size="sm" variant="danger" loading={busy === r.id} onClick={() => void run(r.id, "/api/admin/rewards", { action: "void", rewardId: r.id }, mutate)}>Void</Button>
                  )}
                  {r.payout_signature && <a href={solscanTx(r.payout_signature)} target="_blank" rel="noreferrer" className="text-[12px] text-rift">tx</a>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
