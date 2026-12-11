import { physicianCode } from "../../server/src/ohip/catalog";
import { Patient, Prescription, PatientNote, LabResult, Vitals, Immunization, Problem } from '@/types/medical';

// FHIR R4 resource types
interface FHIRPatient {
  resourceType: 'Patient';
  id: string;
  name: Array<{
    use: string;
    family: string;
    given: string[];
  }>;
  gender?: string;
  birthDate?: string;
  telecom?: Array<{
    system: string;
    value: string;
    use: string;
  }>;
  address?: Array<{
    use: string;
    line: string[];
  }>;
}

interface FHIRMedicationStatement {
  resourceType: 'MedicationStatement';
  id: string;
  status: string;
  medicationCodeableConcept: {
    text: string;
  };
  subject: {
    reference: string;
  };
  dosage?: Array<{
    text: string;
    timing?: {
      code: {
        text: string;
      };
    };
  }>;
}

interface FHIRCondition {
  resourceType: 'Condition';
  id: string;
  clinicalStatus: {
    coding: Array<{
      system: string;
      code: string;
    }>;
  };
  code: {
    coding?: Array<{
      system: string;
      code: string;
    }>;
    text: string;
  };
  subject: {
    reference: string;
  };
  onsetDateTime?: string;
}

interface FHIRObservation {
  resourceType: 'Observation';
  id: string;
  status: string;
  category: Array<{
    coding: Array<{
      system: string;
      code: string;
      display: string;
    }>;
  }>;
  code: {
    coding?: Array<{
      system: string;
      code: string;
      display: string;
    }>;
    text: string;
  };
  subject: {
    reference: string;
  };
  effectiveDateTime: string;
  valueQuantity?: {
    value: number;
    unit: string;
    system: string;
    code: string;
  };
  interpretation?: Array<{
    coding: Array<{
      system: string;
      code: string;
      display: string;
    }>;
  }>;
}

interface FHIRImmunization {
  resourceType: 'Immunization';
  id: string;
  status: string;
  vaccineCode: {
    coding?: Array<{
      system: string;
      code: string;
    }>;
    text: string;
  };
  patient: {
    reference: string;
  };
  occurrenceDateTime: string;
  lotNumber?: string;
  manufacturer?: {
    display: string;
  };
}

interface FHIRBundle {
  resourceType: 'Bundle';
  type: 'document' | 'collection';
  timestamp: string;
  entry: Array<{
    resource: FHIRPatient | FHIRMedicationStatement | FHIRCondition | FHIRObservation | FHIRImmunization;
  }>;
}

