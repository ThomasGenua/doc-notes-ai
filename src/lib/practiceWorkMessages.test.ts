import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {UI_MESSAGES} from './uiMessages';
import {PRACTICE_WORK_MESSAGES} from './practiceWorkMessages';
describe('practice-work translations',()=>{
  it('provides all six translations for new messages',()=>{
    for(const [key,values] of Object.entries(PRACTICE_WORK_MESSAGES)){expect(values,key).toHaveLength(6);for(const value of values)expect(value.trim(),key).not.toBe('');}
  });
  it('covers literal and conditional UI copy',()=>{
    const missing=new Set<string>(),dictionary=UI_MESSAGES as Record<string,readonly string[]>;
    for(const name of ['PracticeWorkPanel','PracticeConfigPanel','CareDelegatePanel']){
      const source=readFileSync(`src/components/medical/${name}.tsx`,'utf8'),ast=ts.createSourceFile(name,source,99,true,ts.ScriptKind.TSX);
      function collect(n:ts.Node){if(ts.isStringLiteral(n)){if(n.text&&!dictionary[n.text])missing.add(n.text);}else if(ts.isConditionalExpression(n)){collect(n.whenTrue);collect(n.whenFalse);}}
      function visit(n:ts.Node){if(ts.isCallExpression(n)&&n.expression.getText(ast)==='ui'&&n.arguments[0])collect(n.arguments[0]);ts.forEachChild(n,visit);}visit(ast);
    }
    expect([...missing]).toEqual([]);
  });
});
