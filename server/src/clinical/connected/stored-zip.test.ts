import {it} from 'node:test';
import assert from 'node:assert/strict';
import {storedZip} from './stored-zip.js';
it('preserves separate file bytes and rejects unsafe archive names',()=>{
  const bytes=Buffer.from('123456789'),zip=storedZip([{name:'original.pdf',bytes}]);
  assert.equal(zip.readUInt32LE(14),0xcbf43926);assert.ok(zip.includes(bytes));assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
  for(const name of ['../x.pdf','/x.pdf','a\\x.pdf','.','..'])assert.throws(()=>storedZip([{name,bytes}]));
  assert.throws(()=>storedZip([{name:'x.pdf',bytes},{name:'x.pdf',bytes}]));
  assert.throws(()=>storedZip([{name:'x.pdf',bytes:Buffer.alloc(40*1024*1024)}]),/40 MB/);
});
