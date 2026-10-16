import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {CLINIC_ACTION_MESSAGES} from './clinicActionMessages';
import {UI_MESSAGES} from './uiMessages';
describe('clinic action interface translations',()=>{
  it('provides six nonempty translations with identical placeholders',()=>{
    const params=(s:string)=>[...s.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort();
    for(const [source,row] of Object.entries(CLINIC_ACTION_MESSAGES)){expect(row).toHaveLength(6);for(const translation of row){expect(translation.trim()).not.toBe('');expect(params(translation)).toEqual(params(source));}}
  });
  it('covers literal UI labels in the new panels',()=>{
    const dictionary=UI_MESSAGES as Record<string,readonly string[]>,missing=new Set<string>();
    for(const name of ['ReferralExceptionPanel','DocumentActionsPanel','ClinicFormPacks']){
      const path=`src/components/medical/${name}.tsx`,ast=ts.createSourceFile(path,readFileSync(path,'utf8'),99,true,ts.ScriptKind.TSX);
      const collect=(n:ts.Node):void=>{if(ts.isStringLiteral(n)){if(!dictionary[n.text])missing.add(n.text);}else if(ts.isConditionalExpression(n)){collect(n.whenTrue);collect(n.whenFalse);}};
      const visit=(n:ts.Node):void=>{if(ts.isCallExpression(n)&&n.expression.getText(ast)==='ui'&&n.arguments[0])collect(n.arguments[0]);ts.forEachChild(n,visit);};visit(ast);
    }
    expect([...missing]).toEqual([]);
  });
});
