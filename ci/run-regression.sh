#!/bin/bash
# run-regression.sh
#
# Called by cron every night. Pulls latest code, runs full regression,
# generates Allure report, runs defect triage, and stores artifacts on S3.
#
# Cron setup (run: crontab -e on the EC2 instance):
# ┌──── minute (0)
# │  ┌─── hour (2 AM)
# │  │  ┌── day of month (*)
# │  │  │  ┌─ month (*)
# │  │  │  │  ┌ day of week (*)
# 0  2  *  *  *  /home/ubuntu/healthcare-qa-platform/ci/run-regression.sh >> /var/log/healthcare-qa-cron.log 2>&1

set -e

PROJECT_DIR="/home/ubuntu/healthcare-qa-platform"
TIMESTAMP=$(date +%Y%m%d-%H%M%S)
REPORT_DIR="/var/reports/healthcare-qa/${TIMESTAMP}"
S3_BUCKET="s3://cardinal-health-qa-reports"

echo "======================================================"
echo " Healthcare QA Scheduled Regression — ${TIMESTAMP}"
echo "======================================================"

cd "${PROJECT_DIR}"

# ─── Pull latest code ─────────────────────────────────────────────────────────
echo "→ Pulling latest code..."
git pull origin main
npm ci --silent

# ─── Start mock services if using local mocks ─────────────────────────────────
echo "→ Starting mock services..."
node src/mocks/server.js &
MOCK_PID=$!
sleep 3

# Verify mock service is up
curl -sf http://localhost:4000/health > /dev/null || {
  echo "❌ Mock service failed to start"
  kill $MOCK_PID 2>/dev/null
  exit 1
}

# ─── Run the full regression suite ───────────────────────────────────────────
echo "→ Running full regression suite..."
EXIT_CODE=0

ENV=qa npx playwright test \
  --grep @regression \
  --workers=4 \
  --reporter=list,allure-playwright,junit \
  || EXIT_CODE=$?

# ─── Run API tests ────────────────────────────────────────────────────────────
echo "→ Running API tests..."
ENV=qa npx playwright test \
  --grep @api \
  --workers=4 \
  || true  # Don't fail the script on API test failures

# ─── Stop mock services ───────────────────────────────────────────────────────
kill $MOCK_PID 2>/dev/null || true

# ─── Generate Allure report ───────────────────────────────────────────────────
echo "→ Generating Allure report..."
mkdir -p "${REPORT_DIR}"
npx allure generate allure-results --clean -o "${REPORT_DIR}/allure-report"

# Copy artifacts
cp -r test-results "${REPORT_DIR}/test-results"
cp -r playwright-report "${REPORT_DIR}/playwright-report"

# ─── Upload to S3 ────────────────────────────────────────────────────────────
echo "→ Uploading to S3..."
aws s3 sync "${REPORT_DIR}" "${S3_BUCKET}/${TIMESTAMP}/" \
  --quiet \
  --only-show-errors

# Update the "latest" pointer
aws s3 cp \
  "${S3_BUCKET}/${TIMESTAMP}/allure-report/index.html" \
  "${S3_BUCKET}/latest/index.html" \
  --content-type "text/html"

echo "→ Report available at: https://cardinal-health-qa-reports.s3.amazonaws.com/${TIMESTAMP}/allure-report/index.html"

# ─── Defect triage ────────────────────────────────────────────────────────────
if [ $EXIT_CODE -ne 0 ]; then
  echo "→ Tests failed — running defect triage..."
  ENV=qa npx ts-node src/utils/defectTriage.ts test-results/results.json || true
fi

# ─── Rotate local reports (keep last 7 days) ─────────────────────────────────
find /var/reports/healthcare-qa -maxdepth 1 -type d -mtime +7 -exec rm -rf {} \; 2>/dev/null || true

# ─── Slack notification (optional) ────────────────────────────────────────────
STATUS_EMOJI="✅"
STATUS_TEXT="All tests passed"
if [ $EXIT_CODE -ne 0 ]; then
  STATUS_EMOJI="❌"
  STATUS_TEXT="Tests failed — check Allure report and Jira"
fi

# Uncomment to enable Slack notifications:
# curl -s -X POST "${SLACK_WEBHOOK_URL}" \
#   -H 'Content-type: application/json' \
#   --data "{\"text\":\"${STATUS_EMOJI} Healthcare QA Nightly Regression — ${TIMESTAMP}\n${STATUS_TEXT}\nReport: https://cardinal-health-qa-reports.s3.amazonaws.com/${TIMESTAMP}/allure-report/index.html\"}"

echo "======================================================"
echo " Regression complete — exit code: ${EXIT_CODE}"
echo "======================================================"

exit $EXIT_CODE
