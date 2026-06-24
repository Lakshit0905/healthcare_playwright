/**
 * login.spec.ts — Authentication UI tests
 *
 * These tests run OUTSIDE the global setup auth state (no storageState).
 * They need to test the actual login form — including error states.
 */

import { test as base, expect } from '@playwright/test';
import * as allure from 'allure-playwright';
import { LoginPage } from '../../pages/LoginPage';

// Use base test without auth storageState for login tests
const test = base;

test.describe('Authentication — Login', () => {

  test('should display the login page correctly @smoke @regression', async ({ page }) => {
    allure.feature('Authentication');
    allure.story('Login Page Display');
    allure.severity('critical');
    allure.owner('team-auth');

    const loginPage = new LoginPage(page);
    await loginPage.navigate();
    await loginPage.expectLoginPageVisible();
  });

  test('should log in with valid credentials and land on dashboard @smoke @regression', async ({ page }) => {
    allure.feature('Authentication');
    allure.story('Successful Login');
    allure.severity('blocker');
    allure.owner('team-auth');

    const loginPage = new LoginPage(page);
    await loginPage.navigate();

    await loginPage.loginSuccessfully(
      process.env.AUTH_USERNAME || 'test.admin@cardinal.local',
      process.env.AUTH_PASSWORD || 'TestPass123!'
    );

    // Verify we're on the dashboard
    await expect(page).toHaveURL(/.*\/dashboard/);
    await expect(page.locator('[data-testid="dashboard-header"]'))
      .toContainText('Supply Chain Dashboard');
  });

  test('should show error message for invalid password @regression', async ({ page }) => {
    allure.feature('Authentication');
    allure.story('Invalid Credentials');
    allure.severity('critical');
    allure.owner('team-auth');

    const loginPage = new LoginPage(page);
    await loginPage.navigate();

    await loginPage.loginAs(
      process.env.AUTH_USERNAME || 'test.admin@cardinal.local',
      'WrongPassword999!'
    );

    await loginPage.expectErrorMessage('Invalid username or password');

    // Confirm we did NOT navigate away from the login page
    await expect(page).toHaveURL(/.*\/login/);
  });

  test('should show error for non-existent user @regression', async ({ page }) => {
    allure.feature('Authentication');
    allure.story('Non-Existent User');
    allure.severity('normal');
    allure.owner('team-auth');

    const loginPage = new LoginPage(page);
    await loginPage.navigate();

    await loginPage.loginAs('nobody@cardinal.local', 'SomePassword1!');
    await loginPage.expectErrorMessage('Invalid username or password');
  });

  test('should disable login button when fields are empty @regression', async ({ page }) => {
    allure.feature('Authentication');
    allure.story('Empty Form Validation');
    allure.severity('minor');
    allure.owner('team-auth');

    const loginPage = new LoginPage(page);
    await loginPage.navigate();

    // Without entering anything, the button should be disabled
    await loginPage.expectLoginButtonDisabled();
  });

  test('should lock account after 5 failed attempts @regression', async ({ page }) => {
    allure.feature('Authentication');
    allure.story('Account Lockout');
    allure.severity('critical');
    allure.owner('team-auth');
    allure.description(
      'Healthcare compliance requires account lockout after repeated failures. ' +
      'HIPAA / SOC 2 requirement.'
    );

    const loginPage = new LoginPage(page);
    await loginPage.navigate();

    // Attempt 5 failed logins
    for (let i = 0; i < 5; i++) {
      await loginPage.loginAs('test.admin@cardinal.local', `WrongPass${i}!`);
    }

    // 6th attempt should show lockout message
    await loginPage.loginAs('test.admin@cardinal.local', 'WrongPass6!');
    await loginPage.expectErrorMessage('Account locked');
  });
});
