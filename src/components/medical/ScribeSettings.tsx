import { useState } from "react";
import { Check, ChevronsUpDown, Languages, LayoutTemplate } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { groupedLanguages, languageLabel, MIXED_LANGUAGE } from "@/lib/languages";
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { NoteTemplate } from "@/types/medical";

/**
 * What shape the note takes, and what language it is in.
 *
 * Three choices that used to be fixed: the note was always SOAP, the audio was
 * always sent without a language, and the note was always written in English.
 *
 * The two language pickers are separate on purpose. A clinician taking a
 * history in Arabic in a Montreal clinic still needs the chart in French,
 * because the chart is a legal record their colleagues and their regulator
 * read. Tying the note to the language of the audio would make the feature
 * useless in exactly the practices that need it.
 *
 * Languages are a searchable combobox rather than a select. Ninety-nine
 * options is past the point where scrolling is reasonable, and a plain select
 * also puts every option in the DOM on every render — which is slow in a
 * browser and pathological under a test renderer. The list is built only while
 * the popover is open.
 */

/** Select cannot hold an empty string, so the default needs a sentinel. */
export const SOAP_TEMPLATE = "__soap__";

interface LanguagePickerProps {
  id: string;
  label: string;
  /** What the empty choice means here — they differ between the two pickers. */
  autoLabel: string;
  value: string | null;
  onChange: (code: string | null) => void;
  disabled?: boolean;
  allowMixed?: boolean;
}

function LanguagePicker({ id, label, autoLabel, value, onChange, disabled, allowMixed }: LanguagePickerProps) {
  const ui = useUiTranslation();
  const [open, setOpen] = useState(false);
  const { common, rest } = groupedLanguages();

  const choose = (code: string | null) => {
    onChange(code);
    setOpen(false);
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5 text-xs">
        <Languages className="w-3.5 h-3.5" />
        {ui(label)}
      </Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="w-full justify-between font-normal"
          >
            <span className="truncate">{value === MIXED_LANGUAGE ? ui('Mixed languages (auto-detect)') : value ? languageLabel(value) : ui(autoLabel)}</span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
          <Command>
            <CommandInput placeholder={ui('Search languages…')} />
            <CommandList>
              <CommandEmpty>{ui('No language found.')}</CommandEmpty>
              <CommandGroup>
                <CommandItem value={autoLabel} onSelect={() => choose(null)}>
                  <Check className={cn("mr-2 h-4 w-4", value ? "opacity-0" : "opacity-100")} />
                  {ui(autoLabel)}
                </CommandItem>
                {allowMixed && <CommandItem value="mixed multilingual" onSelect={() => choose(MIXED_LANGUAGE)}>
                  <Check className={cn('mr-2 h-4 w-4', value === MIXED_LANGUAGE ? 'opacity-100' : 'opacity-0')} />
                  {ui('Mixed languages (auto-detect)')}
                </CommandItem>}
              </CommandGroup>
              <CommandGroup heading={ui('Common')}>
                {common.map((language) => (
                  <CommandItem
                    key={language.code}
                    value={`${language.label} ${language.endonym ?? ""} ${language.code}`}
                    onSelect={() => choose(language.code)}
                  >
                    <Check
                      className={cn("mr-2 h-4 w-4", value === language.code ? "opacity-100" : "opacity-0")}
                    />
                    {languageLabel(language.code)}
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading={ui('All languages')}>
                {rest.map((language) => (
                  <CommandItem
                    key={language.code}
                    value={`${language.label} ${language.endonym ?? ""} ${language.code}`}
                    onSelect={() => choose(language.code)}
                  >
                    <Check
                      className={cn("mr-2 h-4 w-4", value === language.code ? "opacity-100" : "opacity-0")}
                    />
                    {languageLabel(language.code)}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

interface ScribeSettingsProps {
  templates: NoteTemplate[];
  templateId: string | null;
  encounterLanguage: string | null;
  noteLanguage: string | null;
  onChange: (patch: {
    templateId?: string | null;
    encounterLanguage?: string | null;
    noteLanguage?: string | null;
  }) => void;
  disabled?: boolean;
  problemVisit?: boolean;
}

export function ScribeSettings({
  templates,
  templateId,
  encounterLanguage,
  noteLanguage,
  onChange,
  disabled = false,
  problemVisit = false,
}: ScribeSettingsProps) {
  const ui = useUiTranslation();
  // Only templates that define sections can shape generation. The rest are
  // fill-in templates for the editor, and offering them here would let a
  // clinician pick one and get an unchanged SOAP note with no explanation.
  const generating = templates.filter((t) => t.sections && t.sections.length > 0);

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor="scribe-template" className="flex items-center gap-1.5 text-xs">
          <LayoutTemplate className="w-3.5 h-3.5" />
          {ui('Note template')}
        </Label>
        {problemVisit ? <Button id="scribe-template" variant="outline" disabled className="w-full justify-start">{ui('Per-problem visit sections')}</Button> : <Select
          value={templateId ?? SOAP_TEMPLATE}
          onValueChange={(value) => onChange({ templateId: value === SOAP_TEMPLATE ? null : value })}
          disabled={disabled}
        >
          <SelectTrigger id="scribe-template"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={SOAP_TEMPLATE}>{ui('SOAP (default)')}</SelectItem>
            {generating.map((template) => (
              <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>}
        {!problemVisit && generating.length === 0 && (
          <p className="text-[11px] text-muted-foreground">
            {ui('Add sections to a template in Templates to use it here.')}
          </p>
        )}
      </div>

      <LanguagePicker
        id="scribe-spoken-language"
        label="Spoken language"
        autoLabel="Detect automatically"
        value={encounterLanguage}
        onChange={(code) => onChange({ encounterLanguage: code })}
        disabled={disabled}
        allowMixed
      />

      <LanguagePicker
        id="scribe-note-language"
        label="Write the note in"
        autoLabel={encounterLanguage === MIXED_LANGUAGE ? 'Choose a note language' : 'Same as spoken'}
        value={noteLanguage}
        onChange={(code) => onChange({ noteLanguage: code })}
        disabled={disabled}
      />
      {encounterLanguage === MIXED_LANGUAGE && <p role="status" className="sm:col-span-3 text-xs text-muted-foreground">
        {ui('Mixed mode uses automatic detection without forcing one spoken language. Select a note language and verify every segment; this does not guarantee code-switching accuracy or replace an interpreter.')}
      </p>}
    </div>
  );
}
