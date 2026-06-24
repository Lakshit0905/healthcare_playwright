/**
 * defectTriage.ts
 *
 * Automated defect triage utility — reduced reporting time from 20 min to 3 min.
 *
 * HOW IT WORKS:
 * 1. Reads Playwright's JSON test results file (test-results/results.json)
 * 2. Extracts failed test details (name, error, screenshots, traces)
 * 3. Maps each failure to a code owner based on the test's file path or tags
 * 4. Creates a Jira ticket via the Jira REST API (or mock)
 * 5. Logs a summary report to the console
 *
 * BEFORE THIS TOOL:
 *   QA engineer manually reads test output → copies error → opens Jira →
 *   fills form → finds the dev owner → assigns → repeats for each failure.
 *   20 failures × 1 min each = 20 minutes.
 *
 * AFTER THIS TOOL:
 *   npm run triage → done in under 3 minutes regardless of failure count.
 *
 * Usage: ts-node src/utils/defectTriage.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import * as dotenv from 'dotenv';

dotenv.config({ path: `.env.${process.env.ENV || 'local'}` });

// ─── Types ─────────────────────────────────────────────────────────────────────

interface PlaywrightResult {
  suites: Suite[];
  stats: {
    startTime: string;
    duration: number;
    expected: number;
    unexpected: number;
    flaky: number;
  };
}

interface Suite {
  title: string;
  file: string;
  suites?: Suite[];
  specs: Spec[];
}

interface Spec {
  title: string;
  ok: boolean;
  tests: TestResult[];
}

interface TestResult {
  status: 'passed' | 'failed' | 'timedOut' | 'skipped';
  errors: Array<{ message: string; stack?: string }>;
  attachments: Array<{
    name: string;
    contentType: string;
    path?: string;
  }>;
  duration: number;
  retry: number;
}

interface FailedTest {
  suiteName: string;
  testName: string;
  filePath: string;
  errorMessage: string;
  errorStack: string;
  screenshotPath?: string;
  tracePath?: string;
  duration: number;
  retries: number;
  codeOwner: string;
  jiraComponent: string;
  severity: 'Blocker' | 'Critical' | 'Major' | 'Minor';
}

// ─── Code Owner Mapping ───────────────────────────────────────────────────────
// Maps test file paths to the team responsible for that area.
// In a real project, this comes from GitHub CODEOWNERS + team Slack channels.

const OWNER_MAP: Record<string, { owner: string; component: string; severity: FailedTest['severity'] }> = {
  'tests/ui/login':      { owner: 'team-auth',             component: 'Authentication',  severity: 'Blocker'  },
  'tests/ui/order':      { owner: 'team-orders',            component: 'Order Management',severity: 'Critical' },
  'tests/ui/inventory':  { owner: 'team-inventory',         component: 'Inventory',       severity: 'Critical' },
  'tests/ui/shipment':   { owner: 'team-logistics',         component: 'Shipment',        severity: 'Major'    },
  'tests/api/order':     { owner: 'team-orders-backend',    component: 'Order API',       severity: 'Critical' },
  'tests/api/inventory': { owner: 'team-inventory-backend', component: 'Inventory API',   severity: 'Critical' },
  'tests/api/shipment':  { owner: 'team-logistics-backend', component: 'Shipment API',    severity: 'Major'    },
  'tests/contract':      { owner: 'team-integration',       component: 'Contract Tests',  severity: 'Critical' },
  'tests/db':            { owner: 'team-data',              component: 'Data Integrity',  severity: 'Critical' },
  'tests/e2e':           { owner: 'team-qa-platform',       component: 'E2E Workflow',    severity: 'Blocker'  },
};

function getOwnerInfo(filePath: string): { owner: string; component: string; severity: FailedTest['severity'] } {
  for (const [pattern, info] of Object.entries(OWNER_MAP)) {
    if (filePath.includes(pattern)) {
      return info;
    }
  }
  return { owner: 'team-qa-platform', component: 'Unknown', severity: 'Major' };
}

// ─── Parse Playwright Results ─────────────────────────────────────────────────

function parsePlaywrightResults(resultsPath: string): FailedTest[] {
  if (!fs.existsSync(resultsPath)) {
    console.error(`❌ Results file not found: ${resultsPath}`);
    console.log('   Run: npx playwright test --reporter=json first');
    process.exit(1);
  }

  const raw = fs.readFileSync(resultsPath, 'utf-8');
  const results: PlaywrightResult = JSON.parse(raw);
  const failures: FailedTest[] = [];

  function processSuite(suite: Suite, parentFile?: string): void {
    const filePath = suite.file || parentFile || '';

    for (const spec of suite.specs) {
      for (const test of spec.tests) {
        if (test.status === 'failed' || test.status === 'timedOut') {
          const ownerInfo = getOwnerInfo(filePath);

          const screenshotAttachment = test.attachments.find(
            a => a.name === 'screenshot' || a.contentType.startsWith('image/')
          );
          const traceAttachment = test.attachments.find(
            a => a.name === 'trace' || a.contentType === 'application/zip'
          );

          failures.push({
            suiteName: suite.title,
            testName: spec.title,
            filePath,
            errorMessage: test.errors[0]?.message || 'Unknown error',
            errorStack: test.errors[0]?.stack || '',
            screenshotPath: screenshotAttachment?.path,
            tracePath: traceAttachment?.path,
            duration: test.duration,
            retries: test.retry,
            codeOwner: ownerInfo.owner,
            jiraComponent: ownerInfo.component,
            severity: ownerInfo.severity,
          });
        }
      }
    }

    for (const nested of suite.suites || []) {
      processSuite(nested, filePath);
    }
  }

  for (const suite of results.suites) {
    processSuite(suite);
  }

  return failures;
}

// ─── Jira Ticket Creator ──────────────────────────────────────────────────────

async function createJiraTicket(failure: FailedTest): Promise<string> {
  const jiraUrl = process.env.JIRA_BASE_URL || 'http://localhost:8080';
  const jiraToken = process.env.JIRA_API_TOKEN || 'mock-token';
  const jiraEmail = process.env.JIRA_EMAIL || 'automation@cardinal-test.local';
  const projectKey = process.env.JIRA_PROJECT_KEY || 'HCQA';

  const descriptionLines = [
    `*Automated defect report — generated by Playwright defect triage utility*`,
    ``,
    `h2. Test Details`,
    `*Suite:* ${failure.suiteName}`,
    `*Test:* ${failure.testName}`,
    `*File:* ${failure.filePath}`,
    `*Code Owner:* ${failure.codeOwner}`,
    `*Duration:* ${(failure.duration / 1000).toFixed(1)}s`,
    `*Retries before failure:* ${failure.retries}`,
    ``,
    `h2. Error Message`,
    `{code:text}`,
    failure.errorMessage.substring(0, 2000),  // Jira has a description limit
    `{code}`,
    ``,
    `h2. Evidence`,
    failure.screenshotPath
      ? `*Screenshot:* ${path.basename(failure.screenshotPath)}`
      : `*Screenshot:* Not captured`,
    failure.tracePath
      ? `*Playwright Trace:* ${path.basename(failure.tracePath)} — open with: npx playwright show-trace <path>`
      : `*Trace:* Not captured`,
    ``,
    `h2. Environment`,
    `*ENV:* ${process.env.ENV || 'local'}`,
    `*Run date:* ${new Date().toISOString()}`,
    `*CI Run:* ${process.env.GITHUB_RUN_ID || 'local'}`,
  ].join('\n');

  const payload = {
    fields: {
      project: { key: projectKey },
      summary: `[AUTO] Test failure: ${failure.testName}`,
      description: descriptionLines,
      issuetype: { name: 'Bug' },
      priority: { name: failure.severity },
      components: [{ name: failure.jiraComponent }],
      labels: ['automation-defect', failure.codeOwner, process.env.ENV || 'local'],
      assignee: { accountId: `team-${failure.codeOwner}` },
      customfield_10100: process.env.JIRA_SPRINT_ID || '',  // Sprint field
    },
  };

  try {
    const response = await axios.post(`${jiraUrl}/rest/api/3/issue`, payload, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${jiraEmail}:${jiraToken}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      timeout: 10_000,
    });

    return response.data.key;
  } catch (error: any) {
    // If Jira is unavailable (local dev), log to a file instead
    const fallbackPath = 'test-results/jira-tickets-local.json';
    const existing = fs.existsSync(fallbackPath)
      ? JSON.parse(fs.readFileSync(fallbackPath, 'utf-8'))
      : [];
    existing.push({ ...payload, timestamp: new Date().toISOString() });
    fs.mkdirSync('test-results', { recursive: true });
    fs.writeFileSync(fallbackPath, JSON.stringify(existing, null, 2));

    return `LOCAL-${Date.now()}`;
  }
}

// ─── Deduplication — avoid creating duplicate tickets ─────────────────────────

async function findExistingJiraTicket(testName: string): Promise<string | null> {
  const jiraUrl = process.env.JIRA_BASE_URL || 'http://localhost:8080';
  const jiraToken = process.env.JIRA_API_TOKEN || 'mock-token';
  const jiraEmail = process.env.JIRA_EMAIL || 'automation@cardinal-test.local';
  const projectKey = process.env.JIRA_PROJECT_KEY || 'HCQA';

  try {
    const jql = `project = ${projectKey} AND summary ~ "${testName.substring(0, 50)}" AND status != Done ORDER BY created DESC`;
    const response = await axios.get(`${jiraUrl}/rest/api/3/search`, {
      params: { jql, maxResults: 1 },
      headers: {
        Authorization: `Basic ${Buffer.from(`${jiraEmail}:${jiraToken}`).toString('base64')}`,
      },
      timeout: 5_000,
    });
    return response.data.issues?.[0]?.key || null;
  } catch {
    return null;  // If Jira is down, skip deduplication and create anyway
  }
}

// ─── Main execution ───────────────────────────────────────────────────────────

async function runTriage(): Promise<void> {
  const resultsPath = process.argv[2] || 'test-results/results.json';
  const startTime = Date.now();

  console.log(`\n🏥 Healthcare QA — Automated Defect Triage`);
  console.log(`   Results: ${resultsPath}`);
  console.log(`   Jira: ${process.env.JIRA_BASE_URL || 'localhost (mock)'}`);
  console.log(`   Project: ${process.env.JIRA_PROJECT_KEY || 'HCQA'}\n`);

  const failures = parsePlaywrightResults(resultsPath);

  if (failures.length === 0) {
    console.log('✅ No failures found — all tests passed!\n');
    return;
  }

  console.log(`Found ${failures.length} failure(s). Creating Jira tickets...\n`);

  const summary: Array<{ test: string; jiraKey: string; owner: string; isNew: boolean }> = [];

  for (const failure of failures) {
    process.stdout.write(`  ↳ ${failure.testName.substring(0, 50).padEnd(50)} `);

    // Check for existing ticket first (avoid duplicate noise)
    const existing = await findExistingJiraTicket(failure.testName);

    if (existing) {
      console.log(`  SKIPPED (exists: ${existing})`);
      summary.push({ test: failure.testName, jiraKey: existing, owner: failure.codeOwner, isNew: false });
    } else {
      const jiraKey = await createJiraTicket(failure);
      console.log(`  → ${jiraKey} (${failure.codeOwner})`);
      summary.push({ test: failure.testName, jiraKey, owner: failure.codeOwner, isNew: true });
    }
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log(`\n─────────────────────────────────────────────────────`);
  console.log(`Triage Summary (${elapsed}s)`);
  console.log(`─────────────────────────────────────────────────────`);
  console.log(`Total failures:  ${failures.length}`);
  console.log(`New tickets:     ${summary.filter(s => s.isNew).length}`);
  console.log(`Existing:        ${summary.filter(s => !s.isNew).length}`);

  // Group by owner for easy team notification
  const byOwner = summary.reduce((acc, s) => {
    acc[s.owner] = acc[s.owner] || [];
    acc[s.owner].push(s.jiraKey);
    return acc;
  }, {} as Record<string, string[]>);

  console.log(`\nRouted tickets by team owner:`);
  for (const [owner, keys] of Object.entries(byOwner)) {
    console.log(`  ${owner}: ${keys.join(', ')}`);
  }

  // Save summary to file for CI artifacts
  const summaryPath = 'test-results/triage-summary.json';
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync(summaryPath, JSON.stringify({
    runDate: new Date().toISOString(),
    duration: elapsed,
    failures: failures.length,
    tickets: summary,
  }, null, 2));

  console.log(`\n  Report saved: ${summaryPath}\n`);
}

// ─── Run ──────────────────────────────────────────────────────────────────────

runTriage().catch((err) => {
  console.error('Triage utility failed:', err.message);
  process.exit(1);
});
