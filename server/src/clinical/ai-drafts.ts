import { z } from 'zod';
import { ChatError, requestChat, type ChatOptions } from '../ai/chat.js';

const BRIEF_SYSTEM = `You are a clinical pre-charting assistant. Given a patient's chart context for an upcoming appointment, write ONE concise paragraph (4-6 sentences) summarizing what the clinician needs to know before walking in: active problems, key meds, recent labs/vitals trends, allergies, last visit's plan, and anything outstanding. Be specific, no filler.`;

const TRIAGE_SYSTEM = `You are an inbox triage assistant for a clinical practice. For a patient portal message, classify it and draft a brief, professional reply the clinician can edit.

Categories:
- clinical: symptoms, lab questions, medical concerns
- refill: medication refills/renewals
- billing: invoices, insurance, payment
- admin: appointments, paperwork, forms, general

Urgency:
- urgent: red flags, severe symptoms, possible emergency — recommend they call 911 or the office
- high: needs same-day clinician attention
- normal: standard response within 1-2 days
- low: informational/no clinical action`;

const TOOL = {
  name: 'triage',
  description: 'Triage and reply',
  parameters: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: ['clinical', 'refill', 'billing', 'admin'] },
      urgency: { type: 'string', enum: ['urgent', 'high', 'normal', 'low'] },
      suggested_reply: { type: 'string', description: '2-4 sentence professional reply for clinician to edit and send' },
    },
    required: ['category', 'urgency', 'suggested_reply'],
    additionalProperties: false,
  },
};

export async function generateBrief(appointmentType: string | null, notes: string | null, chart: unknown, options: ChatOptions) {
  const content = `Appointment: ${appointmentType || 'visit'}${notes ? ` — ${notes}` : ''}\n\nChart:\n${JSON.stringify(chart, null, 2)}`;
  const result = await requestChat({ tier: 'fast', systemPrompt: BRIEF_SYSTEM, messages: [{ role: 'user', content }] }, options);
  return result.content.trim();
}

const triageResult = z.object({
  category: z.enum(['clinical', 'refill', 'billing', 'admin']),
  urgency: z.enum(['urgent', 'high', 'normal', 'low']),
  suggested_reply: z.string(),
});

export async function triageMessage(subject: string, message: string, options: ChatOptions) {
  const result = await requestChat({
    tier: 'fast', systemPrompt: TRIAGE_SYSTEM, tool: TOOL,
    messages: [{ role: 'user', content: `Subject: ${subject}\n\nMessage:\n${message}` }],
  }, options);
  const parsed = triageResult.safeParse(result.toolInput);
  if (!parsed.success) throw new ChatError(502, 'AI returned invalid triage fields');
  return parsed.data;
}
