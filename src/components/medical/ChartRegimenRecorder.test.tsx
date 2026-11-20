// @vitest-environment jsdom
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {ChartRegimenRecorder} from './ChartRegimenRecorder';
const {from,select,eq,order,range}=vi.hoisted(()=>({from:vi.fn(),select:vi.fn(),eq:vi.fn(),order:vi.fn(),range:vi.fn()}));
vi.mock('@/lib/api/client',()=>({api:{from},apiPost:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
function setup() {
  const query={select,eq,order,range};
  for(const step of [from,select,eq,order])step.mockReturnValue(query);
}
it('fetches active orders only when opened, scopes them to the chart and discards an old chart response',async()=>{
  setup();let finish!:(value:unknown)=>void;
  range.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue({data:[]});
  const view=render(<ChartRegimenRecorder key="a" patientId="a" physicianId="doc" patientName="Fixture A"/>);
  expect(from).not.toHaveBeenCalled();fireEvent.click(screen.getByText('Record a charted regimen change'));
  expect(eq.mock.calls).toEqual([['physician_id','doc'],['patient_id','a'],['status','active']]);
  expect(range).toHaveBeenCalledWith(0,20);
  view.rerender(<ChartRegimenRecorder key="b" patientId="b" physicianId="doc" patientName="Fixture B"/>);
  await act(async()=>finish({data:[{id:'old',medication_name:'Other chart entry',dosage:'1 unit',frequency:'daily'}]}));
  expect(screen.queryByText(/Other chart/)).toBeNull();
  fireEvent.click(screen.getByText('Record a charted regimen change'));
  await screen.findByText('No active prescriptions recorded in GPTDoc.');
});
