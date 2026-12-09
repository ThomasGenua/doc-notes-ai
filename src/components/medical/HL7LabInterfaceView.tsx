import {useAuth} from '@/hooks/useAuth';
import {useUiTranslation} from '@/hooks/useUiTranslation';
import {ManualLabIntake} from './ManualLabIntake';

// The optional feed screen and the shipped holding queue use the same receipt
// path. No manual parser on either surface has authority to write a chart.
export function HL7LabInterfaceView() {
  const {user} = useAuth(), ui = useUiTranslation();
  if (!user) return null;
  return <section className="flex-1 space-y-4 overflow-auto p-4 md:p-6">
    <h1 className="text-xl font-bold">{ui('Manual lab intake')}</h1>
    <ManualLabIntake key={user.id} owner={user.id} examplesEnabled/>
  </section>;
}
