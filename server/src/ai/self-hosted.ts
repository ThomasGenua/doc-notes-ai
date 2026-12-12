import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { readFileSync } from 'node:fs';
import { createSecureContext } from 'node:tls';
import { Agent } from 'undici';

const privateRanges = new BlockList();
for (const [ip, prefix] of [['10.0.0.0',8],['172.16.0.0',12],['192.168.0.0',16],['100.64.0.0',10],['127.0.0.0',8]] as const) {
  privateRanges.addSubnet(ip, prefix);
}
privateRanges.addSubnet('fc00::',7,'ipv6');
privateRanges.addAddress('::1','ipv6');

export function privateAddress(ip: string) {
  const family = isIP(ip);
  return family !== 0 && privateRanges.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

// Check the addresses returned to the connecting socket, including after DNS changes.
const privateLookup: LookupFunction = (name, opts, done) => {
  lookup(name, {...opts, all:true}, (error, addresses) => {
    if (error || !addresses.length || addresses.some(a => !privateAddress(a.address))) {
      done(new Error('The self-hosted model must resolve to private addresses.'), '');
      return;
    }
    if (opts.all) done(null,addresses);
    else done(null, addresses[0]!.address, addresses[0]!.family);
  });
};

let cached: {caPath:string; agent:Agent} | undefined;
export function selfHostedAgent(caPath:string) {
  if (cached?.caPath === caPath) return cached.agent;
  const ca = caPath ? readFileSync(caPath) : undefined;
  if (ca) {
    if (!ca.toString('ascii').includes('-----BEGIN CERTIFICATE-----')) throw new Error('Invalid CA bundle');
    createSecureContext({ca});
  }
  const agent = new Agent({connect:{lookup:privateLookup, rejectUnauthorized:true, ...(ca && {ca})}});
  void cached?.agent.close();
  cached={caPath,agent};
  return agent;
}
