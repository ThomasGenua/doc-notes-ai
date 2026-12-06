import { useLanguage } from '@/hooks/useLanguage';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';

export type PracticeSetting = '' | 'independent_custodian' | 'institution_agent';

export function PracticeSettingQuestion({ value, approved, onChange, onApprovalChange }: {
  value: PracticeSetting;
  approved: boolean;
  onChange: (value: PracticeSetting) => void;
  onApprovalChange: (value: boolean) => void;
}) {
  const fr = useLanguage().language === 'fr';
  return <div className="space-y-3">
    <Label htmlFor="practice-setting">{fr ? 'Milieu de pratique' : 'Practice setting'}</Label>
    <select id="practice-setting" className="min-h-11 w-full min-w-0 rounded-xl border border-input bg-card px-3 py-2 text-sm" required
      value={value} onChange={event => { onChange(event.target.value as PracticeSetting); onApprovalChange(false); }}>
      <option value="" disabled>{fr ? 'Choisissez votre milieu de pratique' : 'Select your practice setting'}</option>
      <option value="independent_custodian">{fr ? 'Dépositaire indépendant de renseignements sur la santé' : 'Independent health information custodian'}</option>
      <option value="institution_agent">{fr ? 'Mandataire d’un hôpital, d’une équipe de santé familiale ou d’une clinique' : 'Agent of a hospital, Family Health Team or clinic'}</option>
    </select>
    {value === 'institution_agent' && <div className="space-y-3 rounded-2xl border border-sun-ink/30 bg-sun-wash/50 p-4 text-sm leading-relaxed">
      <p>{fr ? 'Le responsable de la confidentialité de votre établissement doit autoriser le scribe IA avant tout enregistrement.' : "Your institution's Privacy Officer must approve AI scribe use before you record an encounter."}</p>
      <div className="flex items-start gap-2">
        <Checkbox id="privacy-officer-approval" checked={approved} onCheckedChange={value => onApprovalChange(value === true)} />
        <Label htmlFor="privacy-officer-approval" className="font-normal">{fr ? 'J’ai obtenu ou j’obtiendrai cette autorisation avant tout enregistrement.' : "I have obtained, or will obtain, my institution's Privacy Officer approval before recording."}</Label>
      </div>
    </div>}
  </div>;
}
