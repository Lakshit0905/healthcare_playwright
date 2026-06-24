/**
 * supplyChainWorkflow.e2e.spec.ts — End-to-end test
 *
 * Tests the complete supply chain order lifecycle:
 * Login → Create Order → Check Inventory → Approve → Ship → Validate DB
 *
 * WHY E2E tests?
 * Unit and API tests check individual pieces. E2E tests catch bugs that only
 * appear when all the pieces run together — like an inventory reservation that
 * succeeds in the API but doesn't get committed to the DB before the shipment
 * service reads it.
 *
 * Tag: @e2e @regression
 */

import { test, expect, step } from '../../fixtures/fixtures';
import * as allure from 'allure-playwright';
import { OrderFactory } from '../../data/testDataFactory';

test.describe('Supply Chain — End-to-End Workflow @e2e @regression', () => {

  test('Complete order lifecycle: create → approve → ship → verify DB', async ({
    orderPage,
    inventoryPage,
    shipmentPage,
    orderApiClient,
    inventoryApiClient,
    dbClient,
    cleanup,
    page,
  }) => {
    allure.feature('Supply Chain Workflow');
    allure.story('Order Lifecycle E2E');
    allure.severity('blocker');
    allure.owner('team-qa-platform');
    allure.description(
      'Validates the complete supply chain lifecycle from order creation through ' +
      'pharmacy distribution. Cross-validates API responses against database records.'
    );

    // ── Test data ──────────────────────────────────────────────────────────
    const orderData = OrderFactory.create({
      supplier: 'MedSupply Corp',
      itemCode: 'SKU-MEDSUPPLY-001',
      quantity: 50,
      unitPrice: 12.50,
      warehouse: 'WH-EAST-01',
      priority: 'HIGH',
    });

    let orderId: string;

    // ── STEP 1: Verify inventory is available before creating order ────────

    await step('Verify inventory availability before order creation', async () => {
      const availabilityResponse = await inventoryApiClient.checkAvailability(
        orderData.itemCode,
        orderData.quantity
      );
      expect(availabilityResponse.status).toBe(200);
      expect(availabilityResponse.body.canFulfill).toBe(true);
      expect(availabilityResponse.body.available).toBeGreaterThanOrEqual(orderData.quantity);
    });

    // ── STEP 2: Create the order via UI ───────────────────────────────────

    await step('Create supply chain order via UI', async () => {
      await orderPage.navigate();
      orderId = await orderPage.createOrder(orderData);
      cleanup.registerOrder(orderId);
      expect(orderId).toMatch(/^ORD-/);
    });

    // ── STEP 3: Verify order in UI and DB ─────────────────────────────────

    await step('Verify created order in UI table', async () => {
      await orderPage.expectOrderInTable(orderId);
    });

    await step('Verify order persisted to database correctly', async () => {
      const dbRecord = await dbClient.getOrderById(orderId);
      expect(dbRecord).not.toBeNull();
      expect(dbRecord!.status).toBe('PENDING');
      expect(Number(dbRecord!.quantity)).toBe(orderData.quantity);
      expect(Number(dbRecord!.total_amount)).toBeCloseTo(
        orderData.quantity * orderData.unitPrice, 2
      );
    });

    // ── STEP 4: Approve the order via UI ──────────────────────────────────

    await step('Approve the order', async () => {
      await orderPage.openOrder(orderId);
      await orderPage.approveOrder();
      await orderPage.expectOrderStatus('APPROVED');
    });

    // ── STEP 5: Verify approval in DB and audit log ───────────────────────

    await step('Verify approval reflected in database', async () => {
      const dbRecord = await dbClient.getOrderById(orderId);
      expect(dbRecord!.status).toBe('APPROVED');
      expect(dbRecord!.approved_by).toBeTruthy();
    });

    await step('Verify audit log was created for approval', async () => {
      const auditLogs = await dbClient.getAuditLogsForOrder(orderId);
      const statusChange = auditLogs.find(
        log => log.action.includes('STATUS_CHANGED') || log.action.includes('APPROVED')
      );
      expect(statusChange).toBeTruthy();
    });

    // ── STEP 6: Verify inventory was reserved after approval ──────────────

    await step('Verify inventory reserved for approved order', async () => {
      await inventoryPage.navigate();
      // After approval, the available quantity should have decreased
      const inventoryBefore = await inventoryApiClient.getInventoryItem(orderData.itemCode);
      expect(inventoryBefore.body.quantityReserved).toBeGreaterThan(0);
    });

    // ── STEP 7: Create shipment ────────────────────────────────────────────

    await step('Create shipment for approved order', async () => {
      const shipmentResponse = await (await import('@playwright/test')).request.newContext();
      // Via API since the shipment is typically triggered by the order workflow
      const resp = await orderApiClient['request'].post(
        `${process.env.API_BASE_URL || 'http://localhost:4000'}/api/shipments`,
        {
          headers: {
            'Authorization': 'Bearer test-bearer-token',
            'Content-Type': 'application/json',
          },
          data: {
            orderId,
            carrier: 'Cardinal Health Logistics',
            pharmacyId: 'PHARM-001',
            temperatureControlled: false,
          },
        }
      );
      const shipmentBody = await resp.json();
      expect(resp.status()).toBe(201);
      expect(shipmentBody.trackingNumber).toBeTruthy();
    });

    // ── STEP 8: Verify full lifecycle in Allure ───────────────────────────

    await step('Final state verification: order is fully processed', async () => {
      const finalApiState = await orderApiClient.getOrder(orderId);
      expect(finalApiState.status).toBe(200);
      // Order should be APPROVED (or SHIPPED if the workflow auto-transitions)
      expect(['APPROVED', 'SHIPPED']).toContain(finalApiState.body.status);
    });

    // Attach current page screenshot as evidence in the Allure report
    await allure.attachment(
      'Final order state screenshot',
      await page.screenshot({ fullPage: true }),
      { contentType: 'image/png' }
    );
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Inventory-constrained order test
  // ────────────────────────────────────────────────────────────────────────────

  test('Order with insufficient inventory should be flagged @e2e @regression', async ({
    inventoryApiClient,
    orderApiClient,
    cleanup,
  }) => {
    allure.feature('Supply Chain Workflow');
    allure.story('Inventory Constraint Handling');
    allure.severity('critical');
    allure.owner('team-qa-platform');

    await step('Attempt to order more than available inventory', async () => {
      // SKU-PHARMA-001 has only 45 units, order 1000
      const availabilityCheck = await inventoryApiClient.checkAvailability(
        'SKU-PHARMA-001',
        1000
      );
      expect(availabilityCheck.body.canFulfill).toBe(false);
      expect(availabilityCheck.body.available).toBeLessThan(1000);
    });

    await step('Reservation attempt for unavailable quantity should fail', async () => {
      const reserveResponse = await inventoryApiClient.reserveInventory(
        'SKU-PHARMA-001',
        1000,
        'ORD-TEST-CONSTRAINED'
      );
      expect(reserveResponse.status).toBe(409);  // Conflict
    });
  });
});
