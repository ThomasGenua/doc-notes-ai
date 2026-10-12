import { FileText, Stethoscope, ClipboardList, HelpCircle, AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { passageAround, type ReviewSource, type SourceMatch } from "@/lib/sourceLocator";
import { formatClinicTime } from "@/lib/clinicTime";
import { sourceProvenance } from "@/lib/reviewSources";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import type { ReactNode } from 'react';

/**
 * The source passage behind a finding, in the source it actually came from.
 *
 * Inline rather than in a dialog, deliberately. The clinician is checking a
 * line of the note against what was said, and a modal takes the note away at
 * exactly the moment they need to compare the two — which is how you end up
 * with the workflow this feature exists to replace: open a dialog, memorise a
 * sentence, close it, edit, reopen to check.
 *
 * WHAT THIS WILL NOT DO
 *
 * It will not show a passage it is not sure about. A quote found in two places
 * gets an occurrence stepper rather than a confident highlight on the first
 * one, and a quote found nowhere says so. A highlight is a claim that these
 * exact words are here, and a wrong one sends a clinician to verify the note
 * against a passage that was never its source — worse than showing nothing,
 * because it looks like it worked.
 *
 * Optional playback is supplied only by a current, recording-bound index.
 * Recording-segment boundaries are labeled as such, never as word timestamps.
 */

const KIND_ICON = {
  intake: FileText,
  transcript: Stethoscope,
  chart: ClipboardList,
  supplement: FileText,
} as const;

type Ui = ReturnType<typeof useUiTranslation>;

/**
 * The English label each kind carries in buildReviewSources. Compared against
 * the stored `source.label`, never displayed — display goes through kindLabel.
 */
const KIND_LABEL = {
  intake: 'Pre-visit patient report',
  transcript: "Encounter transcript",
  chart: "Chart material",
  supplement: "Clinician addition",
} as const;

function kindLabel(kind: ReviewSource["kind"], ui: Ui): string {
  switch (kind) {
    case 'intake': return ui('Pre-visit patient report');
    case "transcript": return ui("Encounter transcript");
    case "chart": return ui("Chart material");
    case "supplement": return ui("Clinician addition");
    default: return String(kind);
  }
}

/**
 * The labels buildReviewSources writes, shown in the interface language. A
 * label this does not recognise is shown as it is; a section name after the
 * dash is the note's own heading and is never looked up.
 */
const ADDITION_WITH_SECTION = "Clinician addition after the visit — ";
function sourceLabel(label: string, ui: Ui): string {
  if(label==='Pre-visit patient report')return ui(label);
  if (label === "Chart material available when the note was written") {
    return ui("Chart material available when the note was written");
  }
  if (label === "Clinician addition after the visit") return ui("Clinician addition after the visit");
  if (label.startsWith(ADDITION_WITH_SECTION)) {
    return ui("Clinician addition after the visit — {section}", { section: label.slice(ADDITION_WITH_SECTION.length) });
  }
  return label;
}

interface SourcePassageProps {
  match: SourceMatch;
  sources: readonly ReviewSource[];
  /** Which occurrence to show, when the quote appears more than once. */
  occurrence: number;
  onOccurrenceChange: (next: number) => void;
  /** The quote as the check reported it, for the states with nothing to show. */
  quote: string;
  /** The check cited something that is not in any source. */
  citationFailed?: boolean;
  renderAudioLink?: (sourceText: string, quote: string) => ReactNode;
}

export function SourcePassage({
  match,
  sources,
  occurrence,
  onOccurrenceChange,
  quote,
  citationFailed = false,
  renderAudioLink,
}: SourcePassageProps) {
  const ui = useUiTranslation();
  if (citationFailed) {
    return (
      <Unavailable
        icon={AlertTriangle}
        title={ui("Source could not be verified")}
        // The quoted words are deliberately not repeated. They were checked
        // against every source and are in none of them, so printing them here
        // would put a fabricated passage on screen in the place a clinician
        // reads for evidence.
        body={ui('The cited passage is not in the sources loaded for this check. The warning may still be right; the citation is not. Compare this line with the original sources.')}
      />
    );
  }

  if (match.status === "no-quote") {
    return (
      <Unavailable
        title={ui("No supporting source")}
        // Said as a finding rather than as a failure. An unsupported claim has
        // no quote BY DESIGN — the check is told to return an empty one rather
        // than invent a citation — so reporting it as a search that went wrong
        // would misdescribe the most important row in the panel.
        body={ui('No supporting passage was found in the sources loaded for this check. This is a finding, not a loading error.')}
      />
    );
  }

  if (match.status === "unmatched") {
    return (
      <Unavailable
        icon={AlertTriangle}
        title={ui("Source could not be verified")}
        body={
          quote
            ? ui("The check quoted “{quote}”, and those words are not in any of the sources. The finding may still be worth your attention; the citation is not.", { quote })
            : ui("The quoted text could not be found in any source.")
        }
      />
    );
  }

  const source = sources.find((s) => s.id === match.sourceId);
  if (!source || match.ranges.length === 0) {
    return (
      <Unavailable
        icon={AlertTriangle}
        title={ui("Source unavailable")}
        body={ui("The source this was matched against is no longer loaded. Re-run the check to look again.")}
      />
    );
  }

  const total = match.ranges.length;
  const index = Math.min(Math.max(occurrence, 0), total - 1);
  const range = match.ranges[index]!;
  const passage = passageAround(source.text, range);
  const Icon = KIND_ICON[source.kind];

  return (
    <div className="rounded-md border border-border bg-background p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="gap-1.5 font-normal">
          <Icon className="w-3.5 h-3.5" />
          {kindLabel(source.kind, ui)}
        </Badge>
        {/* Only when it says something the badge does not. The transcript's
            label IS its kind, and printing both read as a stutter. */}
        {source.label !== KIND_LABEL[source.kind] && (
          <span className="text-xs text-muted-foreground">{sourceLabel(source.label, ui)}</span>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {sourceProvenance(source, (d) => formatClinicTime(d, "d MMM yyyy, h:mm a"), ui)}
      </p>

      {match.precision === "lenient" && (
        // Worth one line. A match that needed punctuation tolerance is a
        // slightly weaker claim than a verbatim one, and the difference is
        // invisible unless it is said.
        <p className="text-xs text-muted-foreground">
          {ui("Matched ignoring punctuation, so the wording differs slightly from the quote.")}
        </p>
      )}

      {total > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30">
            {ui("Appears {count} times", { count: total })}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {ui("Showing {index} of {total} — check this is the one meant", { index: index + 1, total })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            disabled={index === 0}
            onClick={() => onOccurrenceChange(index - 1)}
          >
            {ui("Previous")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            disabled={index === total - 1}
            onClick={() => onOccurrenceChange(index + 1)}
          >
            {ui("Next")}
          </Button>
        </div>
      )}

      {match.alsoIn.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {match.alsoIn.length === 1
            ? ui("The same words also appear in {count} other source, so which one the note drew on cannot be established from the text alone.", { count: match.alsoIn.length })
            : ui("The same words also appear in {count} other sources, so which one the note drew on cannot be established from the text alone.", { count: match.alsoIn.length })}
        </p>
      )}

      {/* The record, sliced from what is stored. Whitespace is preserved so a
          transcript's turns read as turns rather than as one paragraph. */}
      <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
        {passage.truncatedStart && <span className="text-muted-foreground">…</span>}
        <span className="text-muted-foreground">{passage.before}</span>
        <mark className="rounded bg-amber-200/70 dark:bg-amber-500/30 px-0.5 text-foreground">
          {passage.match}
        </mark>
        <span className="text-muted-foreground">{passage.after}</span>
        {passage.truncatedEnd && <span className="text-muted-foreground">…</span>}
      </p>

      {source.kind === 'transcript' && total === 1 && match.alsoIn.length === 0 &&
        renderAudioLink?.(source.text, passage.match)}

      <p className="text-xs text-muted-foreground">
        {/* The sentence this component exists to keep honest. */}
        {ui("These words are in this source. Whether the note uses them correctly is still yours to judge.")}
      </p>
    </div>
  );
}

function Unavailable({
  icon: Icon = HelpCircle,
  title,
  body,
}: {
  icon?: typeof HelpCircle;
  title: string;
  body: string;
}) {
  return (
    <div className="rounded-md border border-dashed border-border bg-background p-3 space-y-1">
      <p className="text-sm font-medium flex items-center gap-1.5">
        <Icon className="w-4 h-4 text-muted-foreground shrink-0" />
        {title}
      </p>
      <p className="text-xs text-muted-foreground break-words">{body}</p>
    </div>
  );
}
