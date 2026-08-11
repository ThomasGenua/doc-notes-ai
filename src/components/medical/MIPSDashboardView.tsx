import { Card, CardContent } from "@/components/ui/card";
import { BarChart3, Info } from "lucide-react";

/**
 * MIPS/MACRA quality reporting. Nothing behind this screen is implemented — it
 * reads no table and computes nothing.
 *
 * It previously rendered a full performance report out of module-level
 * constants: a 78.5 composite score with a "No Penalty" badge, four category
 * scores, six named quality measures with benchmarks, a four-quarter upward
 * trend, and action items naming patient counts ("Schedule diabetic eye exams
 * for 12 overdue patients"). None of it came from this practice's data, so a
 * physician reading it saw an identical report to every other physician and
 * could conclude they faced no payment adjustment when nobody had measured.
 *
 * Worth settling before anyone builds it: MIPS is a US CMS program and this
 * product primarily serves Canadian physicians, for whom the screen has no
 * meaning at all. The route is kept so the decision is made deliberately.
 */
export function MIPSDashboardView() {
  return (
    <div className="flex-1 overflow-auto p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
          <BarChart3 className="w-6 h-6 text-primary" /> MIPS/MACRA Dashboard
        </h1>
        <p className="text-muted-foreground">Quality performance tracking and CMS benchmarks</p>
      </div>

      <Card>
        <CardContent className="pt-6 flex items-start gap-3">
          <Info className="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-medium text-foreground">MIPS reporting isn't implemented</p>
            <p className="text-sm text-muted-foreground">
              This screen does not calculate a composite score, measure performance against CMS
              benchmarks, or track improvement activities. No quality data is collected for it.
              Do not use it to judge your standing under MIPS or to plan for a payment adjustment.
            </p>
            <p className="text-sm text-muted-foreground">
              MIPS is a US Medicare program. If your practice reports under it, use your CMS
              submission channel; if you practise outside the US, it does not apply to you.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
