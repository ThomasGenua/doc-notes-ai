import type { TemplateSection } from "@/lib/noteTemplate";

/**
 * One heading per line, with an optional instruction after "::".
 *
 * A repeater of paired inputs was the alternative. Reordering four sections
 * then means three drag handles and a keyboard story; a textarea reorders by
 * moving a line, which is the operation clinicians actually perform and is
 * accessible without any of that.
 *
 * In its own module rather than beside the editor because a file exporting
 * both a component and a function loses fast refresh — the same rule that
 * cost two lint warnings in MobileClinicNav.
 */
export function parseSectionsText(text: string): TemplateSection[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [heading, ...rest] = line.split("::");
      const instruction = rest.join("::").trim();
      return instruction
        ? { heading: heading.trim(), instruction }
        : { heading: heading.trim() };
    })
    .filter((s) => s.heading.length > 0);
}

/** The inverse, for loading an existing template back into the editor. */
export function sectionsToText(sections: TemplateSection[]): string {
  return sections
    .map((s) => (s.instruction ? `${s.heading} :: ${s.instruction}` : s.heading))
    .join("\n");
}
