import { expect,it } from 'vitest';
import { BILLER_FOOTER,billerCsv,summaryRows } from './usSuperbill';

it('renders the same biller fields for both formats and quotes spreadsheet input', () => {
  const rows=summaryRows({date:'2026-12-05',pos:'11',details:{practice:'Clinic',practice_npi:'1234567893',practice_address:null,
    provider:'Doctor',provider_npi:'1234567893',first_name:'=Formula',last_name:'Test',date_of_birth:'2000-01-02',address:null,us_state:'NY',us_zip:'01234'},
    insurance:[{is_primary:false,payer_name:'Payer, "B"',member_id:'001',group_number:null,subscriber_name:null,relationship_to_patient:'self',plan_type:null}],
    codes:[{system:'CPT',code:'99213',modifiers:['25'],units:2}]});
  expect(rows).toContainEqual(['Date of service','12/05/2026']);
  expect(rows).toContainEqual(['Secondary coverage','Payer, "B"']);
  expect(rows.at(-1)).toEqual([BILLER_FOOTER,'']);
  expect(billerCsv(rows)).toContain('"Patient","\'=Formula Test"');
  expect(billerCsv(rows)).toContain('"Payer, ""B"""');
});
