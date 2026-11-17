import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Copy, Download, FileSignature, Loader2, Printer, Send, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuditLog } from "@/hooks/useAuditLog";
import { useToast } from "@/hooks/use-toast";
import { useUiTranslation } from "@/hooks/useUiTranslation";
import { escapeHtml } from "@/lib/htmlEscape";
import { fitRows } from "@/lib/letterRows";
import type { FaxJob } from "@/lib/fax";
import { FaxSendDialog } from "./FaxSendDialog";
import { letterSnapshotSaver } from '@/lib/chartLetters';

/** A document as written, with the patient it was written for. Never read the patient from a form afterwards. */
export interface WrittenDocument {
  text: string;
  patientId: string;
  patientName: string;
}

interface LetterReleaseCardProps {
  /** Null until something has been written. */
  document: WrittenDocument | null;
  onTextChange: (text: string) => void;
  /** Recorded with each disclosure, so the audit trail says what kind of document left. */
  auditKind: "referral_letter" | "work_note" | "completed_form" | "lab_requisition";
  /** Extra, non-PHI detail for the audit row (a specialty, a document type). */
  auditDetail?: Record<string, unknown>;
  /** "Letter for X to Y", already translated. */
  subjectLine: string;
  fileName: string;
  /** Title of the print window, already translated. */
  printTitle: string;
  faxSubject: string;
  faxRecipient: string;
  faxKind: FaxJob["document_kind"];
  emptyTitle: string;
  emptyHint: string;
  /**
   * Changes each time a document is written (its timestamp will do). When it
   * does, the letter is brought into view and focused: on a phone the form is
   * a screen and a half tall and the letter starts below it, so writing it
   * otherwise looked like nothing had happened.
   */
  writtenKey?: number | string;
  /** A chart snapshot is read-only and is never saved again on reprinting. */
  savedDocumentId?: string;
  defaultFax?: string;
  referralId?: string | null;
  /**
   * Freezes the same chart copy that Download PDF and Start referral use.
   * Absent, the card saves the text alone.
   */
  persistChartCopy?: () => Promise<{ id: string }>;
  /** Identity of that copy. When it changes, the chart does not yet hold this version. */
  chartCopyKey?: string;
  /** Selected chart documents included in the copy. Zero means the letter includes none. */
  documentsIncluded?: number;
  /**
   * Already translated. While set, the text can still be edited but nothing
   * can be saved or released; the reason is shown instead.
   */
  releaseHold?: string | null;
}

/**
 * The half of a letter screen that is the same for every kind of letter: the
 * editable text, and the four ways it leaves.
 *
 * Every way out is a disclosure, and each is recorded BEFORE it is made — a
 * letter that cannot be recorded does not go out (useAuditLog). The patient in
 * the record and in the fax is the one the text was written for, taken from the
 * document handed in here, never from whatever a form shows by now. That is the
 * defect this exists to make impossible: a letter written for one patient
 * released under the chart of the next one chosen.
 */
