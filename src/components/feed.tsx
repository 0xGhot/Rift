"use client";
import { useCallback, useEffect, useRef } from "react";
import useSWRInfinite from "swr/infinite";
import useSWR from "swr";
import { ArrowUp, Radio } from "lucide-react";
import { PostCard } from "./post";
import { Avatar, Empty, ErrorState, PostSkeleton, Spinner } from "./ui";
import type { FeedPost } from "@/lib/types";

type Page = { posts: FeedPost[]; nextCursor: string | null };

/** Infinite feed. `query` is a querystring for /api/posts (without cursor). */
export function Feed({ query, empty, live }: { query: string; empty?: React.ReactNode; live?: boolean }) {
  const getKey = (i: number, prev: Page | null) => {
    if (prev && !prev.nextCursor) return null;
    return `/api/posts?${query}${i > 0 && prev?.nextCursor ? `&cursor=${encodeURIComponent(prev.nextCursor)}` : ""}`;
  };
  const { data, error, size, setSize, isLoading, isValidating, mutate } = useSWRInfinite<Page>(getKey, {
    revalidateFirstPage: false,
  });
  const posts = data?.flatMap((p) => p.posts) ?? [];
  const hasMore = Boolean(data?.[data.length - 1]?.nextCursor);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && hasMore && !isValidating) void setSize((s) => s + 1);
    }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, isValidating, setSize]);

  // "New callouts" pill: poll the head without disturbing what's on screen.
  const newest = posts[0]?.created_at;
  const { data: head } = useSWR<Page>(live && newest ? `/api/posts?${query}&_head=1` : null, { refreshInterval: 15_000 });
  const fresh = head && newest ? head.posts.filter((p) => Date.parse(p.created_at) > Date.parse(newest)) : [];
  const showFresh = useCallback(async () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    await mutate();
  }, [mutate]);

  if (error) return <ErrorState message={(error as Error).message} onRetry={() => void mutate()} />;
  if (isLoading)
    return (
      <div>
        {Array.from({ length: 4 }).map((_, i) => (
          <PostSkeleton key={i} />
        ))}
      </div>
    );
  if (!posts.length) return <>{empty ?? <Empty icon={<Radio className="size-5" />} title="Nothing here yet" body="Callouts that match will show up here." />}</>;

  return (
    <div className="relative">
      {fresh.length > 0 && (
        <div className="sticky top-[60px] z-10 flex justify-center">
          <button
            onClick={() => void showFresh()}
            className="mt-2 flex items-center gap-2 rounded-full bg-rift py-1.5 pl-2 pr-4 text-[14px] font-bold text-white shadow-[0_8px_24px_-6px_rgba(143,123,255,0.7)] animate-rise"
          >
            <ArrowUp className="size-4" />
            <span className="flex -space-x-2">
              {[...new Map(fresh.map((p) => [p.author.id, p.author])).values()].slice(0, 3).map((a) => (
                <span key={a.id} className="rounded-full ring-2 ring-rift">
                  <Avatar src={a.avatar_url} name={a.username} size={22} />
                </span>
              ))}
            </span>
            {fresh.length} new callout{fresh.length === 1 ? "" : "s"}
          </button>
        </div>
      )}
      {posts.map((p) => (
        <PostCard key={p.id} post={p} onRemoved={() => void mutate()} />
      ))}
      <div ref={sentinel} className="flex justify-center py-6">
        {isValidating && size > 1 ? <Spinner /> : !hasMore ? <span className="text-[13px] text-faint">You&apos;re all caught up</span> : null}
      </div>
    </div>
  );
}
