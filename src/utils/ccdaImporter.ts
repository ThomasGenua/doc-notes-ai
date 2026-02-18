export interface CCDAData {
  patient: { firstName: string; lastName: string; dob: string; gender: string; address: string; phone: string };
  problems: { name: string; code: string; status: string; onsetDate: string }[];
  medications: { name: string; dosage: string; frequency: string; status: string }[];
  allergies: { substance: string; reaction: string; severity: string }[];
  immunizations: { vaccine: string; date: string; manufacturer: string }[];
  labResults: { testName: string; value: string; unit: string; date: string; referenceRange: string }[];
}

export function parseCCDA(xml: string): CCDAData | null {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, "text/xml");
    const ns = "urn:hl7-org:v3";

    const data: CCDAData = {
      patient: { firstName: "", lastName: "", dob: "", gender: "", address: "", phone: "" },
      problems: [],
      medications: [],
      allergies: [],
      immunizations: [],
      labResults: [],
    };

    // Patient demographics
    const patient = doc.getElementsByTagNameNS(ns, "patient")[0];
    if (patient) {
      const names = patient.getElementsByTagNameNS(ns, "name")[0];
      if (names) {
        const given = names.getElementsByTagNameNS(ns, "given")[0];
        const family = names.getElementsByTagNameNS(ns, "family")[0];
        data.patient.firstName = given?.textContent || "";
        data.patient.lastName = family?.textContent || "";
      }
      const birth = patient.getElementsByTagNameNS(ns, "birthTime")[0];
      if (birth) {
        const val = birth.getAttribute("value") || "";
        if (val.length >= 8) data.patient.dob = `${val.substring(0, 4)}-${val.substring(4, 6)}-${val.substring(6, 8)}`;
      }
      const gender = patient.getElementsByTagNameNS(ns, "administrativeGenderCode")[0];
      if (gender) data.patient.gender = gender.getAttribute("displayName") || gender.getAttribute("code") || "";
    }

    // Parse sections by template IDs
    const sections = doc.getElementsByTagNameNS(ns, "section");
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      const title = section.getElementsByTagNameNS(ns, "title")[0]?.textContent?.toLowerCase() || "";

      if (title.includes("problem") || title.includes("condition")) {
        const entries = section.getElementsByTagNameNS(ns, "entry");
        for (let j = 0; j < entries.length; j++) {
          const val = entries[j].getElementsByTagNameNS(ns, "value")[0];
          if (val) {
            data.problems.push({
              name: val.getAttribute("displayName") || val.textContent || "",
              code: val.getAttribute("code") || "",
              status: "active",
              onsetDate: "",
            });
          }
        }
      }

      if (title.includes("medication")) {
        const entries = section.getElementsByTagNameNS(ns, "entry");
        for (let j = 0; j < entries.length; j++) {
          const mfg = entries[j].getElementsByTagNameNS(ns, "manufacturedMaterial")[0];
          const code = mfg?.getElementsByTagNameNS(ns, "code")[0];
          if (code) {
            data.medications.push({
              name: code.getAttribute("displayName") || code.textContent || "",
              dosage: "",
              frequency: "",
              status: "active",
            });
          }
        }
      }

      if (title.includes("allerg")) {
        const entries = section.getElementsByTagNameNS(ns, "entry");
        for (let j = 0; j < entries.length; j++) {
          const substance = entries[j].getElementsByTagNameNS(ns, "code")[0];
          if (substance) {
            data.allergies.push({
              substance: substance.getAttribute("displayName") || "",
              reaction: "",
              severity: "",
            });
          }
        }
      }

      if (title.includes("immuniz")) {
        const entries = section.getElementsByTagNameNS(ns, "entry");
        for (let j = 0; j < entries.length; j++) {
          const vaccine = entries[j].getElementsByTagNameNS(ns, "code")[0];
          const time = entries[j].getElementsByTagNameNS(ns, "effectiveTime")[0];
          data.immunizations.push({
            vaccine: vaccine?.getAttribute("displayName") || "",
            date: time?.getAttribute("value")?.substring(0, 10) || "",
            manufacturer: "",
          });
        }
      }

      if (title.includes("result") || title.includes("lab")) {
        const entries = section.getElementsByTagNameNS(ns, "entry");
        for (let j = 0; j < entries.length; j++) {
          const obxs = entries[j].getElementsByTagNameNS(ns, "observation");
          for (let k = 0; k < obxs.length; k++) {
            const code = obxs[k].getElementsByTagNameNS(ns, "code")[0];
            const val = obxs[k].getElementsByTagNameNS(ns, "value")[0];
            const ref = obxs[k].getElementsByTagNameNS(ns, "referenceRange")[0];
            data.labResults.push({
              testName: code?.getAttribute("displayName") || "",
              value: val?.getAttribute("value") || val?.textContent || "",
              unit: val?.getAttribute("unit") || "",
              date: "",
              referenceRange: ref?.textContent?.trim() || "",
            });
          }
        }
      }
    }

    return data;
  } catch {
    return null;
  }
}

export const SAMPLE_CCDA = `<?xml version="1.0" encoding="UTF-8"?>
<ClinicalDocument xmlns="urn:hl7-org:v3">
  <recordTarget>
    <patientRole>
      <patient>
        <name><given>Jane</given><family>Smith</family></name>
        <administrativeGenderCode code="F" displayName="Female"/>
        <birthTime value="19900515"/>
      </patient>
    </patientRole>
  </recordTarget>
  <component><structuredBody>
    <component><section>
      <title>Problems</title>
      <entry><observation><value code="44054006" displayName="Type 2 Diabetes Mellitus"/></observation></entry>
      <entry><observation><value code="59621000" displayName="Essential Hypertension"/></observation></entry>
    </section></component>
    <component><section>
      <title>Medications</title>
      <entry><substanceAdministration><consumable><manufacturedProduct><manufacturedMaterial><code displayName="Metformin 500mg"/></manufacturedMaterial></manufacturedProduct></consumable></substanceAdministration></entry>
    </section></component>
    <component><section>
      <title>Allergies</title>
      <entry><act><entryRelationship><observation><code displayName="Penicillin"/></observation></entryRelationship></act></entry>
    </section></component>
  </structuredBody></component>
</ClinicalDocument>`;
