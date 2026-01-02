import { useState, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Area, ComposedChart } from "recharts";
import { TrendingUp, TrendingDown, Minus, X } from "lucide-react";
import { LabResult } from "@/types/medical";
import { format } from "date-fns";

interface LabTrendChartProps {
  labs: LabResult[];
  onClose: () => void;
}

export function LabTrendChart({ labs, onClose }: LabTrendChartProps) {
  const [selectedTest, setSelectedTest] = useState<string>("");
  const [selectedPatient, setSelectedPatient] = useState<string>("all");

  // Get unique test names and patients
  const testNames = useMemo(() => {
    const names = new Set<string>();
    labs.forEach(lab => names.add(lab.testName));
    return Array.from(names).sort();
  }, [labs]);

  const patientNames = useMemo(() => {
    const names = new Set<string>();
    labs.forEach(lab => names.add(lab.patientName));
    return Array.from(names).sort();
  }, [labs]);

  // Filter and prepare chart data
  const chartData = useMemo(() => {
    if (!selectedTest) return [];

    return labs
      .filter(lab => 
        lab.testName === selectedTest && 
        (selectedPatient === "all" || lab.patientName === selectedPatient) &&
        lab.value !== undefined
      )
      .sort((a, b) => a.testDate.getTime() - b.testDate.getTime())
      .map(lab => ({
        date: format(lab.testDate, "MMM d, yyyy"),
        value: lab.value,
        isAbnormal: lab.isAbnormal,
        patientName: lab.patientName,
        referenceRange: lab.referenceRange,
      }));
  }, [labs, selectedTest, selectedPatient]);

  // Calculate reference range bounds
  const referenceBounds = useMemo(() => {
    const firstWithRef = chartData.find(d => d.referenceRange);
    if (!firstWithRef?.referenceRange) return null;

    const match = firstWithRef.referenceRange.match(/(\d+\.?\d*)\s*-\s*(\d+\.?\d*)/);
    if (match) {
      return { low: parseFloat(match[1]), high: parseFloat(match[2]) };
    }
    return null;
  }, [chartData]);

  // Calculate trend
  const trend = useMemo(() => {
    if (chartData.length < 2) return null;
    const first = chartData[0].value || 0;
    const last = chartData[chartData.length - 1].value || 0;
    const change = ((last - first) / first) * 100;
    return {
      direction: change > 5 ? "up" : change < -5 ? "down" : "stable",
      percentage: Math.abs(change).toFixed(1),
    };
  }, [chartData]);

  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-lg">Lab Trend Analysis</CardTitle>
          <Button variant="ghost" size="icon" onClick={onClose}>
            <X className="w-4 h-4" />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex gap-4 mb-6">
          <div className="flex-1">
            <Select value={selectedTest} onValueChange={setSelectedTest}>
              <SelectTrigger>
                <SelectValue placeholder="Select a test to view trends" />
              </SelectTrigger>
              <SelectContent>
                {testNames.map(name => (
                  <SelectItem key={name} value={name}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="w-48">
            <Select value={selectedPatient} onValueChange={setSelectedPatient}>
              <SelectTrigger>
                <SelectValue placeholder="Filter by patient" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Patients</SelectItem>
                {patientNames.map(name => (
                  <SelectItem key={name} value={name}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {!selectedTest ? (
          <div className="h-[300px] flex items-center justify-center text-muted-foreground">
            Select a test to view its trend over time
          </div>
        ) : chartData.length === 0 ? (
          <div className="h-[300px] flex items-center justify-center text-muted-foreground">
            No data available for the selected test
          </div>
        ) : (
          <>
            {/* Trend indicator */}
            {trend && (
              <div className="flex items-center gap-2 mb-4">
                <span className="text-sm text-muted-foreground">Trend:</span>
                {trend.direction === "up" && (
                  <span className="flex items-center gap-1 text-amber-600">
                    <TrendingUp className="w-4 h-4" />
                    +{trend.percentage}%
                  </span>
                )}
                {trend.direction === "down" && (
                  <span className="flex items-center gap-1 text-blue-600">
                    <TrendingDown className="w-4 h-4" />
                    -{trend.percentage}%
                  </span>
                )}
                {trend.direction === "stable" && (
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <Minus className="w-4 h-4" />
                    Stable
                  </span>
                )}
                {referenceBounds && (
                  <span className="text-sm text-muted-foreground ml-4">
                    Reference: {referenceBounds.low} - {referenceBounds.high}
                  </span>
                )}
              </div>
            )}

            <div className="h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis 
                    dataKey="date" 
                    tick={{ fontSize: 12 }}
                    className="text-muted-foreground"
                  />
                  <YAxis 
                    tick={{ fontSize: 12 }}
                    className="text-muted-foreground"
                    domain={referenceBounds ? [
                      Math.min(referenceBounds.low * 0.8, Math.min(...chartData.map(d => d.value || 0))),
                      Math.max(referenceBounds.high * 1.2, Math.max(...chartData.map(d => d.value || 0)))
                    ] : ['auto', 'auto']}
                  />
                  <Tooltip 
                    contentStyle={{
                      backgroundColor: 'hsl(var(--card))',
                      border: '1px solid hsl(var(--border))',
                      borderRadius: '8px',
                    }}
                    labelStyle={{ color: 'hsl(var(--foreground))' }}
                    formatter={(value: number, name: string, props: any) => [
                      <span className={props.payload.isAbnormal ? "text-red-600 font-bold" : ""}>
                        {value}
                      </span>,
                      props.payload.patientName
                    ]}
                  />
                  {referenceBounds && (
                    <>
                      <ReferenceLine 
                        y={referenceBounds.low} 
                        stroke="hsl(var(--primary))" 
                        strokeDasharray="5 5"
                        label={{ value: "Low", position: "left", fontSize: 10 }}
                      />
                      <ReferenceLine 
                        y={referenceBounds.high} 
                        stroke="hsl(var(--primary))" 
                        strokeDasharray="5 5"
                        label={{ value: "High", position: "left", fontSize: 10 }}
                      />
                    </>
                  )}
                  <Line 
                    type="monotone" 
                    dataKey="value" 
                    stroke="hsl(var(--primary))" 
                    strokeWidth={2}
                    dot={(props: any) => {
                      const { cx, cy, payload } = props;
                      return (
                        <circle
                          key={`dot-${cx}-${cy}`}
                          cx={cx}
                          cy={cy}
                          r={6}
                          fill={payload.isAbnormal ? "hsl(var(--destructive))" : "hsl(var(--primary))"}
                          stroke="white"
                          strokeWidth={2}
                        />
                      );
                    }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
