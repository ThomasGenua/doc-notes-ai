import { useMemo } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ReferenceLine,
  ReferenceDot,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { format, differenceInWeeks } from "date-fns";

export type TrendPoint = { date: string; score: number };

interface Props {
  instrument: "phq9" | "gad7" | "audit_c" | string;
  points: TrendPoint[]; // oldest -> newest
  height?: number;
}

const REMISSION: Record<string, number> = { phq9: 5, gad7: 5, audit_c: 3 };
const MAX_SCORE: Record<string, number> = { phq9: 27, gad7: 21, audit_c: 12 };

/**
 * CoCM treatment-to-target visual:
 * - Baseline = first (oldest) score
 * - Response = 50% drop from baseline
 * - Remission = below instrument-specific threshold
 * - "Not improving" = 10+ weeks since baseline with <50% drop
 */
export function ScreeningTrendChart({ instrument, points, height = 200 }: Props) {
  const remissionCut = REMISSION[instrument] ?? 5;
  const max = MAX_SCORE[instrument] ?? Math.max(20, ...points.map((p) => p.score));

  const { data, baseline, current, responseTarget, status, weeks } = useMemo(() => {
    if (points.length === 0) {
      return { data: [], baseline: null, current: null, responseTarget: null, status: "no-data", weeks: 0 };
    }
    const baseline = points[0];
    const current = points[points.length - 1];
    const responseTarget = baseline.score * 0.5;
    const weeks = differenceInWeeks(new Date(current.date), new Date(baseline.date));
    let status: "remission" | "response" | "not-improving" | "in-treatment" = "in-treatment";
    if (current.score < remissionCut) status = "remission";
    else if (current.score <= responseTarget) status = "response";
    else if (weeks >= 10) status = "not-improving";

    const data = points.map((p) => ({
      label: format(new Date(p.date), "MMM d"),
      score: p.score,
      dateISO: p.date,
    }));
    return { data, baseline, current, responseTarget, status, weeks };
  }, [points, remissionCut]);

  if (data.length === 0) {
    return (
      <div className="text-sm text-muted-foreground py-4 text-center">
        No data points yet.
      </div>
    );
  }

  const statusBadge = () => {
    switch (status) {
      case "remission":
        return <Badge className="bg-emerald-600 hover:bg-emerald-600">Remission</Badge>;
      case "response":
        return <Badge className="bg-blue-600 hover:bg-blue-600">Response (≥50% drop)</Badge>;
      case "not-improving":
        return <Badge variant="destructive">Not improving — consider psych consult</Badge>;
      default:
        return <Badge variant="secondary">In treatment</Badge>;
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium uppercase tracking-wide">{instrument}</span>
        <span className="text-muted-foreground">
          Baseline {baseline?.score} → Current <strong>{current?.score}</strong> · {weeks}w in treatment
        </span>
        {statusBadge()}
      </div>
      <div style={{ width: "100%", height }}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis domain={[0, max]} tick={{ fontSize: 11 }} />
            <Tooltip
              contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 12 }}
            />
            {responseTarget !== null && (
              <ReferenceLine
                y={responseTarget}
                stroke="hsl(var(--primary))"
                strokeDasharray="4 4"
                label={{ value: "Response 50%", position: "right", fontSize: 10, fill: "hsl(var(--primary))" }}
              />
            )}
            <ReferenceLine
              y={remissionCut}
              stroke="hsl(142 76% 36%)"
              strokeDasharray="4 4"
              label={{ value: "Remission", position: "right", fontSize: 10, fill: "hsl(142 76% 36%)" }}
            />
            <Line
              type="monotone"
              dataKey="score"
              stroke="hsl(var(--primary))"
              strokeWidth={2}
              dot={{ r: 3 }}
              activeDot={{ r: 5 }}
            />
            {baseline && (
              <ReferenceDot x={format(new Date(baseline.date), "MMM d")} y={baseline.score} r={4} fill="hsl(var(--muted-foreground))" stroke="none" />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