export function exportPatientToFHIR(
  patient: Patient,
  prescriptions: Prescription[] = [],
  problems: Problem[] = [],
  labs: LabResult[] = [],
  vitals: Vitals[] = [],
  immunizations: Immunization[] = []
): FHIRBundle {
  const bundle: FHIRBundle = {
    resourceType: 'Bundle',
    type: 'collection',
    timestamp: new Date().toISOString(),
    entry: [],
  };

  // Add Patient resource
  const fhirPatient: FHIRPatient = {
    resourceType: 'Patient',
    id: patient.id,
    name: [{
      use: 'official',
      family: patient.lastName,
      given: [patient.firstName],
    }],
    gender: patient.gender?.toLowerCase() as 'male' | 'female' | 'other' | 'unknown',
    birthDate: patient.dateOfBirth?.toISOString().split('T')[0],
    telecom: [],
    address: patient.address ? [{
      use: 'home',
      line: [patient.address],
    }] : undefined,
  };

  if (patient.email) {
    fhirPatient.telecom?.push({ system: 'email', value: patient.email, use: 'home' });
  }
  if (patient.phone) {
    fhirPatient.telecom?.push({ system: 'phone', value: patient.phone, use: 'home' });
  }

  bundle.entry.push({ resource: fhirPatient });

  // Add MedicationStatement resources
  prescriptions.forEach(rx => {
    const fhirMed: FHIRMedicationStatement = {
      resourceType: 'MedicationStatement',
      id: rx.id,
      status: rx.status === 'discontinued' ? 'stopped' : 'active',
      medicationCodeableConcept: {
        text: rx.medicationName,
      },
      subject: {
        reference: `Patient/${patient.id}`,
      },
      dosage: [{
        text: `${rx.dosage} ${rx.frequency}`,
        timing: {
          code: {
            text: rx.frequency,
          },
        },
      }],
    };
    bundle.entry.push({ resource: fhirMed });
  });

  // Add Condition resources
  problems.forEach(problem => {
    const fhirCondition: FHIRCondition = {
      resourceType: 'Condition',
      id: problem.id,
      clinicalStatus: {
        coding: [{
          system: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
          code: problem.status === 'active' ? 'active' : problem.status === 'resolved' ? 'resolved' : 'inactive',
        }],
      },
      code: {
        text: problem.problemName,
      },
      subject: {
        reference: `Patient/${patient.id}`,
      },
      onsetDateTime: problem.onsetDate?.toISOString(),
    };

    const diagnosis = physicianCode('diagnostic', problem.icdCode);
    if (diagnosis) {
      fhirCondition.code.text = `${problem.problemName} (OHIP ${diagnosis.code} — ${diagnosis.description})`;
    } else if (problem.icdCode) {
      fhirCondition.code.coding = [{
        system: 'http://hl7.org/fhir/sid/icd-10',
        code: problem.icdCode,
      }];
    }

    bundle.entry.push({ resource: fhirCondition });
  });

  // Add Observation resources for labs
  labs.forEach(lab => {
    const fhirObs: FHIRObservation = {
      resourceType: 'Observation',
      id: lab.id,
      status: 'final',
      category: [{
        coding: [{
          system: 'http://terminology.hl7.org/CodeSystem/observation-category',
          code: 'laboratory',
          display: 'Laboratory',
        }],
      }],
      code: {
        text: lab.testName,
      },
      subject: {
        reference: `Patient/${patient.id}`,
      },
      effectiveDateTime: lab.testDate.toISOString(),
    };

    if (lab.value !== undefined && lab.value !== null) {
      fhirObs.valueQuantity = {
        value: lab.value,
        unit: lab.unit || '',
        system: 'http://unitsofmeasure.org',
        code: lab.unit || '',
      };
    }

    if (lab.isAbnormal) {
      fhirObs.interpretation = [{
        coding: [{
          system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation',
          code: 'A',
          display: 'Abnormal',
        }],
      }];
    }

    bundle.entry.push({ resource: fhirObs });
  });

  // Add Observation resources for vitals
  vitals.forEach(vital => {
    // Blood Pressure
    if (vital.bloodPressureSystolic && vital.bloodPressureDiastolic) {
      const bpObs: FHIRObservation = {
        resourceType: 'Observation',
        id: `${vital.id}-bp`,
        status: 'final',
        category: [{
          coding: [{
            system: 'http://terminology.hl7.org/CodeSystem/observation-category',
            code: 'vital-signs',
            display: 'Vital Signs',
          }],
        }],
        code: {
          coding: [{
            system: 'http://loinc.org',
            code: '85354-9',
            display: 'Blood pressure panel',
          }],
          text: 'Blood Pressure',
        },
        subject: { reference: `Patient/${patient.id}` },
        effectiveDateTime: vital.recordedAt.toISOString(),
        valueQuantity: {
          value: vital.bloodPressureSystolic,
          unit: 'mmHg',
          system: 'http://unitsofmeasure.org',
          code: 'mm[Hg]',
        },
      };
      bundle.entry.push({ resource: bpObs });
    }

    // Heart Rate
    if (vital.heartRate) {
      const hrObs: FHIRObservation = {
        resourceType: 'Observation',
        id: `${vital.id}-hr`,
        status: 'final',
        category: [{
          coding: [{
            system: 'http://terminology.hl7.org/CodeSystem/observation-category',
            code: 'vital-signs',
            display: 'Vital Signs',
          }],
        }],
        code: {
          coding: [{
            system: 'http://loinc.org',
            code: '8867-4',
            display: 'Heart rate',
          }],
          text: 'Heart Rate',
        },
        subject: { reference: `Patient/${patient.id}` },
        effectiveDateTime: vital.recordedAt.toISOString(),
        valueQuantity: {
          value: vital.heartRate,
          unit: 'beats/minute',
          system: 'http://unitsofmeasure.org',
          code: '/min',
        },
      };
      bundle.entry.push({ resource: hrObs });
    }
  });

  // Add Immunization resources
  immunizations.forEach(imm => {
    const fhirImm: FHIRImmunization = {
      resourceType: 'Immunization',
      id: imm.id,
      status: 'completed',
      vaccineCode: {
        text: imm.vaccineName,
      },
      patient: {
        reference: `Patient/${patient.id}`,
      },
      occurrenceDateTime: imm.administeredDate.toISOString(),
      lotNumber: imm.lotNumber,
      manufacturer: imm.manufacturer ? { display: imm.manufacturer } : undefined,
    };

    // A physician administration fee describes a service, not a vaccine product.
    if (imm.vaccineCode && !/^[A-Z]\d{3}$/i.test(imm.vaccineCode)) {
      fhirImm.vaccineCode.coding = [{
        system: /^\d{5}$/.test(imm.vaccineCode) ? 'http://www.ama-assn.org/go/cpt' : 'http://hl7.org/fhir/sid/cvx',
        code: imm.vaccineCode,
      }];
    }

    bundle.entry.push({ resource: fhirImm });
  });

  return bundle;
}

