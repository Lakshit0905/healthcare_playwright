/**
 * order.db.spec.ts — Database validation tests
 *
 * These tests validate that what the API returns matches what's in the database.
 * This is a critical QA layer for healthcare systems where data integrity is a
 * compliance requirement (HIPAA, SOC 2, GxP).
 *
 * Example: the API says an order was APPROVED — the DB must also show APPROVED,
 * an audit log must exist, and the total_amount must match quantity × unit_price.
 *
 * Tags: @db @regression
 */

import { test, expect } from '@playwright/test';
import * as allure from 'allure-playwright';
import { DbClient } from '../../database/dbClient';
import { OrderApiClient } from '../../api/orderApiClient';
import { OrderFactory } from '../../data/testDataFactory';

test.describe('Database Validation — Orders @db @regression', () => {

  let dbClient: DbClient;
  let apiClient: OrderApiClient;
  const createdOrderIds: string[] = [];

  test.beforeAll(async () => {
    dbClient = new DbClient({
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '5432'),
      database: process.env.DB_NAME || 'healthcare_qa',
      user: process.env.DB_USER || 'qauser',
      password: process.env.DB_PASSWORD || 'qapassword',
    });
    await dbClient.connect();
  });

  test.afterAll(async () => {
    // Clean up test orders
    for (const id of createdOrderIds) {
      await dbClient.query('DELETE FROM orders WHERE order_id = $1', [id]).catch(() => {});
    }
    await dbClient.disconnect();
  });

  // ────────────────────────────────────────────────────────────────────────────
  // API response vs DB record comparison
  // ────────────────────────────────────────────────────────────────────────────

  test('API create order response should match the database record @db', async ({ request }) => {
    allure.feature('Data Integrity');
    allure.story('Order Persistence Validation');
    allure.severity('critical');
    allure.owner('team-qa-data');
    allure.description(
      'Creates an order via the API and then queries the database directly to ' +
      'verify that every field was persisted correctly. Catches write-through bugs.'
    );

    apiClient = new OrderApiClient(request, process.env.API_BASE_URL || 'http://localhost:4000');
    const payload = OrderFactory.create({ quantity: 150, unitPrice: 10.00 });

    // Step 1: Create via API
    const apiResponse = await apiClient.createOrder(payload);
    expect(apiResponse.status).toBe(201);

    const orderId = apiResponse.body.orderId;
    createdOrderIds.push(orderId);

    // Step 2: Read from database
    const dbRecord = await dbClient.getOrderById(orderId);

    // Step 3: Compare API response to DB record
    expect(dbRecord).not.toBeNull();
    expect(dbRecord!.order_id).toBe(orderId);
    expect(dbRecord!.supplier).toBe(payload.supplier);
    expect(dbRecord!.item_code).toBe(payload.itemCode);
    expect(Number(dbRecord!.quantity)).toBe(payload.quantity);
    expect(Number(dbRecord!.unit_price)).toBeCloseTo(payload.unitPrice, 2);
    expect(Number(dbRecord!.total_amount)).toBeCloseTo(payload.quantity * payload.unitPrice, 2);
    expect(dbRecord!.status).toBe('PENDING');
    expect(dbRecord!.warehouse_code).toBe(payload.warehouse);

    // Verify computed total matches
    const expectedTotal = payload.quantity * payload.unitPrice;
    expect(Number(apiResponse.body.totalAmount)).toBeCloseTo(expectedTotal, 2);
    expect(Number(dbRecord!.total_amount)).toBeCloseTo(expectedTotal, 2);
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Status transition DB validation
  // ────────────────────────────────────────────────────────────────────────────

  test('Order approval should update status in DB and create audit log @db', async ({ request }) => {
    allure.feature('Data Integrity');
    allure.story('Audit Log Validation');
    allure.severity('critical');
    allure.owner('team-qa-data');

    apiClient = new OrderApiClient(request, process.env.API_BASE_URL || 'http://localhost:4000');
    const payload = OrderFactory.create();

    // Create order
    const createRes = await apiClient.createOrder(payload);
    const orderId = createRes.body.orderId;
    createdOrderIds.push(orderId);

    // Approve order
    const approveRes = await apiClient.updateOrderStatus(orderId, 'APPROVED');
    expect(approveRes.status).toBe(200);

    // Verify DB reflects the status change
    const dbRecord = await dbClient.getOrderById(orderId);
    expect(dbRecord!.status).toBe('APPROVED');
    expect(dbRecord!.approved_by).toBeTruthy();
    expect(dbRecord!.updated_at.getTime()).toBeGreaterThan(dbRecord!.created_at.getTime());

    // Verify audit log was written
    const auditLogs = await dbClient.getAuditLogsForOrder(orderId);
    expect(auditLogs.length).toBeGreaterThanOrEqual(1);

    const approvalLog = auditLogs.find(log => log.action.includes('STATUS_CHANGED'));
    expect(approvalLog).toBeTruthy();
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Seeded data validation (tests environment baseline)
  // ────────────────────────────────────────────────────────────────────────────

  test('Seeded inventory should have expected baseline quantities @db @smoke', async () => {
    allure.feature('Data Integrity');
    allure.story('Seeded Data Baseline');
    allure.severity('normal');
    allure.owner('team-qa-data');
    allure.description(
      'Validates the seeded supply chain test data that provides a reliable ' +
      'baseline for sprint testing. This test catches environment resets that ' +
      'forget to re-seed data — which was the cause of false failures.'
    );

    const gloves = await dbClient.getInventoryBySku('SKU-MEDSUPPLY-001');
    expect(gloves).not.toBeNull();
    expect(Number(gloves!.quantity_on_hand)).toBeGreaterThan(0);

    const lowStockMeds = await dbClient.getLowStockItems('WH-PHARMA-01');
    // Metformin HCl is seeded with 45 units, reorder at 100 → should appear in low stock
    const metformin = lowStockMeds.find(i => i.sku === 'SKU-PHARMA-001');
    expect(metformin).toBeTruthy();
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Inventory calculation validation
  // ────────────────────────────────────────────────────────────────────────────

  test('quantity_available should equal quantity_on_hand minus quantity_reserved @db', async () => {
    allure.feature('Data Integrity');
    allure.story('Inventory Calculation');
    allure.severity('normal');
    allure.owner('team-qa-data');

    const items = await dbClient.query<{
      sku: string;
      quantity_on_hand: number;
      quantity_reserved: number;
      quantity_available: number;
    }>('SELECT sku, quantity_on_hand, quantity_reserved, quantity_available FROM inventory LIMIT 10');

    for (const item of items) {
      const expectedAvailable = Number(item.quantity_on_hand) - Number(item.quantity_reserved);
      expect(Number(item.quantity_available)).toBe(expectedAvailable);
    }
  });
});
