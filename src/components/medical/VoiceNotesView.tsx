import { VoiceNoteGenerator } from "./VoiceNoteGenerator";

export function VoiceNotesView() {
  return (
    <div className="flex flex-col h-full animate-fade-in">
      <div className="p-6 border-b border-border">
        <h1 className="text-xl font-semibold">Voice-to-Note Generator</h1>
        <p className="text-sm text-muted-foreground">
          Record clinical encounters and convert them to structured SOAP notes with AI. The
          transcript and recording are saved with the note so it can be checked against what was said.
        </p>
      </div>
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-3xl mx-auto">
          <VoiceNoteGenerator />
        </div>
      </div>
    </div>
  );
}