export function downloadFHIRBundle(bundle: FHIRBundle, patientName: string): void {
  const jsonStr = JSON.stringify(bundle, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/fhir+json' });
  const url = URL.createObjectURL(blob);
  
  const link = document.createElement('a');
  link.href = url;
  link.download = `${patientName.replace(/\s+/g, '_')}_FHIR_${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function generateCCDA(
  patient: Patient,
  prescriptions: Prescription[] = [],
  problems: Problem[] = [],
  labs: LabResult[] = [],
  immunizations: Immunization[] = []
): string {
  // Generate a simplified C-CDA XML document
  const today = new Date().toISOString();
  
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ClinicalDocument xmlns="urn:hl7-org:v3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <typeId root="2.16.840.1.113883.1.3" extension="POCD_HD000040"/>
  <templateId root="2.16.840.1.113883.10.20.22.1.1"/>
  <id root="${patient.id}"/>
  <code code="34133-9" codeSystem="2.16.840.1.113883.6.1" displayName="Summarization of Episode Note"/>
  <title>Continuity of Care Document - ${patient.firstName} ${patient.lastName}</title>
  <effectiveTime value="${today.replace(/[-:T]/g, '').split('.')[0]}"/>
  <confidentialityCode code="N" codeSystem="2.16.840.1.113883.5.25"/>
  
  <recordTarget>
    <patientRole>
      <patient>
        <name>
          <given>${patient.firstName}</given>
          <family>${patient.lastName}</family>
        </name>
        ${patient.gender ? `<administrativeGenderCode code="${patient.gender === 'Male' ? 'M' : 'F'}" codeSystem="2.16.840.1.113883.5.1"/>` : ''}
        ${patient.dateOfBirth ? `<birthTime value="${patient.dateOfBirth.toISOString().split('T')[0].replace(/-/g, '')}"/>` : ''}
      </patient>
    </patientRole>
  </recordTarget>

  <component>
    <structuredBody>
      <!-- Problems Section -->
      <component>
        <section>
          <templateId root="2.16.840.1.113883.10.20.22.2.5.1"/>
          <code code="11450-4" codeSystem="2.16.840.1.113883.6.1" displayName="Problem List"/>
          <title>Problems</title>
          <text>
            <list>
              ${problems.map(p => `<item>${p.problemName}${p.icdCode ? ` (${physicianCode('diagnostic', p.icdCode) ? 'OHIP' : 'ICD-10'} ${p.icdCode})` : ''} - ${p.status}</item>`).join('\n              ')}
            </list>
          </text>
        </section>
      </component>

      <!-- Medications Section -->
      <component>
        <section>
          <templateId root="2.16.840.1.113883.10.20.22.2.1.1"/>
          <code code="10160-0" codeSystem="2.16.840.1.113883.6.1" displayName="Medications"/>
          <title>Medications</title>
          <text>
            <list>
              ${prescriptions.map(rx => `<item>${rx.medicationName} ${rx.dosage} - ${rx.frequency}</item>`).join('\n              ')}
            </list>
          </text>
        </section>
      </component>

      <!-- Immunizations Section -->
      <component>
        <section>
          <templateId root="2.16.840.1.113883.10.20.22.2.2.1"/>
          <code code="11369-6" codeSystem="2.16.840.1.113883.6.1" displayName="Immunizations"/>
          <title>Immunizations</title>
          <text>
            <list>
              ${immunizations.map(i => `<item>${i.vaccineName} - ${i.administeredDate.toLocaleDateString()}</item>`).join('\n              ')}
            </list>
          </text>
        </section>
      </component>

      <!-- Results Section -->
      <component>
        <section>
          <templateId root="2.16.840.1.113883.10.20.22.2.3.1"/>
          <code code="30954-2" codeSystem="2.16.840.1.113883.6.1" displayName="Results"/>
          <title>Laboratory Results</title>
          <text>
            <list>
              ${labs.slice(0, 10).map(l => `<item>${l.testName}: ${l.value} ${l.unit || ''} (${l.testDate.toLocaleDateString()})${l.isAbnormal ? ' - ABNORMAL' : ''}</item>`).join('\n              ')}
            </list>
          </text>
        </section>
      </component>
    </structuredBody>
  </component>
</ClinicalDocument>`;

  return xml;
}

export function downloadCCDA(xml: string, patientName: string): void {
  const blob = new Blob([xml], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  
  const link = document.createElement('a');
  link.href = url;
  link.download = `${patientName.replace(/\s+/g, '_')}_CCD_${new Date().toISOString().split('T')[0]}.xml`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
