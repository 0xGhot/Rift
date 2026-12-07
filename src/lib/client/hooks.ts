"use client";
import useSWR from "swr";
import { fetcher } from "./api";
import type { Me } from "@/lib/types";
import type { PerpMarket } from "@/lib/phoenix/types";

export function useMe() {
  const { data, error, isLoading, mutate } = useSWR<{ user: Me | null }>("/api/auth/me", fetcher, { revalidateOnFocus: true });
  return { me: data?.user ?? null, loading: isLoading, error, mutate };
}

/** Live mark prices for every Phoenix market (polled; server caches for 3s). */
export function useMarks() {
  const { data } = useSWR<{ prices: Record<string, number>; at: number }>("/api/markets/prices", fetcher, {
    refreshInterval: 5000,
    dedupingInterval: 2500,
  });
  return data?.prices ?? {};
}

export function usePerpMarkets() {
  const { data, error, isLoading } = useSWR<{ markets: PerpMarket[] }>("/api/markets/perps", fetcher, { refreshInterval: 15000 });
  return { markets: data?.markets ?? [], error, loading: isLoading };
}
