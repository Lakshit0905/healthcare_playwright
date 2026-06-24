/**
 * order.spec.ts — UI tests for order management workflow
 *
 * Tags: @smoke (happy path), @regression (full coverage), @e2e (cross-layer)
 *
 * Allure annotations:
 * - allure.feature() → groups tests in the Allure report by feature area
 * - allure.story() → sub-group within a feature
 * - allure.severity() → used to filter critical failures from noise
 * - allure.owner() → routes failures to the right code owner
 */

import { test, expect, step } from '../fixtures/fixtures';
import * as allure from 'allure-playwright';
import { OrderFactory } from '../data/testDataFactory';

test.describe('Order Management — UI', () => {

  test.beforeEach(async ({ page }) => {
    // Auth state is already injected via storageState from global setup.
    // No login needed here — this is the correct pattern.
    await page.goto('/orders');
  });

  // ────────────────────────────────────────────────────────────────────────────
  // SMOKE: Happy path — create an order successfully
  // ────────────────────────────────────────────────────────────────────────────

  test('should create a new supply chain order @smoke @regression', async ({
    orderPage, cleanup
  }) => {
    // Allure metadata — appears in the report
    allure.feature('Order Management');
    allure.story('Order Creation');
    allure.severity('critical');
    allure.owner('team-orders');
    allure.description(
      'Validates that a warehouse staff member can create a new supply chain order ' +
      'and it appears in the order table with PENDING status.'
    );

    const orderData = OrderFactory.create({
      supplier: 'MedSupply Corp',
      quantity: 200,
      unitPrice: 8.50,
    });

    await step('Navigate to the orders page', async () => {
      await orderPage.navigate();
    });

    let orderId: string;

    await step('Fill and submit the new order form', async () => {
      orderId = await orderPage.createOrder(orderData);
      cleanup.registerOrder(orderId);
    });

    await step('Verify the order appears in the table with PENDING status', async () => {
      await orderPage.expectOrderInTable(orderId!);
    });

    await step('Open the order and verify status badge', async () => {
      await orderPage.openOrder(orderId!);
      await orderPage.expectOrderStatus('PENDING');
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // REGRESSION: Order approval workflow
  // ────────────────────────────────────────────────────────────────────────────

  test('should approve a pending order @regression', async ({
    orderPage, orderApiClient, cleanup
  }) => {
    allure.feature('Order Management');
    allure.story('Order Approval');
    allure.severity('critical');
    allure.owner('team-orders');

    // Create via API so the UI test focuses only on APPROVAL, not creation.
    // This makes the test faster and more targeted.
    const orderData = OrderFactory.create();

    await step('Pre-create order via API for speed', async () => {
      const response = await orderApiClient.createOrder(orderData);
      expect(response.status).toBe(201);
      cleanup.registerOrder(response.body.orderId);

      await orderPage.navigate();
      await orderPage.openOrder(response.body.orderId);
    });

    await step('Approve the order', async () => {
      await orderPage.approveOrder();
    });

    await step('Verify order status changed to APPROVED', async () => {
      await orderPage.expectOrderStatus('APPROVED');
      await orderPage.expectSuccessToast('Order approved successfully');
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // REGRESSION: Order rejection with reason
  // ────────────────────────────────────────────────────────────────────────────

  test('should reject an order with a rejection reason @regression', async ({
    orderPage, orderApiClient, cleanup
  }) => {
    allure.feature('Order Management');
    allure.story('Order Rejection');
    allure.severity('normal');
    allure.owner('team-orders');

    const orderData = OrderFactory.create();
    const rejectionReason = 'Duplicate order — original already fulfilled';

    await step('Pre-create order via API', async () => {
      const response = await orderApiClient.createOrder(orderData);
      cleanup.registerOrder(response.body.orderId);
      await orderPage.navigate();
      await orderPage.openOrder(response.body.orderId);
    });

    await step('Reject the order with a reason', async () => {
      await orderPage.rejectOrder(rejectionReason);
    });

    await step('Verify order status changed to REJECTED', async () => {
      await orderPage.expectOrderStatus('REJECTED');
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // VALIDATION: Form validation on empty submit
  // ────────────────────────────────────────────────────────────────────────────

  test('should show validation errors when order form is submitted empty @regression', async ({
    orderPage, page
  }) => {
    allure.feature('Order Management');
    allure.story('Form Validation');
    allure.severity('normal');
    allure.owner('team-orders');

    await step('Open the create order form', async () => {
      await orderPage.navigate();
      await orderPage.createOrderButton.click();
    });

    await step('Submit empty form', async () => {
      await orderPage.submitOrderButton.click();
    });

    await step('Verify required field validation messages appear', async () => {
      await expect(page.locator('[data-testid="supplier-error"]'))
        .toContainText('Supplier is required');
      await expect(page.locator('[data-testid="item-code-error"]'))
        .toContainText('Item code is required');
      await expect(page.locator('[data-testid="quantity-error"]'))
        .toContainText('Quantity must be greater than 0');
    });
  });
});
