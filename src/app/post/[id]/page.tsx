"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { CornerDownRight, History, MessageCircle } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { PostCard } from "@/components/post";
import { useAuth } from "@/components/providers";
import { Avatar, Button, Empty, ErrorState, PostSkeleton, Segmented, Verified, cx, inputCls, useToast } from "@/components/ui";
import { api } from "@/lib/client/api";
import { fmtPrice, timeAgo } from "@/lib/format";
import type { CommentNode, FeedPost } from "@/lib/types";

export default function PostPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, mutate } = useSWR<{ post: FeedPost }>(`/api/posts/${id}`);
  const post = data?.post;
  return (
    <>
      <PageHeader title="Callout" back />
      {error ? (
        <ErrorState message={(error as Error).message} />
      ) : !post ? (
        <PostSkeleton />
      ) : (
        <>
          <PostCard post={post} detail onRemoved={() => router.push("/")} />
          {post.thesis && <ThesisTimeline post={post} onChange={() => void mutate()} />}
          <Comments postId={post.id} count={post.comment_count} onPosted={() => void mutate()} />
        </>
      )}
    </>
  );
}

const FIELD_LABEL: Record<string, string> = { target_price: "Target moved", stop_loss: "Stop moved", status: "Call closed", note: "Note" };

function ThesisTimeline({ post, onChange }: { post: FeedPost; onChange: () => void }) {
  const t = post.thesis!;
  const { me } = useAuth();
  const toast = useToast();
  const mine = me?.id === post.author.id;
  const [field, setField] = useState<"note" | "target_price" | "stop_loss" | "status">("note");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const events = [{ field: "published", old_value: null, new_value: null, note: null, created_at: t.published_at }, ...t.updates];
  async function submit() {
    setBusy(true);
    try {
      await api(`/api/posts/${post.id}/updates`, "POST", { field, value: value || undefined, note: note || undefined });
      setValue("");
      setNote("");
      toast({ tone: "success", text: "Update added" });
      onChange();
    } catch (e) {
      toast({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="border-b border-line-soft px-4 py-4">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-bold"><History className="size-4 text-rift" /> Thesis history</h2>
      <ol className="relative ml-2 space-y-4 border-l border-line pl-5">
        {events.map((u, i) => (
          <li key={i} className="relative">
            <span className={cx("absolute -left-[26px] top-1 size-2.5 rounded-full ring-4 ring-bg", u.field === "status" ? "bg-bear" : u.field === "published" ? "bg-rift" : "bg-ice")} />
            <div className="text-[13px]">
              <span className="font-semibold">{u.field === "published" ? "Published" : FIELD_LABEL[u.field] ?? u.field}</span>
              {(u.field === "target_price" || u.field === "stop_loss") && (
                <span className="num text-muted"> {u.old_value ? fmtPrice(Number(u.old_value)) : "—"} → <span className="text-text">{fmtPrice(Number(u.new_value))}</span></span>
              )}
              <span className="text-faint"> · {timeAgo(u.created_at)}</span>
            </div>
            {u.note && <p className="mt-0.5 text-[13px] text-muted">{u.note}</p>}
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[12px] text-faint">The original thesis can’t be edited. Changes are appended with a timestamp so the record stays honest.</p>
      {mine && t.status === "open" && (
        <div className="mt-4 space-y-3 rounded-2xl border border-line-soft bg-surface p-3">
          <Segmented size="sm" value={field} onChange={setField} items={[{ value: "note", label: "Note" }, { value: "target_price", label: "Target" }, { value: "stop_loss", label: "Stop" }, { value: "status", label: "Close call" }]} />
          {(field === "target_price" || field === "stop_loss") && (
            <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={`New ${field === "target_price" ? "target" : "stop"} price`} className={inputCls} />
          )}
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={280} rows={2} placeholder={field === "status" ? "Why are you closing this call? (optional)" : "What changed?"} className={cx(inputCls, "resize-none")} />
          <Button variant={field === "status" ? "danger" : "primary"} size="sm" loading={busy} onClick={() => void submit()}>
            {field === "status" ? "Close this call" : "Post update"}
          </Button>
        </div>
      )}
    </section>
  );
}

function Comments({ postId, count, onPosted }: { postId: string; count: number; onPosted: () => void }) {
  const { data, error, mutate } = useSWR<{ comments: CommentNode[] }>(`/api/posts/${postId}/comments`);
  const { me, ensureAuth } = useAuth();
  const toast = useToast();
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<CommentNode | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (location.hash === "#reply") setTimeout(() => inputRef.current?.focus(), 300);
  }, []);
  const { roots, children } = useMemo(() => {
    const c = data?.comments ?? [];
    const kids = new Map<string, CommentNode[]>();
    for (const x of c) if (x.parent_comment_id) kids.set(x.parent_comment_id, [...(kids.get(x.parent_comment_id) ?? []), x]);
    return { roots: c.filter((x) => !x.parent_comment_id), children: kids };
  }, [data]);

  async function send() {
    if (!text.trim()) return;
    if (!(await ensureAuth())) return;
    setBusy(true);
    try {
      await api(`/api/posts/${postId}/comments`, "POST", { content: text.trim(), parent_comment_id: replyTo?.id });
      setText("");
      setReplyTo(null);
      await mutate();
      onPosted();
    } catch (e) {
      toast({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="reply">
      <h2 className="flex items-center gap-2 px-4 pb-2 pt-4 text-sm font-bold"><MessageCircle className="size-4" /> Discussion <span className="num text-faint">{count}</span></h2>
      <div className="flex gap-3 border-b border-line-soft px-4 pb-4">
        {me ? <Avatar src={me.avatar_url} name={me.username} size={34} /> : <div className="size-[34px] rounded-full bg-surface-3" />}
        <div className="flex-1">
          {replyTo && (
            <div className="mb-1 flex items-center gap-1 text-[12px] text-muted">
              <CornerDownRight className="size-3" /> Replying to @{replyTo.author.username}
              <button className="ml-1 text-faint hover:text-text" onClick={() => setReplyTo(null)}>×</button>
            </div>
          )}
          <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={2} placeholder={me ? "Add to the debate…" : "Connect to join the discussion"} className={cx(inputCls, "resize-none")} />
          <div className="mt-2 flex justify-end">
            <Button size="sm" variant="primary" loading={busy} disabled={!text.trim()} onClick={() => void send()}>Reply</Button>
          </div>
        </div>
      </div>
      {error && <ErrorState message={(error as Error).message} />}
      {data && !roots.length && <Empty title="No replies yet" body="Agree? Disagree? Make your case." />}
      {roots.map((c) => (
        <div key={c.id} className="border-b border-line-soft">
          <CommentRow c={c} onReply={() => { setReplyTo(c); inputRef.current?.focus(); }} />
          {(children.get(c.id) ?? []).map((r) => (
            <div key={r.id} className="ml-11 border-l border-line-soft">
              <CommentRow c={r} onReply={() => { setReplyTo(c); inputRef.current?.focus(); }} small />
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

function CommentRow({ c, onReply, small }: { c: CommentNode; onReply: () => void; small?: boolean }) {
  return (
    <div className="flex gap-3 px-4 py-3">
      <Link href={`/u/${c.author.username}`}><Avatar src={c.author.avatar_url} name={c.author.username} size={small ? 28 : 34} /></Link>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-[13px]">
          <Link href={`/u/${c.author.username}`} className="font-semibold hover:underline">{c.author.display_name || c.author.username}</Link>
          {c.author.is_verified && <Verified />}
          <span className="text-faint">· {timeAgo(c.created_at)}</span>
        </div>
        <p className="mt-0.5 whitespace-pre-wrap break-words text-[14px]">{c.content}</p>
        <button onClick={onReply} className="mt-1 text-[12px] font-semibold text-faint hover:text-text">Reply</button>
      </div>
    </div>
  );
}
