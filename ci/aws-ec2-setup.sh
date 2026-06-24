#!/bin/bash
# aws-ec2-setup.sh
#
# Complete setup script for running the Healthcare QA Platform on AWS EC2.
# Run once on a fresh Ubuntu 22.04 instance.
#
# Instance recommendation: t3.medium (2 vCPU, 4GB RAM) for 4 parallel workers.
# For faster execution: t3.large (2 vCPU, 8GB RAM).
#
# WHY AWS EC2 for scheduled execution?
# - GitHub Actions has a 6-hour job limit and costs money per minute.
# - EC2 instance runs 24/7 at a fixed monthly cost (~$30/month for t3.medium).
# - Cron jobs are more predictable than scheduled GitHub Actions.
# - The QA team can SSH in and check logs immediately after a run.
# - EC2 stays in the same VPC as the QA application servers — no VPN needed.
#
# HOW this creates a "reliable baseline for sprint testing":
# The EC2 instance runs the full regression suite every night at 2 AM.
# If all tests pass, the team starts the sprint day confident the environment
# is healthy. If tests fail, the on-call engineer gets a Jira ticket before
# the standup.

set -e  # Exit on any error

echo "==========================================================="
echo " Healthcare QA Platform — AWS EC2 Setup"
echo "==========================================================="

# ─── 1. System dependencies ───────────────────────────────────────────────────

echo "→ Updating system packages..."
sudo apt-get update -y
sudo apt-get upgrade -y

echo "→ Installing required packages..."
sudo apt-get install -y \
  git \
  curl \
  wget \
  unzip \
  jq \
  htop \
  awscli \
  docker.io \
  docker-compose-plugin \
  postgresql-client

# ─── 2. Node.js 20 ───────────────────────────────────────────────────────────

echo "→ Installing Node.js 20..."
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
node --version
npm --version

# ─── 3. Docker setup ─────────────────────────────────────────────────────────

echo "→ Setting up Docker..."
sudo systemctl enable docker
sudo systemctl start docker
# Add ec2-user to docker group (no sudo needed for docker commands)
sudo usermod -aG docker ubuntu
newgrp docker

# ─── 4. Clone the project ────────────────────────────────────────────────────

echo "→ Cloning healthcare-qa-platform..."
cd /home/ubuntu
git clone https://github.com/YOUR_USERNAME/healthcare-qa-platform.git
cd healthcare-qa-platform
npm ci

# ─── 5. Install Playwright browsers ──────────────────────────────────────────

echo "→ Installing Playwright and browsers..."
npx playwright install chromium --with-deps

# ─── 6. Create environment config ────────────────────────────────────────────

echo "→ Creating QA environment config..."
# Pull secrets from AWS Parameter Store (recommended over .env files on EC2)
cat > .env.qa << 'EOF'
ENV=qa
BASE_URL=https://qa.cardinal-health-sim.internal
API_BASE_URL=https://api.qa.cardinal-health-sim.internal
DB_HOST=qa-db.cardinal-health-sim.internal
DB_PORT=5432
DB_NAME=healthcare_qa
DB_USER=qauser
EOF

# Fetch secrets from AWS SSM Parameter Store (secrets never in source code)
DB_PASSWORD=$(aws ssm get-parameter --name "/healthcare-qa/qa/db-password" --with-decryption --query "Parameter.Value" --output text)
AUTH_PASSWORD=$(aws ssm get-parameter --name "/healthcare-qa/qa/auth-password" --with-decryption --query "Parameter.Value" --output text)
JIRA_API_TOKEN=$(aws ssm get-parameter --name "/healthcare-qa/jira-api-token" --with-decryption --query "Parameter.Value" --output text)

echo "DB_PASSWORD=${DB_PASSWORD}" >> .env.qa
echo "AUTH_PASSWORD=${AUTH_PASSWORD}" >> .env.qa
echo "JIRA_BASE_URL=https://cardinalhealth.atlassian.net" >> .env.qa
echo "JIRA_API_TOKEN=${JIRA_API_TOKEN}" >> .env.qa
echo "JIRA_PROJECT_KEY=HCQA" >> .env.qa

echo "→ Setup complete!"
