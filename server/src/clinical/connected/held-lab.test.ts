import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileablePanel} from '../../interop/fileable-panel.js';
const source=['MSH|^~\\&|LAB|FAC|GPTDOC|TEST|20261202||ORU^R01|demo|P|2.5','PID|||123^^^ON^HC||Example^Test||19800101','OBR|1|||P^Panel|||20261201','OBX|1|NM|K^Example||4.2|units|2-6|N|||F'].join('\r');
test('only explicitly final, representable observations can be filed from the holding queue',()=>{
  assert.ok(fileablePanel(source));
  for(const other of [source.replace('|||F','|||C'),source.replace('|||F','|||P'),source.replace('4.2','<4.2'),source.replace('|NM|','|TX|'),
    source+'\rNTE|1||Additional finding',source+'\rOBR|2|||OTHER',source+'\rPID|||other',source.replace('^HC','^HC~567^^^ON^HC'),source.replace('20261201',''),source.replace('|N|||F','||||F')])assert.equal(fileablePanel(other),false);
});
