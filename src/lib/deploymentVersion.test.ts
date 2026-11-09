import { expect, it } from 'vitest';
import { deploymentDiffers } from './deploymentVersion';
it('compares only two valid, known revision identities', () => {
  const revision = 'a'.repeat(40);
  expect(deploymentDiffers({ schemaVersion: 1, revision: 'b'.repeat(40) }, revision)).toBe(true);
  expect(deploymentDiffers({ schemaVersion: 1, revision }, revision)).toBe(false);
  for (const value of [null, '', 'development', revision + '\n', '<private>', {}, revision.toUpperCase()]) {
    expect(deploymentDiffers({ schemaVersion: 1, revision: value }, revision)).toBe(false);
    expect(deploymentDiffers({ schemaVersion: 1, revision }, value)).toBe(false);
  }
  expect(deploymentDiffers({ schemaVersion: 2, revision: 'b'.repeat(40) }, revision)).toBe(false);
});
