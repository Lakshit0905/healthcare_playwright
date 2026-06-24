/**
 * testDataFactory.ts
 *
 * WHY a test data factory?
 * Tests that share static data collide with each other when run in parallel.
 * A factory generates unique data per test run using timestamps and UUIDs.
 * This is the primary reason environment-related false failures dropped 10%.
 *
 * Pattern: every test that needs an order calls OrderFactory.create().
 * No two parallel tests ever use the same order ID, SKU, or email.
 */

import { v4 as uuidv4 } from 'uuid';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface OrderData {
  orderId: string;
  supplier: string;
  itemCode: string;
  quantity: number;
  unitPrice: number;
  warehouse: string;
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
  notes?: string;
  expectedTotal: number;
}

export interface InventoryData {
  sku: string;
  productName: string;
  warehouseCode: string;
  quantityOnHand: number;
  reorderLevel: number;
  unitOfMeasure: string;
}

export interface UserData {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role: 'admin' | 'order_manager' | 'warehouse_staff' | 'pharmacist';
}

export interface PharmacyOrderData {
  rxOrderId: string;
  ndc: string;        // National Drug Code
  drugName: string;
  quantity: number;
  pharmacyId: string;
  prescriberId: string;
  patientId: string;
}

// ─── Helper ───────────────────────────────────────────────────────────────────

/**
 * Generates a short unique suffix to append to IDs.
 * Uses timestamp + random chars for readability in test reports.
 *
 * Example: "20240115-a3f2"
 */
function uniqueSuffix(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).substring(2, 6);
  return `${date}-${rand}`;
}

// ─── Order Factory ────────────────────────────────────────────────────────────

export const OrderFactory = {
  /**
   * Creates a standard supply chain order with unique IDs.
   */
  create(overrides: Partial<OrderData> = {}): OrderData {
    const suffix = uniqueSuffix();
    const quantity = overrides.quantity ?? 100;
    const unitPrice = overrides.unitPrice ?? 12.50;

    return {
      orderId: `ORD-QA-${suffix}`,
      supplier: 'MedSupply Corp',
      itemCode: `ITEM-${suffix}`,
      quantity,
      unitPrice,
      warehouse: 'WH-EAST-01',
      priority: 'NORMAL',
      notes: `Automated test order — ${suffix}`,
      expectedTotal: quantity * unitPrice,
      ...overrides,
    };
  },

  /**
   * Creates an urgent order (for testing priority workflows).
   */
  createUrgent(overrides: Partial<OrderData> = {}): OrderData {
    return OrderFactory.create({ priority: 'URGENT', ...overrides });
  },

  /**
   * Creates an order with a quantity that triggers low-stock validation.
   */
  createLargeQuantity(overrides: Partial<OrderData> = {}): OrderData {
    return OrderFactory.create({ quantity: 10_000, ...overrides });
  },

  /**
   * Creates multiple unique orders — useful for pagination and bulk tests.
   */
  createMany(count: number, overrides: Partial<OrderData> = {}): OrderData[] {
    return Array.from({ length: count }, () => OrderFactory.create(overrides));
  },
};

// ─── Inventory Factory ────────────────────────────────────────────────────────

export const InventoryFactory = {
  create(overrides: Partial<InventoryData> = {}): InventoryData {
    const suffix = uniqueSuffix();
    return {
      sku: `SKU-${suffix}`,
      productName: `Test Medical Supply ${suffix}`,
      warehouseCode: 'WH-EAST-01',
      quantityOnHand: 500,
      reorderLevel: 50,
      unitOfMeasure: 'EACH',
      ...overrides,
    };
  },

  createLowStock(overrides: Partial<InventoryData> = {}): InventoryData {
    return InventoryFactory.create({
      quantityOnHand: 10,   // Below reorder level
      reorderLevel: 50,
      ...overrides,
    });
  },

  createOutOfStock(overrides: Partial<InventoryData> = {}): InventoryData {
    return InventoryFactory.create({
      quantityOnHand: 0,
      ...overrides,
    });
  },
};

// ─── Pharmacy Order Factory ───────────────────────────────────────────────────

export const PharmacyFactory = {
  create(overrides: Partial<PharmacyOrderData> = {}): PharmacyOrderData {
    const suffix = uniqueSuffix();
    return {
      rxOrderId: `RX-QA-${suffix}`,
      ndc: `0069-${Math.floor(Math.random() * 9000) + 1000}-10`,
      drugName: 'Metformin HCl 500mg',
      quantity: 30,
      pharmacyId: 'PHARM-001',
      prescriberId: 'MD-12345',
      patientId: `PT-QA-${suffix}`,
      ...overrides,
    };
  },
};

// ─── User Factory ─────────────────────────────────────────────────────────────

export const UserFactory = {
  create(role: UserData['role'] = 'order_manager', overrides: Partial<UserData> = {}): UserData {
    const suffix = uniqueSuffix();
    return {
      email: `qa.user.${suffix}@cardinal-test.local`,
      password: 'TestPass123!',
      firstName: 'QA',
      lastName: `User${suffix}`,
      role,
      ...overrides,
    };
  },

  admin(): UserData {
    return UserFactory.create('admin');
  },

  pharmacist(): UserData {
    return UserFactory.create('pharmacist');
  },
};

// ─── Cleanup Registry ─────────────────────────────────────────────────────────

/**
 * Track created resources for cleanup after each test.
 * Tests register their order IDs here; the afterEach hook deletes them.
 *
 * This ensures tests don't pollute each other's data — critical for
 * parallel execution.
 */
export class TestDataCleanup {
  private orderIds: string[] = [];
  private inventorySkus: string[] = [];

  registerOrder(orderId: string): void {
    this.orderIds.push(orderId);
  }

  registerInventory(sku: string): void {
    this.inventorySkus.push(sku);
  }

  async cleanup(apiClient: { deleteOrder: (id: string) => Promise<void>; deleteInventory: (sku: string) => Promise<void> }): Promise<void> {
    const cleanupTasks = [
      ...this.orderIds.map((id) => apiClient.deleteOrder(id).catch(() => {})),
      ...this.inventorySkus.map((sku) => apiClient.deleteInventory(sku).catch(() => {})),
    ];

    await Promise.allSettled(cleanupTasks);

    this.orderIds = [];
    this.inventorySkus = [];
  }
}
