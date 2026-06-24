/**
 * global.setup.ts
 *
 * Runs ONCE before all test workers start.
 * Performs login and saves auth cookies/storage to a file.
 * Every UI test project reads from this file — no test re-logs in.
 *
 * This is the correct pattern for reducing flakiness: isolate auth
 * from test logic, and share the auth state via storageState file.
 */

import { chromium, FullConfig } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

async function globalSetup(config: FullConfig) {
  const { baseURL } = config.projects[0].use;
  const authDir = 'playwright/.auth';

  // Ensure auth directory exists
  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }

  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    console.log('🔐 Global setup: performing login...');

    await page.goto(`${baseURL}/login`);

    // Use data-testid selectors — stable, immune to CSS/text changes
    await page.locator('[data-testid="username-input"]').fill(
      process.env.AUTH_USERNAME || 'test.admin@cardinal.local'
    );
    await page.locator('[data-testid="password-input"]').fill(
      process.env.AUTH_PASSWORD || 'TestPass123!'
    );
    await page.locator('[data-testid="login-button"]').click();

    // Wait for the dashboard to confirm successful login
    await page.waitForURL('**/dashboard', { timeout: 15_000 });

    // Persist auth state (cookies + localStorage) to disk
    const authFile = path.join(authDir, 'user.json');
    await context.storageState({ path: authFile });

    console.log(`✅ Global setup: auth state saved to ${authFile}`);
  } catch (error) {
    console.error('❌ Global setup: login failed —', error);
    throw error; // Fail fast — no point running UI tests without auth
  } finally {
    await browser.close();
  }
}

export default globalSetup;
