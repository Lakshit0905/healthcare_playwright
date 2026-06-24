/**
 * fixtures.ts
 *
 * Playwright fixtures extend the base test object with shared infrastructure:
 * pages, API clients, data factories, and cleanup hooks.
 *
 * WHY fixtures instead of beforeEach?
 * - Fixtures are composable (combine pages + API client + cleanup in one param)
 * - They auto-run teardown via the built-in generator pattern (yield)
 * - They can be scoped to test, worker, or global
 * - They eliminate copy-paste setup in every describe block
 *
 * Usage in tests:
 *   import { test, expect } from '../fixtures/fixtures';
 *   test('create order', async ({ orderPage, apiClient, orderFactory }) => { ... });
 */

import { test as base, expect } from '@playwright/test';
import * as allure from 'allure-playwright';
import { LoginPage } from '../pages/LoginPage';
import { OrderPage } from '../pages/OrderPage';
import { InventoryPage, ShipmentPage } from '../pages/InventoryShipmentPages';
import { OrderApiClient } from '../api/orderApiClient';
import { InventoryApiClient } from '../api/inventoryApiClient';
import { OrderFactory, InventoryFactory, PharmacyFactory, TestDataCleanup } from '../data/testDataFactory';
import { DbClient } from '../database/dbClient';

// ─── Type declaration of extended fixtures ────────────────────────────────────

type AppFixtures = {
  // Pages
  loginPage: LoginPage;
  orderPage: OrderPage;
  inventoryPage: InventoryPage;
  shipmentPage: ShipmentPage;

  // API clients
  orderApiClient: OrderApiClient;
  inventoryApiClient: InventoryApiClient;

  // DB client
  dbClient: DbClient;

  // Data factories
  orderFactory: typeof OrderFactory;
  inventoryFactory: typeof InventoryFactory;
  pharmacyFactory: typeof PharmacyFactory;

  // Cleanup
  cleanup: TestDataCleanup;
};

// ─── Extended test object ─────────────────────────────────────────────────────

export const test = base.extend<AppFixtures>({

  // ── Page fixtures ──────────────────────────────────────────────────────────

  loginPage: async ({ page }, use) => {
    await use(new LoginPage(page));
  },

  orderPage: async ({ page }, use) => {
    await use(new OrderPage(page));
  },

  inventoryPage: async ({ page }, use) => {
    await use(new InventoryPage(page));
  },

  shipmentPage: async ({ page }, use) => {
    await use(new ShipmentPage(page));
  },

  // ── API client fixtures ────────────────────────────────────────────────────

  orderApiClient: async ({ request }, use) => {
    const client = new OrderApiClient(request, process.env.API_BASE_URL || 'http://localhost:4000');
    await use(client);
  },

  inventoryApiClient: async ({ request }, use) => {
    const client = new InventoryApiClient(request, process.env.API_BASE_URL || 'http://localhost:4000');
    await use(client);
  },

  // ── Database client fixture ────────────────────────────────────────────────

  dbClient: async ({}, use) => {
    const client = new DbClient({
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '5432'),
      database: process.env.DB_NAME || 'healthcare_qa',
      user: process.env.DB_USER || 'qauser',
      password: process.env.DB_PASSWORD || 'qapassword',
    });
    await client.connect();

    yield client;   // Test runs here

    // Teardown: always disconnect, even if test failed
    await client.disconnect();
  },

  // ── Data factory fixtures ─────────────────────────────────────────────────

  orderFactory: async ({}, use) => {
    await use(OrderFactory);
  },

  inventoryFactory: async ({}, use) => {
    await use(InventoryFactory);
  },

  pharmacyFactory: async ({}, use) => {
    await use(PharmacyFactory);
  },

  // ── Cleanup fixture ───────────────────────────────────────────────────────
  // auto: true means this runs for EVERY test, even if the test doesn't
  // declare it as a parameter.

  cleanup: [async ({ orderApiClient }, use) => {
    const registry = new TestDataCleanup();

    yield registry;   // Test can register IDs for cleanup

    // After the test (pass or fail), delete all registered test data
    await registry.cleanup(orderApiClient as any);
  }, { auto: false }],

});

// Re-export expect so tests only import from this file
export { expect };

// ─── Allure step helper ───────────────────────────────────────────────────────

/**
 * Wraps a block in an Allure step for rich reporting.
 * Shows up as a named step in the Allure report with pass/fail status.
 *
 * Usage:
 *   await step('Create a new order', async () => {
 *     await orderPage.createOrder(orderData);
 *   });
 */
export async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  return allure.step(name, fn);
}
