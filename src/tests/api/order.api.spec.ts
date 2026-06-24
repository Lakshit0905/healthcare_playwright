/**
 * order.api.spec.ts — API automation tests for order-service
 *
 * WHY Playwright for API testing (not Postman/REST Assured)?
 * - Same framework, same CI pipeline, same reporting
 * - Can chain UI state → API validation in one test
 * - APIRequestContext is built-in, no extra dependency
 * - Runs in parallel with UI tests naturally
 *
 * Tags: @api @regression @smoke (select tests)
 */

import { test, expect } from '@playwright/test';
import * as allure from 'allure-playwright';
import { OrderApiClient } from '../../api/orderApiClient';
import { OrderFactory } from '../../data/testDataFactory';

test.describe('Order Service — API Tests @api', () => {

  let orderApiClient: OrderApiClient;

  test.beforeEach(async ({ request }) => {
    orderApiClient = new OrderApiClient(
      request,
      process.env.API_BASE_URL || 'http://localhost:4000'
    );
  });

  // ────────────────────────────────────────────────────────────────────────────
  // POST /api/orders — Create order
  // ────────────────────────────────────────────────────────────────────────────

  test('POST /api/orders — should create an order and return 201 @smoke @api', async () => {
    allure.feature('Order API');
    allure.story('Create Order');
    allure.severity('blocker');
    allure.owner('team-orders-backend');

    const payload = OrderFactory.create();
    const response = await orderApiClient.createOrder(payload);

    // Status assertion
    expect(response.status).toBe(201);

    // Schema validation
    orderApiClient.assertOrderSchema(response.body);

    // Business logic assertions
    expect(response.body.orderId).toBeTruthy();
    expect(response.body.status).toBe('PENDING');
    expect(response.body.supplier).toBe(payload.supplier);
    expect(response.body.quantity).toBe(payload.quantity);
    expect(response.body.totalAmount).toBeCloseTo(payload.quantity * payload.unitPrice, 2);

    // Performance assertion — API must respond under 2 seconds
    orderApiClient.assertResponseTime(response.responseTime, 2000);

    // Cleanup
    await orderApiClient.deleteOrder(response.body.orderId);
  });

  test('POST /api/orders — should return 400 for missing required fields @api @regression', async () => {
    allure.feature('Order API');
    allure.story('Input Validation');
    allure.severity('critical');
    allure.owner('team-orders-backend');

    const response = await orderApiClient.createOrder({
      orderId: '',
      supplier: '',       // Missing required field
      itemCode: '',       // Missing required field
      quantity: 0,        // Invalid: must be > 0
      unitPrice: -1,      // Invalid: must be positive
      warehouse: '',
      priority: '',
    });

    expect(response.status).toBe(400);
    expect(response.body).toHaveProperty('errors');
    expect(Array.isArray(response.body.errors)).toBe(true);
  });

  test('POST /api/orders — should return 401 without auth token @api @regression', async ({ request }) => {
    allure.feature('Order API');
    allure.story('Authentication');
    allure.severity('critical');
    allure.owner('team-auth');

    const response = await request.post(
      `${process.env.API_BASE_URL || 'http://localhost:4000'}/api/orders`,
      {
        headers: { 'Content-Type': 'application/json' },  // No Authorization header
        data: OrderFactory.create(),
      }
    );

    expect(response.status()).toBe(401);
  });

  // ────────────────────────────────────────────────────────────────────────────
  // GET /api/orders/:id — Get order
  // ────────────────────────────────────────────────────────────────────────────

  test('GET /api/orders/:id — should retrieve a created order @smoke @api', async () => {
    allure.feature('Order API');
    allure.story('Get Order');
    allure.severity('blocker');
    allure.owner('team-orders-backend');

    // Setup: create an order first
    const payload = OrderFactory.create();
    const createResponse = await orderApiClient.createOrder(payload);
    expect(createResponse.status).toBe(201);
    const orderId = createResponse.body.orderId;

    try {
      // Act
      const getResponse = await orderApiClient.getOrder(orderId);

      // Assert
      expect(getResponse.status).toBe(200);
      expect(getResponse.body.orderId).toBe(orderId);
      expect(getResponse.body.supplier).toBe(payload.supplier);
      expect(getResponse.body.status).toBe('PENDING');
      orderApiClient.assertOrderSchema(getResponse.body);
      orderApiClient.assertResponseTime(getResponse.responseTime, 1000);
    } finally {
      // Always clean up regardless of test result
      await orderApiClient.deleteOrder(orderId).catch(() => {});
    }
  });

  test('GET /api/orders/:id — should return 404 for non-existent order @api @regression', async () => {
    allure.feature('Order API');
    allure.story('Not Found Handling');
    allure.severity('normal');
    allure.owner('team-orders-backend');

    const response = await orderApiClient.getOrder('ORD-DOES-NOT-EXIST-99999');

    expect(response.status).toBe(404);
    expect(response.body).toHaveProperty('error');
    expect(response.body.error).toContain('not found');
  });

  // ────────────────────────────────────────────────────────────────────────────
  // PATCH /api/orders/:id/status — Update status
  // ────────────────────────────────────────────────────────────────────────────

  test('PATCH /api/orders/:id/status — should approve an order @api @regression', async () => {
    allure.feature('Order API');
    allure.story('Status Transitions');
    allure.severity('critical');
    allure.owner('team-orders-backend');

    const payload = OrderFactory.create();
    const createResponse = await orderApiClient.createOrder(payload);
    const orderId = createResponse.body.orderId;

    try {
      const updateResponse = await orderApiClient.updateOrderStatus(orderId, 'APPROVED');

      expect(updateResponse.status).toBe(200);
      expect(updateResponse.body.status).toBe('APPROVED');
      expect(updateResponse.body.updatedAt).toBeTruthy();
    } finally {
      await orderApiClient.deleteOrder(orderId).catch(() => {});
    }
  });

  test('PATCH /api/orders/:id/status — should reject invalid status transition @api @regression', async () => {
    allure.feature('Order API');
    allure.story('Invalid Status Transitions');
    allure.severity('critical');
    allure.owner('team-orders-backend');
    allure.description(
      'Business rule: a DELIVERED order cannot transition back to PENDING. ' +
      'This catches backend state machine regressions.'
    );

    const payload = OrderFactory.create();
    const createResponse = await orderApiClient.createOrder(payload);
    const orderId = createResponse.body.orderId;

    try {
      // First: approve the order
      await orderApiClient.updateOrderStatus(orderId, 'APPROVED');

      // Now try an invalid backward transition: APPROVED → PENDING
      const invalidTransition = await orderApiClient.updateOrderStatus(orderId, 'PENDING');
      expect(invalidTransition.status).toBe(422);  // Unprocessable Entity
      expect(invalidTransition.body.error).toContain('Invalid status transition');
    } finally {
      await orderApiClient.deleteOrder(orderId).catch(() => {});
    }
  });

  // ────────────────────────────────────────────────────────────────────────────
  // GET /api/orders — List with filters
  // ────────────────────────────────────────────────────────────────────────────

  test('GET /api/orders — should filter orders by status @api @regression', async () => {
    allure.feature('Order API');
    allure.story('Order Listing and Filtering');
    allure.severity('normal');
    allure.owner('team-orders-backend');

    const listResponse = await orderApiClient.listOrders({ status: 'PENDING', limit: 10 });

    expect(listResponse.status).toBe(200);
    expect(listResponse.body).toHaveProperty('orders');
    expect(listResponse.body).toHaveProperty('total');
    expect(Array.isArray(listResponse.body.orders)).toBe(true);

    // Every returned order must match the filter
    for (const order of listResponse.body.orders) {
      expect(order.status).toBe('PENDING');
    }
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Inventory availability check
  // ────────────────────────────────────────────────────────────────────────────

  test('POST /api/inventory/availability — should confirm fulfillable order @api @smoke', async ({ request }) => {
    allure.feature('Inventory API');
    allure.story('Availability Check');
    allure.severity('critical');
    allure.owner('team-inventory-backend');

    const response = await request.post(
      `${process.env.API_BASE_URL || 'http://localhost:4000'}/api/inventory/availability`,
      {
        headers: {
          'Authorization': 'Bearer test-bearer-token',
          'Content-Type': 'application/json',
        },
        data: {
          sku: 'SKU-MEDSUPPLY-001',
          requestedQuantity: 10,
        },
      }
    );

    const body = await response.json();

    expect(response.status()).toBe(200);
    expect(body).toHaveProperty('canFulfill');
    expect(body).toHaveProperty('available');
    expect(typeof body.canFulfill).toBe('boolean');
  });
});
