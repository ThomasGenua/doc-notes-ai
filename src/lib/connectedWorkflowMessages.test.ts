import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {CONNECTED_WORKFLOW_MESSAGES} from './connectedWorkflowMessages';
import {UI_MESSAGES,uiMessage} from './uiMessages';
import {UI_LANGUAGES} from './uiLanguage';
import {intakeLabels} from './connectedWorkflows';
import {FINDING_LABELS,FINDING_MEANING} from './reviewFindings';
const dictionary=UI_MESSAGES as Record<string,readonly string[]>;
describe('connected-workflow translations',()=>{
  it('supplies all six translations and preserves every placeholder',()=>{
    const params=(s:string)=>[...s.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort();
    for(const [source,row]of Object.entries(CONNECTED_WORKFLOW_MESSAGES)){
      expect(row,source).toHaveLength(6);
      for(const translation of row){expect(translation.trim(),source).not.toBe('');expect(params(translation),source).toEqual(params(source));}
    }
    for(const key of [...Object.values(intakeLabels),FINDING_LABELS.intake,FINDING_MEANING.intake])expect(dictionary[key],key).toHaveLength(6);
  });
  it('covers literal messages and accessibility labels in the connected panels',()=>{
    const names=['OriginalPdfForms','ConnectedClinicalWorkflows','ConnectedSourcePicker','ChartQuestionPanel','MedicationComparisonPanel','ResultFollowthroughPanel','VisitIntakeReview','NoteIntakeContext','ClinicActionInbox','ClinicPdfLibrary','PdfFormEditor','PdfPagePreview','PdfVisualMapper'];
    const missing=new Set<string>();
    const collect=(n:ts.Node):void=>{
      if(ts.isStringLiteral(n)){if(!dictionary[n.text])missing.add(n.text);}
      else if(ts.isConditionalExpression(n)){collect(n.whenTrue);collect(n.whenFalse);}
      else if(ts.isParenthesizedExpression(n)||ts.isAsExpression(n))collect(n.expression);
      else if(ts.isElementAccessExpression(n))collect(n.expression);
      else if(ts.isObjectLiteralExpression(n))for(const property of n.properties)if(ts.isPropertyAssignment(property))collect(property.initializer);
    };
    for(const name of names){
      const file=`src/components/medical/${name}.tsx`,source=readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,99,true,ts.ScriptKind.TSX);
      function visit(n:ts.Node){
        if(ts.isCallExpression(n)&&n.expression.getText(ast)==='ui'&&n.arguments[0])collect(n.arguments[0]);
        if(ts.isJsxText(n)&&/[a-zA-Z]/.test(n.text))missing.add(`${name}: untranslated JSX ${n.text.trim()}`);
        ts.forEachChild(n,visit);
      }visit(ast);
    }
    expect([...missing]).toEqual([]);
  });
  it('never reinterprets patient values as messages or markup',()=>{
    for(const {code}of UI_LANGUAGES){
      const result=uiMessage(code,'Move field {label}',{label:'Patient text <script> {version} 患者'});
      expect(result).toContain('Patient text <script> {version} 患者');
    }
  });
});
