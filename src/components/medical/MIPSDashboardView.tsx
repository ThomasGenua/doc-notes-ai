import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { BarChart3, TrendingUp, Target, Award, CheckCircle, AlertTriangle } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, RadialBarChart, RadialBar, Legend } from "recharts";

const COMPOSITE_SCORE = 78.5;
const categories = [
  { name: "Quality", weight: 30, score: 82, maxPoints: 30, color: "hsl(var(--primary))" },
  { name: "Cost", weight: 30, score: 71, maxPoints: 30, color: "hsl(var(--chart-2))" },
  { name: "Improvement Activities", weight: 15, score: 100, maxPoints: 15, color: "hsl(var(--chart-3))" },
  { name: "Promoting Interoperability", weight: 25, score: 68, maxPoints: 25, color: "hsl(var(--chart-4))" },
];

const measures = [
  { id: "PREV-12", name: "Screening for Depression", performance: 88, benchmark: 75, status: "met" },
  { id: "PREV-10", name: "Colorectal Cancer Screening", performance: 72, benchmark: 80, status: "below" },
  { id: "DM-2", name: "Diabetes: HbA1c Control", performance: 91, benchmark: 70, status: "met" },
  { id: "HTN-2", name: "Controlling High Blood Pressure", performance: 65, benchmark: 72, status: "below" },
  { id: "CMS-122", name: "Diabetes: Eye Exam", performance: 54, benchmark: 60, status: "below" },
  { id: "CMS-50", name: "Closing Referral Loop", performance: 83, benchmark: 65, status: "met" },
];

const trendData = [
  { quarter: "Q1 2025", score: 68 }, { quarter: "Q2 2025", score: 72 },
  { quarter: "Q3 2025", score: 75 }, { quarter: "Q4 2025", score: 78.5 },
];

const actionItems = [
  { priority: "high", text: "Improve BP control rate — currently 65%, benchmark 72%", category: "Quality" },
  { priority: "high", text: "Schedule diabetic eye exams for 12 overdue patients", category: "Quality" },
  { priority: "medium", text: "Complete 2 more eCQM submissions for Promoting Interoperability", category: "PI" },
  { priority: "low", text: "Document 1 more improvement activity for full credit", category: "IA" },
];

export function MIPSDashboardView() {
  const gaugeData = [{ name: "Score", value: COMPOSITE_SCORE, fill: COMPOSITE_SCORE >= 75 ? "hsl(var(--primary))" : "hsl(var(--destructive))" }];

  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <BarChart3 className="w-6 h-6 text-primary" /> MIPS/MACRA Dashboard
        </h1>
        <p className="text-muted-foreground">Quality performance tracking and CMS benchmarks</p>
      </div>

      {/* Composite Score + Categories */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
        <Card className="md:col-span-1">
          <CardContent className="p-6 flex flex-col items-center justify-center">
            <div className="relative w-32 h-32">
              <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
                <circle cx="60" cy="60" r="50" fill="none" stroke="hsl(var(--muted))" strokeWidth="10" />
                <circle cx="60" cy="60" r="50" fill="none" stroke="hsl(var(--primary))" strokeWidth="10"
                  strokeDasharray={`${(COMPOSITE_SCORE / 100) * 314} 314`} strokeLinecap="round" />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-bold text-foreground">{COMPOSITE_SCORE}</span>
                <span className="text-xs text-muted-foreground">/ 100</span>
              </div>
            </div>
            <p className="mt-2 text-sm font-medium text-foreground">Composite Score</p>
            <Badge className={COMPOSITE_SCORE >= 75 ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400" : "bg-orange-100 text-orange-800"}>
              {COMPOSITE_SCORE >= 75 ? "No Penalty" : "At Risk"}
            </Badge>
          </CardContent>
        </Card>

        {categories.map(cat => (
          <Card key={cat.name}>
            <CardContent className="p-4 space-y-2">
              <p className="text-sm font-medium text-muted-foreground">{cat.name}</p>
              <p className="text-2xl font-bold text-foreground">{cat.score}<span className="text-sm text-muted-foreground">%</span></p>
              <Progress value={cat.score} className="h-2" />
              <p className="text-xs text-muted-foreground">Weight: {cat.weight}% · {Math.round(cat.score * cat.weight / 100)}/{cat.maxPoints} pts</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Measures Table */}
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Target className="w-5 h-5" />Quality Measures</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-3">
            {measures.map(m => (
              <div key={m.id} className="flex items-center gap-4 p-3 rounded-lg bg-muted/50">
                {m.status === "met" ? <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0" /> : <AlertTriangle className="w-5 h-5 text-orange-500 flex-shrink-0" />}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs">{m.id}</Badge>
                    <span className="text-sm font-medium text-foreground truncate">{m.name}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <Progress value={m.performance} className="flex-1 h-2" />
                    <span className="text-xs text-muted-foreground w-16 text-right">{m.performance}%</span>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">Benchmark</p>
                  <p className="text-sm font-medium text-foreground">{m.benchmark}%</p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Trend Chart */}
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><TrendingUp className="w-5 h-5" />Score Trend</CardTitle></CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="quarter" tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip />
                <Bar dataKey="score" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Action Items */}
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Award className="w-5 h-5" />Action Items</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-3">
              {actionItems.map((item, i) => (
                <div key={i} className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
                  <Badge className={item.priority === "high" ? "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400" : item.priority === "medium" ? "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400" : "bg-muted text-muted-foreground"}>
                    {item.priority}
                  </Badge>
                  <div>
                    <p className="text-sm text-foreground">{item.text}</p>
                    <p className="text-xs text-muted-foreground mt-1">{item.category}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
