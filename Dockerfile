# Dockerfile
#
# Multi-stage build for Playwright test execution.
#
# WHY Docker for testing?
# - "Works on my machine" problems vanish. CI, local dev, and EC2 all run the
#   exact same container image.
# - Browser versions are pinned — no more "Chromium updated and broke 15 tests"
# - New team members: docker-compose up → run tests in minutes, no Node setup
# - Consistent timezone, locale, font rendering across environments

FROM mcr.microsoft.com/playwright:v1.40.0-focal

# ─── Working directory ───────────────────────────────────────────────────────
WORKDIR /app

# ─── Install Node dependencies ───────────────────────────────────────────────
# Copy package files first — Docker layer cache means npm install only runs
# when package.json changes, not on every code change.
COPY package*.json ./
RUN npm ci --only=production --ignore-scripts && \
    npm ci --only=development && \
    npx playwright install chromium

# ─── Copy source code ────────────────────────────────────────────────────────
COPY . .

# ─── Create directories for test output ──────────────────────────────────────
RUN mkdir -p test-results allure-results playwright-report playwright/.auth

# ─── Environment defaults (override at runtime) ───────────────────────────────
ENV ENV=qa
ENV NODE_ENV=test

# ─── Health check ─────────────────────────────────────────────────────────────
# Checks that the container is ready before the CI pipeline marks it healthy
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:4000/health', r => r.statusCode === 200 ? process.exit(0) : process.exit(1))" || exit 1

# ─── Default command ──────────────────────────────────────────────────────────
CMD ["npx", "playwright", "test", "--reporter=list,allure-playwright"]
