import {describe,it,expect,vi} from 'vitest';
import {createUnsavedWorkController} from './unsavedWork';
describe('navigation across unsaved workflows',()=>{
  it('security abandonment cancels pending navigation even when an old save eventually succeeds',async()=>{
    const c=createUnsavedWorkController(),go=vi.fn();let finish!:(ok:boolean)=>void;
    c.register({dirty:()=>true,save:()=>new Promise(resolve=>{finish=resolve;}),discard:async()=>{}});
    const pending=c.request(go),saving=c.decide('save');c.abandon();expect(await pending).toBe(false);
    expect(c.getSnapshot()).toBe('false:false:false');finish(true);await saving;expect(go).not.toHaveBeenCalled();
  });
  it('runs clean navigation immediately',async()=>{const c=createUnsavedWorkController(),go=vi.fn();expect(await c.request(go)).toBe(true);expect(go).toHaveBeenCalledOnce();});
  it('does not mutate navigation or selection when staying',async()=>{const c=createUnsavedWorkController(),go=vi.fn(),select=vi.fn();c.register({dirty:()=>true,save:async()=>true,discard:async()=>{}});const a=c.request(go),b=c.request(select);expect(go).not.toHaveBeenCalled();await c.decide('stay');expect(await a).toBe(false);expect(await b).toBe(false);expect(select).not.toHaveBeenCalled();});
  it('waits for confirmed saves before changing all queued navigation state',async()=>{const c=createUnsavedWorkController(),go=vi.fn();let dirty=true;let finish!:(ok:boolean)=>void;c.register({dirty:()=>dirty,save:()=>new Promise(resolve=>{finish=resolve;}),discard:async()=>{}});const result=c.request(go),saving=c.decide('save');expect(go).not.toHaveBeenCalled();dirty=false;finish(true);await saving;expect(await result).toBe(true);expect(go).toHaveBeenCalledOnce();});
  it('keeps input and the pending navigation after a failed save',async()=>{const c=createUnsavedWorkController(),go=vi.fn();let dirty=true,success=false;c.register({dirty:()=>dirty,save:async()=>{if(success)dirty=false;return success;},discard:async()=>{}});const p=c.request(go);await c.decide('save');expect(go).not.toHaveBeenCalled();expect(c.getSnapshot()).toBe('true:false:true');success=true;await c.decide('save');expect(await p).toBe(true);});
  it('discard waits for the editor to settle and never invokes save',async()=>{const c=createUnsavedWorkController(),save=vi.fn();let dirty=true;c.register({dirty:()=>dirty,save,discard:async()=>{dirty=false;}});const go=vi.fn(),p=c.request(go);await c.decide('discard');expect(await p).toBe(true);expect(save).not.toHaveBeenCalled();});
  it('tells work signing out would destroy from work the server holds',()=>{
    const c=createUnsavedWorkController(),entry={save:async()=>true,discard:async()=>{}};let dirty=true,kept=false;
    c.register({...entry,dirty:()=>dirty,kept:()=>kept});
    expect(c.wouldBeLost()).toBe(true);expect(c.hasKept()).toBe(false);
    kept=true;expect(c.wouldBeLost()).toBe(false);expect(c.hasKept()).toBe(true);
    c.register({...entry,dirty:()=>true});expect(c.wouldBeLost()).toBe(true);expect(c.hasKept()).toBe(true);
    dirty=false;expect(c.hasKept()).toBe(false);
  });
  it('an editor unmount unregisters it',async()=>{const c=createUnsavedWorkController();const remove=c.register({dirty:()=>true,save:async()=>false,discard:async()=>{}});remove();expect(c.hasDirty()).toBe(false);expect(await c.request(()=>{})).toBe(true);});
});
