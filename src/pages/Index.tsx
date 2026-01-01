import { useState, useCallback } from "react";
import { Sidebar } from "@/components/medical/Sidebar";
import { ChatView } from "@/components/medical/ChatView";
import { NotesListView } from "@/components/medical/NotesListView";
import { NoteDetailView } from "@/components/medical/NoteDetailView";
import { ChatMessage, PatientNote, ViewType } from "@/types/medical";

// Mock AI responses for demo
const getMockResponse = (userMessage: string): string => {
  const lowerMessage = userMessage.toLowerCase();

  if (lowerMessage.includes("chest pain")) {
    return `For chest pain, consider the following differential diagnosis:

**Cardiac Causes:**
• Acute Coronary Syndrome (ACS) - STEMI/NSTEMI/Unstable Angina
• Stable Angina
• Pericarditis
• Myocarditis

**Pulmonary Causes:**
• Pulmonary Embolism
• Pneumothorax
• Pneumonia
• Pleuritis

**GI Causes:**
• GERD
• Esophageal spasm
• Peptic ulcer disease

**Musculoskeletal:**
• Costochondritis
• Muscle strain

**Recommended workup:**
1. ECG (12-lead)
2. Troponin levels (serial)
3. Chest X-ray
4. D-dimer if PE suspected
5. Consider CT angiography based on clinical suspicion

Would you like me to elaborate on any specific condition or discuss treatment algorithms?`;
  }

  if (lowerMessage.includes("hypertension") || lowerMessage.includes("blood pressure")) {
    return `**Hypertension Treatment Guidelines (JNC 8 / ACC/AHA 2017):**

**Target BP:**
• General population: <130/80 mmHg
• Elderly (≥65): <130/80 if tolerated

**First-line medications:**
1. ACE Inhibitors (Lisinopril, Enalapril)
2. ARBs (Losartan, Valsartan)
3. Calcium Channel Blockers (Amlodipine)
4. Thiazide Diuretics (HCTZ, Chlorthalidone)

**Special Populations:**
• Diabetes/CKD: Start with ACEi or ARB
• African American: CCB or Thiazide preferred
• Heart Failure: ACEi/ARB + Beta-blocker

**Lifestyle Modifications:**
• DASH diet
• Sodium restriction (<2.3g/day)
• Regular aerobic exercise (150 min/week)
• Weight loss if BMI >25
• Limit alcohol

Shall I provide dosing recommendations or discuss combination therapy?`;
  }

  if (lowerMessage.includes("drug interaction") || lowerMessage.includes("interaction")) {
    return `I can help check for drug interactions. To provide accurate information, please tell me:

1. **Current medications** the patient is taking
2. **New medication** you're considering adding
3. **Any relevant conditions** (renal/hepatic impairment)

Common high-risk interactions to always check:
• Warfarin + NSAIDs/Antibiotics
• Statins + Macrolides/Azoles
• SSRIs + MAOIs/Triptans
• ACE inhibitors + K-sparing diuretics
• Metformin + IV contrast

I can provide detailed interaction checking once you share the specific medications.`;
  }

  if (lowerMessage.includes("lab") || lowerMessage.includes("result")) {
    return `I can help interpret lab results. Please share the specific values you'd like me to analyze.

**Common panels I can help with:**

• **CBC** - WBC, RBC, Hemoglobin, Hematocrit, Platelets
• **BMP/CMP** - Electrolytes, BUN, Creatinine, Glucose
• **LFTs** - AST, ALT, Alk Phos, Bilirubin
• **Lipid Panel** - Total cholesterol, LDL, HDL, Triglycerides
• **Thyroid** - TSH, T3, T4
• **Cardiac** - Troponin, BNP, CK-MB

Share the values and I'll provide clinical interpretation with reference ranges.`;
  }

  return `Thank you for your question. As your clinical AI assistant, I can help with:

• **Differential diagnoses** - Systematic approach to symptoms
• **Treatment guidelines** - Evidence-based recommendations
• **Drug interactions** - Safety checking for medications
• **Lab interpretation** - Understanding test results
• **Clinical calculations** - GFR, MELD, CHADS-VASC, etc.

Please provide more specific details about your clinical question, and I'll give you a thorough, evidence-based response.

*Note: Always verify critical decisions with current clinical guidelines and specialist consultation when appropriate.*`;
};

