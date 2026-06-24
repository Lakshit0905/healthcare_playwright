import { defineConfig, devices } from '@playwright/test';
import { AllureReporter } from 'allure-playwright';
import * as dotenv from 'dotenv';

// Load environment-specific .env file
// Usage: ENV=qa npx playwright test → loads .env.qa
const ENV = process.env.ENV || 'local';
dotenv.config({ path: `.env.${ENV}` });

export default defineConfig({
  // ─── Test Discovery ──────────────────────────────────────────────────────
  testDir: './src/tests',

  // ─── Parallelism ─────────────────────────────────────────────────────────
  // fullyParallel: each test file runs in its own worker, AND tests within
  // a file can run concurrently. This is what drives 3.5h → <1h.
  fullyParallel: true,

  // Number of workers = CPU cores in CI (set via --workers flag).
  // Locally: half of available cores to avoid machine overload.
  workers: process.env.CI ? 4 : 2,

  // ─── Retries ─────────────────────────────────────────────────────────────
  // Retry flaky tests automatically. 2 retries in CI, 0 locally so you see
  // failures immediately during development.
  retries: process.env.CI ? 2 : 0,

  // ─── Global timeout ──────────────────────────────────────────────────────
  timeout: 60_000,         // 60 s per test (healthcare UIs can be slow)
  expect: {
    timeout: 10_000,       // 10 s for assertions
  },

  // ─── Fail fast ───────────────────────────────────────────────────────────
  // Stop the entire run after 10 failures in CI (don't run 200 tests when
  // your auth service is down).
  maxFailures: process.env.CI ? 10 : 0,

  // ─── Reporters ───────────────────────────────────────────────────────────
  reporter: [
    // Always show a compact summary in the terminal
    ['list'],
    // HTML report auto-opens after a local run
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    // Allure: rich failure tracking with steps, attachments, owner labels
    ['allure-playwright', {
      detail: true,
      outputFolder: 'allure-results',
      suiteTitle: true,
    }],
    // JUnit XML: consumed by GitHub Actions and Jenkins
    ['junit', { outputFile: 'test-results/junit.xml' }],
  ],

  // ─── Shared test options (inherited by all projects) ─────────────────────
  use: {
    // Base URL switches per environment (.env.local / .env.qa / .env.staging)
    baseURL: process.env.BASE_URL || 'http://localhost:3000',

    // Capture evidence on failure — crucial for defect triage utility
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',

    // Global headers sent to every request in API tests
    extraHTTPHeaders: {
      'x-request-source': 'playwright-automation',
      'x-env': ENV,
    },

    // Enforce English locale for consistent date/number formatting in assertions
    locale: 'en-US',
    timezoneId: 'America/New_York',

    // Ignore HTTPS cert errors in non-prod environments
    ignoreHTTPSErrors: ENV !== 'production',
  },

  // ─── Output folder for attachments ───────────────────────────────────────
  outputDir: 'test-results/',

  // ─── Projects (browser matrix + test types) ───────────────────────────────
  projects: [
    // ── Setup project: runs before everything else ──────────────────────
    {
      name: 'global-setup',
      testMatch: '**/global.setup.ts',
    },

    // ── UI tests: Chrome (primary healthcare browser) ───────────────────
    {
      name: 'ui-chrome',
      use: {
        ...devices['Desktop Chrome'],
        // Viewport used by Cardinal Health's internal tooling
        viewport: { width: 1280, height: 800 },
        // Auth state injected from global setup — avoids logging in every test
        storageState: 'playwright/.auth/user.json',
      },
      testMatch: '**/tests/ui/**/*.spec.ts',
      dependencies: ['global-setup'],
    },

    // ── API tests: no browser needed ────────────────────────────────────
    {
      name: 'api',
      use: {
        // Headless, no viewport — pure HTTP
      },
      testMatch: '**/tests/api/**/*.spec.ts',
    },

    // ── Contract tests: Pact consumer-driven ────────────────────────────
    {
      name: 'contract',
      use: {},
      testMatch: '**/tests/contract/**/*.spec.ts',
    },

    // ── Database validation tests ────────────────────────────────────────
    {
      name: 'db',
      use: {},
      testMatch: '**/tests/db/**/*.spec.ts',
    },

    // ── End-to-end workflows across layers ──────────────────────────────
    {
      name: 'e2e',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        storageState: 'playwright/.auth/user.json',
      },
      testMatch: '**/tests/e2e/**/*.spec.ts',
      dependencies: ['global-setup'],
    },
  ],

  // ─── Global setup / teardown ──────────────────────────────────────────────
  // globalSetup: './src/fixtures/global.setup.ts',  // uncomment when you add setup
  // globalTeardown: './src/fixtures/global.teardown.ts',

  // ─── Shard support ───────────────────────────────────────────────────────
  // Run with: npx playwright test --shard=1/4
  // GitHub Actions matrix creates 4 jobs, each running a shard.
  // Combine all shard results into one Allure report in the merge step.
});
