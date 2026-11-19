import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {RESEARCH_CANADIAN_MESSAGES} from './researchCanadianMessages';
import {ASK_GUIDANCE_MESSAGES} from './askGuidanceMessages';
import {UI_MESSAGES} from './uiMessages';
it('registers six nonempty translations for each Canadian source interface message',()=>{
  const dictionary=UI_MESSAGES as Record<string,readonly string[]>;
  for(const [source,row] of Object.entries({...RESEARCH_CANADIAN_MESSAGES,...ASK_GUIDANCE_MESSAGES})){
    expect(row).toHaveLength(6);expect(dictionary[source]).toEqual(row);
    for(const text of row)expect(text.trim()).not.toBe('');
  }
});
it('covers literal Canadian source controls and notices in the translation catalog',()=>{
  const dictionary=UI_MESSAGES as Record<string,readonly string[]>,missing=new Set<string>();
  for(const name of ['AskCanadianGuidance','ResearchCanadianReference','ResearchLibrarySave','ResearchReviewInbox','WorkbenchLibrary']){
    const file=`src/components/medical/${name}.tsx`,ast=ts.createSourceFile(file,readFileSync(file,'utf8'),99,true,ts.ScriptKind.TSX);
    const collect=(node:ts.Node):void=>{
      if(ts.isStringLiteral(node)){if(!dictionary[node.text])missing.add(node.text);}
      else if(ts.isConditionalExpression(node)){collect(node.whenTrue);collect(node.whenFalse);}
    };
    const visit=(node:ts.Node):void=>{
      if(ts.isCallExpression(node)&&node.expression.getText(ast)==='ui'&&node.arguments[0])collect(node.arguments[0]);
      ts.forEachChild(node,visit);
    };visit(ast);
  }
  expect([...missing]).toEqual([]);
});
