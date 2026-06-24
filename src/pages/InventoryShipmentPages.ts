/**
 * InventoryPage.ts — Page Object Model
 *
 * Covers inventory availability checks and warehouse stock management.
 */

import { Page, Locator, expect } from '@playwright/test';

export class InventoryPage {
  readonly page: Page;

  readonly searchInput: Locator;
  readonly skuFilterInput: Locator;
  readonly warehouseFilter: Locator;
  readonly availabilityTable: Locator;
  readonly inventoryRows: Locator;
  readonly lowStockBadge: Locator;
  readonly outOfStockBadge: Locator;
  readonly refreshButton: Locator;
  readonly exportButton: Locator;
  readonly totalAvailableLabel: Locator;
  readonly reservedQuantityLabel: Locator;
  readonly loadingSpinner: Locator;

  constructor(page: Page) {
    this.page = page;
    this.searchInput         = page.locator('[data-testid="inventory-search"]');
    this.skuFilterInput      = page.locator('[data-testid="sku-filter"]');
    this.warehouseFilter     = page.locator('[data-testid="warehouse-filter"]');
    this.availabilityTable   = page.locator('[data-testid="inventory-table"]');
    this.inventoryRows       = page.locator('[data-testid="inventory-row"]');
    this.lowStockBadge       = page.locator('[data-testid="low-stock-badge"]');
    this.outOfStockBadge     = page.locator('[data-testid="out-of-stock-badge"]');
    this.refreshButton       = page.locator('[data-testid="refresh-inventory-btn"]');
    this.exportButton        = page.locator('[data-testid="export-inventory-btn"]');
    this.totalAvailableLabel = page.locator('[data-testid="total-available"]');
    this.reservedQuantityLabel = page.locator('[data-testid="reserved-quantity"]');
    this.loadingSpinner      = page.locator('[data-testid="inventory-loading"]');
  }

  async navigate(): Promise<void> {
    await this.page.goto('/inventory');
    await this.availabilityTable.waitFor({ state: 'visible' });
  }

  async searchBySku(sku: string): Promise<void> {
    await this.skuFilterInput.fill(sku);
    await this.skuFilterInput.press('Enter');
    // Wait for table to re-render with filtered results
    await this.loadingSpinner.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
    await this.page.waitForResponse(
      (res) => res.url().includes('/api/inventory') && res.status() === 200
    );
  }

  async filterByWarehouse(warehouse: string): Promise<void> {
    await this.warehouseFilter.selectOption(warehouse);
    await this.loadingSpinner.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
  }

  async getAvailableQuantityForSku(sku: string): Promise<number> {
    const cell = this.page.locator(
      `[data-testid="inventory-row"][data-sku="${sku}"] [data-testid="available-qty"]`
    );
    const text = await cell.textContent();
    return parseInt(text || '0', 10);
  }

  // ─── Assertions ───────────────────────────────────────────────────────────

  async expectInventoryAvailable(sku: string, minQuantity: number): Promise<void> {
    const qty = await this.getAvailableQuantityForSku(sku);
    expect(qty).toBeGreaterThanOrEqual(minQuantity);
  }

  async expectLowStockAlert(sku: string): Promise<void> {
    const row = this.page.locator(`[data-testid="inventory-row"][data-sku="${sku}"]`);
    await expect(row.locator('[data-testid="low-stock-badge"]')).toBeVisible();
  }

  async expectSkuVisible(sku: string): Promise<void> {
    await expect(
      this.page.locator(`[data-testid="inventory-row"][data-sku="${sku}"]`)
    ).toBeVisible();
  }

  async expectRowCount(count: number): Promise<void> {
    await expect(this.inventoryRows).toHaveCount(count);
  }
}


/**
 * ShipmentPage.ts — Page Object Model
 *
 * Covers pharmacy distribution and shipment tracking workflows.
 */

export class ShipmentPage {
  readonly page: Page;

  readonly trackingSearchInput: Locator;
  readonly shipmentTable: Locator;
  readonly shipmentRows: Locator;
  readonly shipmentStatusBadge: Locator;
  readonly carrierLabel: Locator;
  readonly estimatedDeliveryLabel: Locator;
  readonly shipmentDetailPanel: Locator;
  readonly trackingTimelineSteps: Locator;
  readonly currentLocationLabel: Locator;
  readonly distributionCenterLabel: Locator;
  readonly pharmacyRecipientLabel: Locator;
  readonly temperatureMonitorBadge: Locator;

  constructor(page: Page) {
    this.page = page;
    this.trackingSearchInput     = page.locator('[data-testid="tracking-search"]');
    this.shipmentTable           = page.locator('[data-testid="shipments-table"]');
    this.shipmentRows            = page.locator('[data-testid="shipment-row"]');
    this.shipmentStatusBadge     = page.locator('[data-testid="shipment-status"]');
    this.carrierLabel            = page.locator('[data-testid="carrier-name"]');
    this.estimatedDeliveryLabel  = page.locator('[data-testid="estimated-delivery"]');
    this.shipmentDetailPanel     = page.locator('[data-testid="shipment-detail-panel"]');
    this.trackingTimelineSteps   = page.locator('[data-testid="tracking-step"]');
    this.currentLocationLabel    = page.locator('[data-testid="current-location"]');
    this.distributionCenterLabel = page.locator('[data-testid="distribution-center"]');
    this.pharmacyRecipientLabel  = page.locator('[data-testid="pharmacy-recipient"]');
    this.temperatureMonitorBadge = page.locator('[data-testid="temp-monitor-badge"]');
  }

  async navigate(): Promise<void> {
    await this.page.goto('/shipments');
    await this.shipmentTable.waitFor({ state: 'visible' });
  }

  async searchByTrackingNumber(trackingNumber: string): Promise<void> {
    await this.trackingSearchInput.fill(trackingNumber);
    await this.trackingSearchInput.press('Enter');
    await this.shipmentDetailPanel.waitFor({ state: 'visible', timeout: 10_000 });
  }

  async openShipmentByOrderId(orderId: string): Promise<void> {
    await this.page.locator(
      `[data-testid="shipment-row"][data-order-id="${orderId}"]`
    ).click();
    await this.shipmentDetailPanel.waitFor({ state: 'visible' });
  }

  async getTrackingStepCount(): Promise<number> {
    return await this.trackingTimelineSteps.count();
  }

  // ─── Assertions ───────────────────────────────────────────────────────────

  async expectShipmentStatus(
    status: 'PROCESSING' | 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED'
  ): Promise<void> {
    await expect(this.shipmentStatusBadge).toHaveText(status);
  }

  async expectCarrier(carrier: string): Promise<void> {
    await expect(this.carrierLabel).toContainText(carrier);
  }

  async expectTemperatureControlled(): Promise<void> {
    await expect(this.temperatureMonitorBadge).toBeVisible();
    await expect(this.temperatureMonitorBadge).toContainText('Cold Chain');
  }

  async expectDeliveredToPharmacy(pharmacyName: string): Promise<void> {
    await expect(this.shipmentStatusBadge).toHaveText('DELIVERED');
    await expect(this.pharmacyRecipientLabel).toContainText(pharmacyName);
  }
}
