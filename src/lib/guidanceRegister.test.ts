import {expect,it} from 'vitest';
import {parseRegister,REGISTER_LEASE_MS} from './guidanceRegister';
it('bounds the life and shape of a complete registry, independently of browser caching',()=>{
  const now=Date.parse('2026-11-19T12:00:00Z');
  const release={topicId:'fixture',reviewRecord:'release-1',sha256:'a'.repeat(64),reviewedOn:'2025-01-01',expiresOn:'2027-01-01'};
  const manifest={schema:1,revision:'2',issuedAt:new Date(now).toISOString(),releases:[release]};
  expect(parseRegister(manifest,now)?.deadline).toBe(now+REGISTER_LEASE_MS);
  expect(parseRegister(manifest,now+REGISTER_LEASE_MS)).toBeNull();
  for(const bad of [{...manifest,issuedAt:new Date(now+10_000).toISOString()},{...manifest,revision:'0'},
    {...manifest,releases:[release,release]},{...manifest,releases:[{...release,sha256:'bad'}]},
    {...manifest,releases:null},{...manifest,schema:2}]) expect(parseRegister(bad,now)).toBeNull();
});
