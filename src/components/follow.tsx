"use client";
import { useState } from "react";
import { useAuth } from "./providers";
import { Button, useToast } from "./ui";
import { api } from "@/lib/client/api";

export function FollowButton({ username, following: initial, size = "sm", onChange }: { username: string; following: boolean; size?: "sm" | "md"; onChange?: (f: boolean) => void }) {
  const [following, setFollowing] = useState(initial);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (initial !== prevInitial) {
    setPrevInitial(initial);
    setFollowing(initial);
  }
  const [busy, setBusy] = useState(false);
  const { me, ensureAuth } = useAuth();
  const toast = useToast();
  if (me?.username === username) return null;
  return (
    <Button
      size={size}
      variant={following ? "outline" : "primary"}
      loading={busy}
      onClick={async (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!(await ensureAuth())) return;
        const next = !following;
        setFollowing(next); // optimistic
        setBusy(true);
        try {
          await api(`/api/users/${encodeURIComponent(username)}/follow`, next ? "POST" : "DELETE");
          onChange?.(next);
        } catch (err) {
          setFollowing(!next); // rollback
          toast({ tone: "error", text: (err as Error).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      {following ? "Following" : "Follow"}
    </Button>
  );
}
