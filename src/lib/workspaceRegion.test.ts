import { describe,it,expect } from 'vitest';
import { deviceRegion, resourceRegion, featuredRegion, clinicalProvince, type AccountRegion } from './workspaceRegion';
const state:AccountRegion = {practiceCountry:null,practiceSubdivision:null,profileCountry:'CA',profileProvince:null,preference:'auto',signInCountry:null};
describe('signed-in resource discovery',()=>{
  it('uses unambiguous time zones before locales, including UK and international locations',()=>{
    expect(deviceRegion('America/Vancouver','en-US')).toBe('CA');
    expect(deviceRegion('America/Indiana/Indianapolis','fr-CA')).toBe('US');
    expect(deviceRegion('Europe/London','en-US')).toBe('GB');
    expect(deviceRegion('Australia/Sydney','en-US')).toBe('international');
    expect(deviceRegion('UTC','fr-CA')).toBe('CA');
    expect(deviceRegion('invalid','en')).toBeNull();
    expect(resourceRegion('XX')).toBeNull();
    expect(resourceRegion('UK, CA')).toBeNull();
  });
  it('features the sign-in country during travel and honors practice and pinned preferences',()=>{
    const traveller={...state,practiceCountry:'CA',signInCountry:'US'};
    expect(featuredRegion(traveller,'GB')).toEqual({region:'US',source:'edge'});
    expect(featuredRegion({...traveller,preference:'practice'},'US').region).toBe('CA');
    expect(featuredRegion({...traveller,preference:'GB'},'US').region).toBe('GB');
    expect(featuredRegion({...state,signInCountry:'AU'},'CA').region).toBe('international');
    expect(featuredRegion(state,null,'US').region).toBe('CA');
    expect(featuredRegion({...state,profileCountry:null},null).region).toBe('international');
  });
  it('uses the actual Canadian subdivision for formulary tools independently of featured resources',()=>{
    expect(clinicalProvince({...state,practiceCountry:'US',profileProvince:'ON',preference:'CA'},'ON')).toBeNull();
    expect(clinicalProvince({...state,practiceCountry:'CA',practiceSubdivision:'Québec'},'ON')).toBe('QC');
    expect(clinicalProvince({...state,practiceCountry:'CA',practiceSubdivision:'British Columbia',preference:'US'},'ON')).toBe('BC');
    expect(clinicalProvince(state,null)).toBeNull();
  });
});
