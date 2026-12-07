"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import useSWR from "swr";
import { KeyRound, LogOut, Shield, Shuffle, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { useAuth } from "@/components/providers";
import { useWalletBridge } from "@/components/wallet";
import { friendlyTxError } from "@/lib/client/tx";
import { Avatar, Button, Empty, Field, Skeleton, cx, inputCls, useToast } from "@/components/ui";
import { api } from "@/lib/client/api";
import { BUILTIN_AVATAR_RE, randomAvatar } from "@/lib/avatars";
import { shortAddr } from "@/lib/format";
import type { Profile } from "@/lib/types";

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const { me, openConnect } = useAuth();
  const welcome = useSearchParams().get("welcome") === "1";
  const { data } = useSWR<{ profile: Profile }>(me ? `/api/users/${me.username}` : null);
  if (!me)
    return (
      <>
        <PageHeader title="Settings" />
        <Empty title="Connect to manage your profile" action={<Button variant="primary" onClick={openConnect}>Connect wallet</Button>} />
      </>
    );

  if (!data) return (<><PageHeader title={welcome ? "Set up your profile" : "Settings"} /><div className="p-4"><Skeleton className="h-64" /></div></>);
  return <ProfileForm key={data.profile.id + data.profile.username} profile={data.profile} welcome={welcome} />;
}

function ProfileForm({ profile: p, welcome }: { profile: Profile; welcome: boolean }) {
  const { me, refresh, signOut } = useAuth();
  const wallet = useWalletBridge();
  const embedded = me ? wallet.isEmbedded(me.wallet_address) : false;
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = useState({ username: p.username, display_name: p.display_name ?? "", bio: p.bio ?? "", avatar_url: p.avatar_url ?? "", x_handle: p.x_handle ?? "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!me) return null;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const validName = /^[a-zA-Z0-9_]{3,20}$/.test(form.username);

  async function save() {
    setErr(null);
    setBusy(true);
    try {
      await api("/api/users/me", "PATCH", {
        username: form.username,
        display_name: form.display_name || null,
        bio: form.bio || null,
        avatar_url: form.avatar_url || "",
        x_handle: form.x_handle.replace(/^@/, "") || "",
      });
      await refresh();
      toast({ tone: "success", text: welcome ? "Welcome to RIFT" : "Profile saved" });
      if (welcome) router.push("/");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={welcome ? "Set up your profile" : "Settings"} back={!welcome} />
      {welcome && (
        <div className="mx-4 mt-4 flex gap-3 rounded-2xl border border-rift/25 bg-rift-soft p-4 text-[13px]">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-rift" />
          <div>
            <div className="font-semibold">You’re in.</div>
            <p className="mt-0.5 text-muted">Pick a name people will remember. Your verified track record will be attached to it.</p>
          </div>
        </div>
      )}
      <div className="space-y-4 p-4">
        <div className="flex items-center gap-4">
          <Avatar src={form.avatar_url || null} name={form.username || me.username} size={64} />
          <div className="text-[13px] text-muted">
            Wallet <span className="num text-text">{shortAddr(me.wallet_address, 6)}</span>
            <div className="text-[12px] text-faint">
              {embedded ? "Created for you at sign-up. You can export its key any time." : "Your wallet is your login. RIFT never holds your funds."}
            </div>
          </div>
        </div>
        <Field label="Username" hint={!validName && form.username ? <span className="text-bear">3–20 letters, numbers or underscores</span> : "Shown as @handle"}>
          <input value={form.username} onChange={set("username")} maxLength={20} className={inputCls} />
        </Field>
        <Field label="Display name">
          <input value={form.display_name} onChange={set("display_name")} maxLength={40} className={inputCls} placeholder="Optional" />
        </Field>
        <Field label="Bio" hint={`${form.bio.length}/280`}>
          <textarea value={form.bio} onChange={set("bio")} maxLength={280} rows={3} className={cx(inputCls, "resize-none")} placeholder="Your style, your markets, your edge" />
        </Field>
        <Field label="Avatar" hint="Shuffle for a built-in avatar, or paste an https image link">
          <div className="flex gap-2">
            <input
              value={BUILTIN_AVATAR_RE.test(form.avatar_url) ? "" : form.avatar_url}
              onChange={set("avatar_url")}
              className={inputCls}
              placeholder={BUILTIN_AVATAR_RE.test(form.avatar_url) ? "Using a built-in avatar" : "https://…"}
            />
            <Button
              type="button"
              variant="outline"
              className="h-auto shrink-0 rounded-xl"
              onClick={() => setForm((f) => ({ ...f, avatar_url: randomAvatar(f.avatar_url) }))}
              aria-label="Shuffle avatar"
            >
              <Shuffle className="size-4" />
            </Button>
          </div>
        </Field>
        <Field label="X handle">
          <input value={form.x_handle} onChange={set("x_handle")} maxLength={16} className={inputCls} placeholder="@handle" />
        </Field>
        {err && <p className="text-[13px] text-bear">{err}</p>}
        <Button variant="primary" size="lg" className="w-full" loading={busy} disabled={!validName} onClick={() => void save()}>
          {welcome ? "Enter RIFT" : "Save changes"}
        </Button>
        {!welcome && (
          <div className="space-y-2 border-t border-line-soft pt-4">
            {me.is_admin && (
              <Link href="/admin"><Button variant="outline" className="w-full"><Shield className="size-4" /> Admin console</Button></Link>
            )}
            {embedded && (
              <Button
                variant="outline"
                className="w-full"
                onClick={() => void wallet.exportWallet(me.wallet_address).catch((e) => toast({ tone: "error", text: friendlyTxError(e) }))}
              >
                <KeyRound className="size-4" /> Export private key
              </Button>
            )}
            <Button variant="danger" className="w-full" onClick={signOut}><LogOut className="size-4" /> Sign out</Button>
          </div>
        )}
      </div>
    </>
  );
}
