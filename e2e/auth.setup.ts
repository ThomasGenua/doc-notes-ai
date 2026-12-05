import { test as setup } from '@playwright/test';
import { PHYSICIANS, STATE_FILE, signIn, type Who } from './fixtures';

for (const who of Object.keys(PHYSICIANS) as Who[]) {
  setup(`authenticate as ${who}`, async ({ page }) => {
    await signIn(page, who);
    // Includes the per-user WorkflowOnboarding completion key written by Skip.
    await page.context().storageState({ path: STATE_FILE(who) });
  });
}
