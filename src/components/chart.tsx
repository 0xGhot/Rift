"use client";
import { useEffect, useRef } from "react";
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "@/lib/phoenix/types";

export type Level = { kind: "entry" | "tp" | "sl"; price: number; traders: number; notional: number | null };
export type Pin = { id: string; created_at: string; direction: "long" | "short"; price: number; username: string };

const COLORS = { bull: "#31e6a6", bear: "#ff5c77", rift: "#8f7bff", ice: "#7cc4ff", grid: "#15181e", text: "#5b616b" };

function baseChart(el: HTMLDivElement): IChartApi {
  return createChart(el, {
    autoSize: true,
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: COLORS.text, fontFamily: "var(--font-geist-mono)", fontSize: 11, attributionLogo: true },
    grid: { vertLines: { visible: false }, horzLines: { color: COLORS.grid } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
    timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
    crosshair: {
      mode: CrosshairMode.Magnet,
      vertLine: { color: "#2a2f38", labelBackgroundColor: "#1c2028" },
      horzLine: { color: "#2a2f38", labelBackgroundColor: "#1c2028" },
    },
    handleScale: { mouseWheel: false, pinch: true },
  });
}

/** Price chart with RIFT overlays: trader entry/TP/SL levels and callout pins. */
export function PriceChart({
  candles,
  levels = [],
  pins = [],
  mode = "area",
  overlay = true,
  height = 300,
}: {
  candles: Candle[];
  levels?: Level[];
  pins?: Pin[];
  mode?: "area" | "candles";
  overlay?: boolean;
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !candles.length) return;
    const chart = baseChart(ref.current);
    const up = candles[candles.length - 1].close >= candles[0].open;
    const data = candles.map((c) => ({ time: Math.floor(c.time / 1000) as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close }));
    const series =
      mode === "candles"
        ? chart.addSeries(CandlestickSeries, {
            upColor: COLORS.bull,
            downColor: COLORS.bear,
            borderVisible: false,
            wickUpColor: COLORS.bull,
            wickDownColor: COLORS.bear,
          })
        : chart.addSeries(AreaSeries, {
            lineColor: up ? COLORS.bull : COLORS.bear,
            topColor: up ? "rgba(49,230,166,0.22)" : "rgba(255,92,119,0.22)",
            bottomColor: "rgba(0,0,0,0)",
            lineWidth: 2,
            priceLineColor: COLORS.rift,
          });
    if (mode === "candles") series.setData(data);
    else series.setData(data.map((d) => ({ time: d.time, value: d.close })));

    if (overlay) {
      for (const l of levels) {
        series.createPriceLine({
          price: l.price,
          color: l.kind === "entry" ? COLORS.ice : l.kind === "tp" ? COLORS.bull : COLORS.bear,
          lineStyle: LineStyle.Dashed,
          lineWidth: 1,
          axisLabelVisible: false,
          title: `${l.kind === "entry" ? "Entry" : l.kind.toUpperCase()} · ${l.traders} trader${l.traders === 1 ? "" : "s"}`,
        });
      }
      const first = data[0].time;
      const times = data.map((d) => d.time);
      const markers = pins
        .map((p) => {
          const t = Math.floor(Date.parse(p.created_at) / 1000);
          if (t < first) return null;
          // Snap to the nearest candle so markers land on the series.
          let best = times[0];
          for (const x of times) if (Math.abs(x - t) < Math.abs(best - t)) best = x;
          return {
            time: best as UTCTimestamp,
            position: p.direction === "long" ? ("belowBar" as const) : ("aboveBar" as const),
            color: p.direction === "long" ? COLORS.bull : COLORS.bear,
            shape: p.direction === "long" ? ("arrowUp" as const) : ("arrowDown" as const),
            text: `@${p.username}`,
          };
        })
        .filter((m): m is NonNullable<typeof m> => Boolean(m))
        .sort((a, b) => a.time - b.time);
      if (markers.length) createSeriesMarkers(series, markers);
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [candles, levels, pins, mode, overlay]);
  return <div ref={ref} style={{ height }} className="w-full" />;
}

export function ProbabilityChart({ points, height = 220 }: { points: { time: number; probability: number }[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current || !points.length) return;
    const chart = baseChart(ref.current);
    chart.applyOptions({ rightPriceScale: { scaleMargins: { top: 0.1, bottom: 0.1 } } });
    const s = chart.addSeries(AreaSeries, {
      lineColor: COLORS.rift,
      topColor: "rgba(143,123,255,0.25)",
      bottomColor: "rgba(0,0,0,0)",
      lineWidth: 2,
      priceFormat: { type: "custom", formatter: (v: number) => `${Math.round(v * 100)}%` },
    });
    const seen = new Set<number>();
    s.setData(
      points
        .map((p) => ({ time: Math.floor(p.time / 1000) as UTCTimestamp, value: p.probability }))
        .filter((p) => (seen.has(p.time) ? false : (seen.add(p.time), true)))
        .sort((a, b) => a.time - b.time),
    );
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points]);
  return <div ref={ref} style={{ height }} className="w-full" />;
}
