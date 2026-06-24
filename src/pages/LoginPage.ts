/**
 * LoginPage.ts — Page Object Model
 *
 * WHY data-testid selectors?
 * CSS classes and XPath paths change whenever the UI team refactors.
 * data-testid attributes are owned by the QA team and change only when
 * functionality changes — not visual redesigns. This is the #1 driver of
 * reducing flaky failures from 12% → 4%.
 *
 * WHY Page Objects?
 * Each page owns its own locators and actions. Tests become readable business
 * language ("loginPage.loginAs(user)") rather than low-level DOM queries.
 * When a selector changes, you fix it in ONE place, not across 40 test files.
 */

import { Page, Locator, expect } from '@playwright/test';

export class LoginPage {
  readonly page: Page;

  // ─── Locators ─────────────────────────────────────────────────────────────
  // All locators are readonly and initialized once in the constructor.
  // This avoids repeated selector resolution during a test.
  readonly usernameInput: Locator;
  readonly passwordInput: Locator;
  readonly loginButton: Locator;
  readonly errorBanner: Locator;
  readonly forgotPasswordLink: Locator;
  readonly pageTitle: Locator;
  readonly loadingSpinner: Locator;

  constructor(page: Page) {
    this.page = page;
    this.usernameInput     = page.locator('[data-testid="username-input"]');
    this.passwordInput     = page.locator('[data-testid="password-input"]');
    this.loginButton       = page.locator('[data-testid="login-button"]');
    this.errorBanner       = page.locator('[data-testid="error-banner"]');
    this.forgotPasswordLink = page.locator('[data-testid="forgot-password-link"]');
    this.pageTitle         = page.locator('[data-testid="login-page-title"]');
    this.loadingSpinner    = page.locator('[data-testid="loading-spinner"]');
  }

  // ─── Navigation ───────────────────────────────────────────────────────────

  async navigate(): Promise<void> {
    await this.page.goto('/login');
    // Wait for the form to be interactive — avoids "element not ready" flakiness
    await this.usernameInput.waitFor({ state: 'visible' });
  }

  // ─── Actions ──────────────────────────────────────────────────────────────

  /**
   * Fill credentials and click login.
   * Returns after the loading spinner disappears — ensures the app has
   * processed the request before the caller makes assertions.
   */
  async loginAs(username: string, password: string): Promise<void> {
    await this.usernameInput.fill(username);
    await this.passwordInput.fill(password);
    await this.loginButton.click();

    // Wait for spinner to appear then disappear — this is the correct
    // wait pattern for form submissions. Avoids arbitrary page.waitForTimeout().
    await this.loadingSpinner.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {
      // Spinner may not appear for very fast responses — that's fine
    });
    await this.loadingSpinner.waitFor({ state: 'hidden', timeout: 15_000 });
  }

  /**
   * Convenience method that asserts we land on the dashboard after login.
   */
  async loginSuccessfully(username: string, password: string): Promise<void> {
    await this.loginAs(username, password);
    await this.page.waitForURL('**/dashboard', { timeout: 15_000 });
  }

  // ─── Assertions ───────────────────────────────────────────────────────────

  async expectLoginPageVisible(): Promise<void> {
    await expect(this.pageTitle).toContainText('Cardinal Health Supply Chain');
    await expect(this.usernameInput).toBeVisible();
    await expect(this.passwordInput).toBeVisible();
    await expect(this.loginButton).toBeEnabled();
  }

  async expectErrorMessage(text: string): Promise<void> {
    await expect(this.errorBanner).toBeVisible();
    await expect(this.errorBanner).toContainText(text);
  }

  async expectLoginButtonDisabled(): Promise<void> {
    await expect(this.loginButton).toBeDisabled();
  }
}
