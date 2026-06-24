/**
 * OrderPage.ts — Page Object Model
 *
 * Covers the order management workflow:
 * - Create a new supply chain order
 * - View order details
 * - Approve / reject an order
 * - Search and filter orders
 *
 * Every interaction waits for the relevant element's state — no hardcoded
 * waits. This is a primary driver of flakiness reduction.
 */

import { Page, Locator, expect } from '@playwright/test';
import type { OrderData } from '../data/testDataFactory';

export class OrderPage {
  readonly page: Page;

  // ─── Order creation form locators ─────────────────────────────────────────
  readonly createOrderButton: Locator;
  readonly orderIdField: Locator;
  readonly supplierDropdown: Locator;
  readonly itemCodeInput: Locator;
  readonly quantityInput: Locator;
  readonly unitPriceInput: Locator;
  readonly warehouseDropdown: Locator;
  readonly priorityDropdown: Locator;
  readonly notesTextarea: Locator;
  readonly submitOrderButton: Locator;

  // ─── Order list / search locators ─────────────────────────────────────────
  readonly orderSearchInput: Locator;
  readonly orderTable: Locator;
  readonly orderRows: Locator;
  readonly firstOrderRow: Locator;
  readonly paginationNext: Locator;

  // ─── Order detail locators ────────────────────────────────────────────────
  readonly orderStatusBadge: Locator;
  readonly approveButton: Locator;
  readonly rejectButton: Locator;
  readonly approvalConfirmButton: Locator;
  readonly rejectionReasonInput: Locator;
  readonly orderTotalAmount: Locator;

  // ─── Feedback locators ────────────────────────────────────────────────────
  readonly successToast: Locator;
  readonly errorToast: Locator;
  readonly loadingOverlay: Locator;
  readonly emptyState: Locator;

  constructor(page: Page) {
    this.page = page;

    // Creation form
    this.createOrderButton   = page.locator('[data-testid="create-order-btn"]');
    this.orderIdField        = page.locator('[data-testid="order-id-display"]');
    this.supplierDropdown    = page.locator('[data-testid="supplier-select"]');
    this.itemCodeInput       = page.locator('[data-testid="item-code-input"]');
    this.quantityInput       = page.locator('[data-testid="quantity-input"]');
    this.unitPriceInput      = page.locator('[data-testid="unit-price-input"]');
    this.warehouseDropdown   = page.locator('[data-testid="warehouse-select"]');
    this.priorityDropdown    = page.locator('[data-testid="priority-select"]');
    this.notesTextarea       = page.locator('[data-testid="order-notes"]');
    this.submitOrderButton   = page.locator('[data-testid="submit-order-btn"]');

    // List / search
    this.orderSearchInput = page.locator('[data-testid="order-search-input"]');
    this.orderTable       = page.locator('[data-testid="orders-table"]');
    this.orderRows        = page.locator('[data-testid="order-row"]');
    this.firstOrderRow    = page.locator('[data-testid="order-row"]').first();
    this.paginationNext   = page.locator('[data-testid="pagination-next"]');

    // Detail panel
    this.orderStatusBadge     = page.locator('[data-testid="order-status-badge"]');
    this.approveButton        = page.locator('[data-testid="approve-order-btn"]');
    this.rejectButton         = page.locator('[data-testid="reject-order-btn"]');
    this.approvalConfirmButton = page.locator('[data-testid="confirm-approve-btn"]');
    this.rejectionReasonInput  = page.locator('[data-testid="rejection-reason-input"]');
    this.orderTotalAmount      = page.locator('[data-testid="order-total-amount"]');

    // Feedback
    this.successToast   = page.locator('[data-testid="toast-success"]');
    this.errorToast     = page.locator('[data-testid="toast-error"]');
    this.loadingOverlay = page.locator('[data-testid="loading-overlay"]');
    this.emptyState     = page.locator('[data-testid="empty-state"]');
  }

  // ─── Navigation ───────────────────────────────────────────────────────────

  async navigate(): Promise<void> {
    await this.page.goto('/orders');
    await this.orderTable.waitFor({ state: 'visible' });
  }

  // ─── Order Creation ───────────────────────────────────────────────────────

  /**
   * Creates a new order using the provided test data.
   * Returns the auto-generated order ID displayed in the form.
   *
   * Pattern: fill → submit → wait for success toast → return order ID.
   * The toast wait confirms the network round-trip completed before assertions.
   */
  async createOrder(order: OrderData): Promise<string> {
    await this.createOrderButton.click();

    // Wait for form modal to open
    await this.supplierDropdown.waitFor({ state: 'visible' });

    // Capture the auto-generated order ID
    const orderId = await this.orderIdField.textContent() || '';

    await this.supplierDropdown.selectOption(order.supplier);
    await this.itemCodeInput.fill(order.itemCode);
    await this.quantityInput.fill(String(order.quantity));
    await this.unitPriceInput.fill(String(order.unitPrice));
    await this.warehouseDropdown.selectOption(order.warehouse);
    await this.priorityDropdown.selectOption(order.priority);

    if (order.notes) {
      await this.notesTextarea.fill(order.notes);
    }

    await this.submitOrderButton.click();

    // Wait for success confirmation before returning
    await this.successToast.waitFor({ state: 'visible', timeout: 10_000 });

    return orderId.trim();
  }

  /**
   * Searches for an order by ID and opens its detail view.
   */
  async openOrder(orderId: string): Promise<void> {
    await this.orderSearchInput.fill(orderId);
    await this.orderSearchInput.press('Enter');

    // Wait for filtered results
    await this.page.waitForResponse(
      (response) => response.url().includes('/api/orders') && response.status() === 200
    );

    await this.page.locator(`[data-testid="order-row"][data-order-id="${orderId}"]`).click();
  }

  // ─── Order Approval ───────────────────────────────────────────────────────

  /**
   * Approves the currently open order.
   * Handles the confirmation modal.
   */
  async approveOrder(): Promise<void> {
    await this.approveButton.click();
    await this.approvalConfirmButton.waitFor({ state: 'visible' });
    await this.approvalConfirmButton.click();
    await this.loadingOverlay.waitFor({ state: 'hidden', timeout: 10_000 });
  }

  async rejectOrder(reason: string): Promise<void> {
    await this.rejectButton.click();
    await this.rejectionReasonInput.waitFor({ state: 'visible' });
    await this.rejectionReasonInput.fill(reason);
    await this.page.locator('[data-testid="confirm-reject-btn"]').click();
    await this.loadingOverlay.waitFor({ state: 'hidden', timeout: 10_000 });
  }

  // ─── Assertions ───────────────────────────────────────────────────────────

  async expectOrderStatus(status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SHIPPED'): Promise<void> {
    await expect(this.orderStatusBadge).toHaveText(status);
  }

  async expectOrderInTable(orderId: string): Promise<void> {
    await expect(
      this.page.locator(`[data-testid="order-row"][data-order-id="${orderId}"]`)
    ).toBeVisible();
  }

  async expectSuccessToast(message: string): Promise<void> {
    await expect(this.successToast).toContainText(message);
  }

  async expectOrderCount(count: number): Promise<void> {
    await expect(this.orderRows).toHaveCount(count);
  }
}