export default function Index() {
  const [currentView, setCurrentView] = useState<ViewType>("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [notes, setNotes] = useState<PatientNote[]>([
    {
      id: "1",
      patientName: "John Smith",
      chiefComplaint: "Chest pain, shortness of breath",
      notes: "62 y/o male presenting with substernal chest pain radiating to left arm. Pain started 2 hours ago. Diaphoretic on arrival. ECG shows ST elevations in leads V1-V4. Troponin pending. STEMI protocol initiated.",
      createdAt: new Date(Date.now() - 86400000),
      updatedAt: new Date(Date.now() - 86400000),
    },
    {
      id: "2",
      patientName: "Maria Garcia",
      chiefComplaint: "Follow-up: Diabetes management",
      notes: "54 y/o female with T2DM. HbA1c improved from 8.2% to 7.1%. Currently on Metformin 1000mg BID. No hypoglycemic episodes. Foot exam normal. Scheduled for annual eye exam. Continue current regimen.",
      createdAt: new Date(Date.now() - 172800000),
      updatedAt: new Date(Date.now() - 172800000),
    },
  ]);
  const [selectedNote, setSelectedNote] = useState<PatientNote | null>(null);
  const [isNewNote, setIsNewNote] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleSendMessage = useCallback((content: string) => {
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setIsLoading(true);

    // Simulate AI response
    setTimeout(() => {
      const response = getMockResponse(content);
      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: response,
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, assistantMessage]);
      setIsLoading(false);
    }, 1500);
  }, []);

  const handleNewChat = useCallback(() => {
    setMessages([]);
    setCurrentView("chat");
  }, []);

  const handleNewNote = useCallback(() => {
    setSelectedNote(null);
    setIsNewNote(true);
    setCurrentView("note-detail");
  }, []);

  const handleSelectNote = useCallback((note: PatientNote) => {
    setSelectedNote(note);
    setIsNewNote(false);
    setCurrentView("note-detail");
  }, []);

  const handleSaveNote = useCallback((note: PatientNote) => {
    setNotes((prev) => {
      const existingIndex = prev.findIndex((n) => n.id === note.id);
      if (existingIndex >= 0) {
        const updated = [...prev];
        updated[existingIndex] = note;
        return updated;
      }
      return [note, ...prev];
    });
    setSelectedNote(note);
    setIsNewNote(false);
  }, []);

  const handleDeleteNote = useCallback((noteId: string) => {
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
  }, []);

  const handleBackFromNote = useCallback(() => {
    setSelectedNote(null);
    setIsNewNote(false);
    setCurrentView("notes");
  }, []);

  return (
    <div className="flex h-screen bg-background">
      <Sidebar
        currentView={currentView}
        onViewChange={setCurrentView}
        onNewNote={handleNewNote}
        onNewChat={handleNewChat}
      />
      <main className="flex-1 flex flex-col overflow-hidden">
        {currentView === "chat" && (
          <ChatView
            messages={messages}
            onSendMessage={handleSendMessage}
            isLoading={isLoading}
          />
        )}
        {currentView === "notes" && (
          <NotesListView notes={notes} onSelectNote={handleSelectNote} />
        )}
        {currentView === "note-detail" && (
          <NoteDetailView
            note={selectedNote}
            onBack={handleBackFromNote}
            onSave={handleSaveNote}
            onDelete={handleDeleteNote}
            isNew={isNewNote}
          />
        )}
      </main>
    </div>
  );
}
