// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { useMedicalChat, type ChatConsultationContext } from "@/hooks/useMedicalChat";
import { streamAi } from "@/lib/api/client";
import { ChatView } from "./ChatView";

vi.mock("@/lib/api/client", () => ({ streamAi: vi.fn() }));

const live = { patientId: "synthetic-live", transcript: "Synthetic live transcript" };
const note = {
  id: "synthetic-note", patientName: "Synthetic Patient", chiefComplaint: "Saved fixture",
  notes: "Synthetic saved note", createdAt: new Date(0), updatedAt: new Date(0),
};

function Assistant({ context }: { context?: ChatConsultationContext }) {
  const { messages, isLoading, sendMessage } = useMedicalChat();
  return <ChatView messages={messages} isLoading={isLoading} onSendMessage={sendMessage} notes={[note]} consultationContext={context} />;
}

function chooseScope(name: string | RegExp) {
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
  fireEvent.keyDown(screen.getByRole("option", { name }), { key: "Enter" });
}

beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

function send(message: string) {
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: message } });
  fireEvent.keyDown(input, { key: "Enter" });
}

it("keeps an explicit general question selected and omits consultation data from the request", async () => {
  const answers = ["Synthetic consultation reply", "Synthetic general reply", "Synthetic follow-up reply"];
  vi.mocked(streamAi).mockImplementation(async () => ({
    response: new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: answers.shift() } }] })}\n\ndata: [DONE]\n\n`),
    error: null,
  }));
  const { rerender } = render(<Assistant context={live} />);
  const trigger = screen.getByRole("combobox");
  expect(trigger.textContent).toBe("Current consultation");
  send("Summarize the synthetic consultation");
  await screen.findByText("Synthetic consultation reply");
  chooseScope("General clinical question");
  rerender(<Assistant context={{ ...live, clinicalNote: "Updated synthetic note" }} />);
  expect(trigger.textContent).toBe("General clinical question");

  const message = "What belongs in a SOAP note?";
  send(message);
  await screen.findByText("Synthetic general reply");
  expect(streamAi).toHaveBeenNthCalledWith(2, "medical-chat", { message, messages: [] });

  send("Give me a generic example");
  await waitFor(() => expect(streamAi).toHaveBeenNthCalledWith(3, "medical-chat", {
    message: "Give me a generic example",
    messages: [{ role: "user", content: message }, { role: "assistant", content: "Synthetic general reply" }],
  }));
});

it("defaults to the first live consultation only, then falls back when it ends", () => {
  const { rerender } = render(<Assistant />);
  const trigger = screen.getByRole("combobox");
  expect(trigger.textContent).toBe("General clinical question");
  rerender(<Assistant context={live} />);
  expect(trigger.textContent).toBe("Current consultation");
  rerender(<Assistant />);
  expect(trigger.textContent).toBe("General clinical question");
  rerender(<Assistant context={live} />);
  expect(trigger.textContent).toBe("General clinical question");
});

it.each(["General clinical question", /^Consultation - Saved fixture/])("keeps the choice %s made before live becomes available", (choice) => {
  const { rerender } = render(<Assistant />);
  chooseScope(choice);
  const trigger = screen.getByRole("combobox");
  const label = trigger.textContent;
  expect(label).toMatch(choice);
  rerender(<Assistant context={live} />);
  expect(trigger.textContent).toBe(label);
});