export function LetterReleaseCard({
  document: written,
  onTextChange,
  auditKind,
  auditDetail = {},
  subjectLine,
  fileName,
  printTitle,
  faxSubject,
  faxRecipient,
  faxKind,
  emptyTitle,
  emptyHint,
  writtenKey,
  savedDocumentId,
  defaultFax = '',
  referralId = null,
  persistChartCopy,
  chartCopyKey,
  documentsIncluded = 0,
  releaseHold = null,
}: LetterReleaseCardProps) {
  const ui = useUiTranslation();
  const { toast } = useToast();
  const { logAction } = useAuditLog();
  const [faxOpen, setFaxOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const firstKey = useRef(writtenKey);
  const saveSnapshot = useRef(letterSnapshotSaver());
  const operation = useRef(false);
  const [savedText, setSavedText] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const snapshotKey = chartCopyKey ?? JSON.stringify([written?.patientId, written?.text, subjectLine, fileName, faxRecipient, auditKind]);
  const latestSnapshot = useRef(snapshotKey); latestSnapshot.current = snapshotKey;
  useEffect(() => { setFaxOpen(false); setSaveError(null); }, [written?.patientId, writtenKey]);

  const persist = async (): Promise<string> => {
    if (savedDocumentId) return savedDocumentId;
    if (!written) throw new Error('No letter to save');
    const row = persistChartCopy
      ? await persistChartCopy()
      : await saveSnapshot.current({ patientId: written.patientId, kind: auditKind, title: subjectLine,
        text: written.text, fileName, recipient: faxRecipient });
    setSavedText(snapshotKey); setSaveError(null);
    return row.id;
  };
  const failedSave = (error: unknown) => {
    const message = error instanceof Error ? error.message : ui('Could not save letter');
    setSaveError(message);
    toast({ title: ui('Could not save letter'), description: message, variant: 'destructive' });
  };
  const save = async () => {
    if (!written || operation.current) return;
    operation.current = true; setWorking(true);
    try { await persist(); }
    catch (error) { failedSave(error); }
    finally { operation.current = false; setWorking(false); }
  };

  // The box is as tall as its text, whatever the width: on a phone the same
  // letter wraps to half as many characters a line again, which no count of
  // rows can know. `rows` below is the starting size; this is the fit.
  const text = written?.text;
  useLayoutEffect(() => {
    const box = textRef.current;
    if (!box) return;
    const fit = () => {
      box.style.height = "auto";
      if (box.scrollHeight > 0) box.style.height = `${box.scrollHeight}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [text]);

  useEffect(() => {
    // Not on the first render, and not until there is something to show.
    if (writtenKey === undefined || writtenKey === firstKey.current || !written) return;
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    textRef.current?.focus({ preventScroll: true });
    // Only when a new document is written, never as it is edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writtenKey]);

  const recordDisclosure = async (method: "copy" | "download" | "print"): Promise<boolean> => {
    if (!written) return false;
    let snapshotId: string;
    try { snapshotId = await persist(); }
    catch (error) { failedSave(error); return false; }
    return logAction({
      action: "export",
      tableName: "patients",
      recordId: written.patientId,
      patientId: written.patientId,
      patientName: written.patientName,
      // The kind of document and how it left: never its words.
      newValues: { document: auditKind, method, ...auditDetail, snapshot_id: snapshotId },
    });
  };
  const notRecorded = () =>
    toast({
      title: ui("Letter not released"),
      description: ui("The disclosure could not be recorded, so the letter was not released."),
      variant: "destructive",
    });

  const copy = async () => {
    if (!written || operation.current) return;
    operation.current = true;
    setWorking(true);
    try {
      if (!(await recordDisclosure("copy"))) return void notRecorded();
      await navigator.clipboard.writeText(written.text);
      toast({ title: ui("Letter copied") });
    } catch {
      toast({ title: ui("Could not copy"), description: ui("Select the letter and copy it by hand."), variant: "destructive" });
    } finally {
      operation.current = false;
      setWorking(false);
    }
  };

  const download = async () => {
    if (!written || operation.current) return;
    operation.current = true;
    setWorking(true);
    try {
      if (!(await recordDisclosure("download"))) return void notRecorded();
      const url = URL.createObjectURL(new Blob([written.text], { type: "text/plain;charset=utf-8" }));
      const link = window.document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      operation.current = false;
      setWorking(false);
    }
  };

  const print = async () => {
    if (!written || operation.current) return;
    // Opened inside the click, before anything is awaited: a popup blocker only
    // allows a window a user gesture opened, and the audit write is asynchronous.
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast({ title: ui("Print window blocked"), description: ui("Allow pop-ups for this site, then try again."), variant: "destructive" });
      return;
    }
    setWorking(true);
    operation.current = true;
    try {
      if (!(await recordDisclosure("print"))) {
        printWindow.close();
        return void notRecorded();
      }
      printWindow.document.write(
        `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(printTitle)}</title>` +
          `<style>body{font-family:Georgia,serif;font-size:13pt;line-height:1.5;margin:2cm;white-space:pre-wrap}</style>` +
          `</head><body>${escapeHtml(written.text)}</body></html>`,
      );
      printWindow.document.close();
      printWindow.focus();
      printWindow.print();
    } finally {
      operation.current = false;
      setWorking(false);
    }
  };

  return (
    <>
      <Card className="flex flex-col" ref={cardRef}>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg flex items-center gap-2">
            <FileSignature className="w-5 h-5 text-primary" />
            {ui("Letter Preview")}
          </CardTitle>
          {written && (
            <p className="text-sm text-muted-foreground" data-testid="letter-subject">
              {subjectLine}
            </p>
          )}
        </CardHeader>
        <CardContent className="flex-1 space-y-3">
          {written ? (
            <>
              <Label htmlFor="referral-letter-text" className="sr-only">{ui("Letter text")}</Label>
              <Textarea
                id="referral-letter-text"
                ref={textRef}
                className="font-sans text-sm"
                // Tall enough to read the whole letter without scrolling inside the box.
                rows={fitRows(written.text)}
                value={written.text}
                readOnly={!!savedDocumentId}
                disabled={working || faxOpen}
                onChange={(e) => onTextChange(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{savedDocumentId ? ui('Saved snapshot · Read-only') : documentsIncluded > 0 ? ui('This is a draft. Read it and change anything before it leaves. The documents you selected are included in the chart copy.') : ui("This is a draft. Read it and change anything before it leaves; nothing is attached to it.")}</p>
              <p className="text-xs text-muted-foreground">{ui('Saving to the chart does not sign or send this document.')}</p>
              {!savedDocumentId && <p className="text-xs" role="status">{savedText === snapshotKey ? ui('Exact text saved to chart') : ui('Changes not saved to chart')}</p>}
              {saveError && <p className="text-sm text-destructive" role="alert">{saveError}</p>}
              {releaseHold && <p className="text-sm text-warning" role="status" data-testid="release-hold">{releaseHold}</p>}
              <div className="flex flex-wrap gap-2">
                {!savedDocumentId && <Button variant="medical" size="sm" onClick={() => void save()} disabled={working || !!releaseHold || savedText === snapshotKey || !written.text.trim()}>
                  <Save className="w-4 h-4 mr-2" />{ui('Save to chart')}
                </Button>}
                <Button variant="outline" size="sm" onClick={() => void copy()} disabled={working || !!releaseHold}>
                  <Copy className="w-4 h-4 mr-2" />{ui("Copy")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => void download()} disabled={working || !!releaseHold}>
                  <Download className="w-4 h-4 mr-2" />{ui("Download")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => void print()} disabled={working || !!releaseHold}>
                  {working ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Printer className="w-4 h-4 mr-2" />}{ui("Print")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => void (async () => {
                  if (operation.current) return;
                  operation.current = true; setWorking(true);
                  try { await persist(); if (latestSnapshot.current === snapshotKey) setFaxOpen(true); }
                  catch (error) { failedSave(error); }
                  finally { operation.current = false; setWorking(false); }
                })()} disabled={working || !!releaseHold}>
                  <Send className="w-4 h-4 mr-2" />{ui("Fax")}
                </Button>
              </div>
            </>
          ) : (
            <div className="h-full min-h-[16rem] flex flex-col items-center justify-center text-muted-foreground text-center">
              <FileSignature className="w-16 h-16 mb-4 opacity-30" />
              <p className="text-lg font-medium">{emptyTitle}</p>
              <p className="text-sm">{emptyHint}</p>
            </div>
          )}
        </CardContent>
      </Card>

      {written && (
        <FaxSendDialog
          open={faxOpen}
          onOpenChange={setFaxOpen}
          // The patient and text the document was written for, not whatever the form shows now.
          subject={faxSubject}
          contentText={written.text}
          patientId={written.patientId}
          documentKind={faxKind}
          defaultRecipientName={faxRecipient}
          defaultRecipientFax={defaultFax}
          referralId={referralId}
        />
      )}
    </>
  );
}
