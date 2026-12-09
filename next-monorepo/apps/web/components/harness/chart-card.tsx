"use client"

import * as React from "react"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
} from "recharts"
import { DownloadIcon } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@workspace/ui/components/chart"

type Row = Record<string, string | number | boolean | null>

export type ChartSpec = {
  title: string
  subtitle?: string | null
  note?: string | null
  chart_type: "scatter" | "line" | "bar" | "area"
  x_key: string
  x_label?: string | null
  y_label?: string | null
  label_key?: string | null
  highlight?: number[]
  series: { key: string; label?: string | null; color?: string | null }[]
  data: Row[]
}

function toCsv(rows: Row[]) {
  const keys = Object.keys(rows[0] ?? {})
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v)
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  return [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\n")
}

function ScatterTip({
  active,
  payload,
  spec,
}: {
  active?: boolean
  payload?: { payload?: Row & { __x: number; __y: number; __series: string } }[]
  spec: ChartSpec
}) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-md">
      {spec.label_key && point[spec.label_key] !== undefined && (
        <div className="font-medium">{String(point[spec.label_key])}</div>
      )}
      <div className="text-muted-foreground">
        {spec.x_label ?? spec.x_key}: <span className="text-foreground tabular-nums">{point.__x}</span>
      </div>
      <div className="text-muted-foreground">
        {point.__series}: <span className="text-foreground tabular-nums">{point.__y}</span>
      </div>
    </div>
  )
}

// The spec comes from the model, so only plain color values reach CSS.
const SAFE_COLOR =
  /^(#[0-9a-f]{3,8}|[a-z]+|(rgba?|hsla?|oklch|oklab)\([\d\s.,%/+-]+\))$/i

export function ChartCard({ spec }: { spec: ChartSpec }) {
  const colors = new Map(
    spec.series.map((s, i) => [
      s.key,
      s.color && SAFE_COLOR.test(s.color) ? s.color : `var(--chart-${(i % 5) + 1})`,
    ])
  )
  const colorOf = (s: { key: string }) => colors.get(s.key)
  const config = Object.fromEntries(
    spec.series.map((s) => [s.key, { label: s.label ?? s.key, color: colorOf(s) }])
  ) satisfies ChartConfig
  const highlight = new Set(spec.highlight ?? [])
  const axisLabel = (value?: string | null) =>
    value ? { value, position: "insideBottom" as const, offset: -4 } : undefined

  const xAxis = (
    <XAxis
      dataKey={spec.chart_type === "scatter" ? "__x" : spec.x_key}
      type={spec.chart_type === "scatter" ? "number" : "category"}
      domain={["auto", "auto"]}
      tickLine={false}
      axisLine={false}
      tickMargin={8}
      label={axisLabel(spec.x_label)}
      height={spec.x_label ? 44 : 30}
    />
  )
  const yAxis = (
    <YAxis
      dataKey={spec.chart_type === "scatter" ? "__y" : undefined}
      type="number"
      domain={["auto", "auto"]}
      tickLine={false}
      axisLine={false}
      width={48}
      label={
        spec.y_label
          ? { value: spec.y_label, angle: -90, position: "insideLeft", offset: 4 }
          : undefined
      }
    />
  )
  const legend = spec.series.length > 1 && (
    <ChartLegend content={<ChartLegendContent />} />
  )

  let chart: React.ReactElement
  if (spec.chart_type === "scatter") {
    chart = (
      <ScatterChart margin={{ left: 8, right: 8, top: 8, bottom: 8 }}>
        <CartesianGrid />
        {xAxis}
        {yAxis}
        <ChartTooltip cursor={false} content={<ScatterTip spec={spec} />} />
        {legend}
        {spec.series.flatMap((s) => {
          const points = spec.data.map((row, index) => ({
            ...row,
            __x: Number(row[spec.x_key]),
            __y: Number(row[s.key]),
            __series: s.label ?? s.key,
            __index: index,
          }))
          return [
            <Scatter
              key={s.key}
              name={s.label ?? s.key}
              data={points.filter((p) => !highlight.has(p.__index))}
              fill={colorOf(s)}
              fillOpacity={highlight.size > 0 ? 0.6 : 0.9}
            />,
            highlight.size > 0 ? (
              <Scatter
                key={`${s.key}-highlight`}
                name={`${s.label ?? s.key} (highlighted)`}
                legendType="none"
                data={points.filter((p) => highlight.has(p.__index))}
                fill={colorOf(s)}
                stroke="var(--foreground)"
                strokeWidth={1.5}
              />
            ) : null,
          ]
        })}
      </ScatterChart>
    )
  } else if (spec.chart_type === "bar") {
    chart = (
      <BarChart data={spec.data} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} />
        {xAxis}
        {yAxis}
        <ChartTooltip content={<ChartTooltipContent />} />
        {legend}
        {spec.series.map((s) => (
          <Bar key={s.key} dataKey={s.key} fill={colorOf(s)} radius={4} />
        ))}
      </BarChart>
    )
  } else if (spec.chart_type === "area") {
    chart = (
      <AreaChart data={spec.data} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} />
        {xAxis}
        {yAxis}
        <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
        {legend}
        {spec.series.map((s) => (
          <Area
            key={s.key}
            dataKey={s.key}
            type="monotone"
            fill={colorOf(s)}
            fillOpacity={0.3}
            stroke={colorOf(s)}
          />
        ))}
      </AreaChart>
    )
  } else {
    chart = (
      <LineChart data={spec.data} margin={{ left: 8, right: 8, top: 8 }}>
        <CartesianGrid vertical={false} />
        {xAxis}
        {yAxis}
        <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
        {legend}
        {spec.series.map((s) => (
          <Line
            key={s.key}
            dataKey={s.key}
            type="monotone"
            stroke={colorOf(s)}
            strokeWidth={2}
            dot={spec.data.length <= 40}
          />
        ))}
      </LineChart>
    )
  }

  return (
    <figure className="flex flex-col gap-3 py-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex flex-col gap-0.5">
          <span className="font-semibold">{spec.title}</span>
          {spec.subtitle && (
            <span className="text-sm text-muted-foreground">{spec.subtitle}</span>
          )}
        </div>
        {spec.note && (
          <span className="text-xs text-muted-foreground">{spec.note}</span>
        )}
      </figcaption>
      <ChartContainer config={config} className="aspect-auto h-72 w-full">
        {chart}
      </ChartContainer>
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            const blob = new Blob([toCsv(spec.data)], { type: "text/csv" })
            const url = URL.createObjectURL(blob)
            const a = document.createElement("a")
            a.href = url
            a.download = `${spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`
            a.click()
            URL.revokeObjectURL(url)
          }}
        >
          <DownloadIcon />
          Data
        </Button>
      </div>
    </figure>
  )
}
