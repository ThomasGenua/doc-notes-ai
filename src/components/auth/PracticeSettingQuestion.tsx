import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';

export type PracticeSetting = '' | 'independent_custodian' | 'institution_agent';

export function PracticeSettingQuestion({ value, approved, onChange, onApprovalChange }: {
  value: PracticeSetting;
  approved: boolean;
  onChange: (value: PracticeSetting) => void;
  onApprovalChange: (value: boolean) => void;
}) {
  return <div className="space-y-3">
    <Label htmlFor="practice-setting">Practice setting</Label>
    <select id="practice-setting" className="w-full rounded-md border bg-background p-2" required
      value={value} onChange={event => { onChange(event.target.value as PracticeSetting); onApprovalChange(false); }}>
      <option value="" disabled>Select your practice setting</option>
      <option value="independent_custodian">Independent health information custodian</option>
      <option value="institution_agent">Agent of a hospital, Family Health Team or clinic</option>
    </select>
    {value === 'institution_agent' && <div className="space-y-3 rounded-md border p-3 text-sm">
      <p>Your institution's Privacy Officer must approve AI scribe use before you record an encounter.</p>
      <div className="flex items-start gap-2">
        <Checkbox id="privacy-officer-approval" checked={approved} onCheckedChange={value => onApprovalChange(value === true)} />
        <Label htmlFor="privacy-officer-approval" className="font-normal">I have obtained, or will obtain, my institution's Privacy Officer approval before recording.</Label>
      </div>
    </div>}
  </div>;
}
