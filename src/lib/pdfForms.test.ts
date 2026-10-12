import { describe,it,expect } from 'vitest';
import { movePdfField } from './pdfForms';
describe('visual PDF coordinates',()=>{
  const p={page:1,x:50,y:600,width:300,height:40,multiline:true};
  it('converts screen-down movement to PDF bottom-left coordinates',()=>expect(movePdfField(p,10,20,{width:612,height:792})).toEqual({...p,x:60,y:580}));
  it('keeps moved boxes within the page',()=>expect(movePdfField(p,999,-999,{width:612,height:792})).toEqual({...p,x:312,y:752}));
});
