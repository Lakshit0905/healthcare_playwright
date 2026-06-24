/**
 * dbClient.ts — TypeScript database utility for SQL validation
 *
 * WHY database validation in QA automation?
 * API responses can lie (cached, mocked, denormalized). The database is the
 * source of truth. Validating that what the API returns matches what's in the
 * DB catches:
 * - Data not being persisted (write-through cache bugs)
 * - Stale reads after updates
 * - Audit log gaps
 * - Foreign key violations
 *
 * This is what "validated API responses against database values" means.
 */

import { Pool, PoolClient, QueryResult } from 'pg';

export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

// ─── DB Row Types ─────────────────────────────────────────────────────────────

export interface OrderRow {
  order_id: string;
  status: string;
  supplier: string;
  item_code: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
  warehouse_code: string;
  priority: string;
  notes: string;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  approved_by: string | null;
}

export interface InventoryRow {
  sku: string;
  product_name: string;
  warehouse_code: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  quantity_available: number;
  reorder_level: number;
  unit_of_measure: string;
  last_updated: Date;
}

export interface AuditLogRow {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string;
  user_id: string;
  old_value: object | null;
  new_value: object | null;
  created_at: Date;
}

// ─── DB Client ────────────────────────────────────────────────────────────────

export class DbClient {
  private pool: Pool;
  private client: PoolClient | null = null;

  constructor(config: DbConfig) {
    this.pool = new Pool({
      host: config.host,
      port: config.port,
      database: config.database,
      user: config.user,
      password: config.password,
      max: 5,           // Max connections in pool
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  async connect(): Promise<void> {
    this.client = await this.pool.connect();
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      this.client.release();
      this.client = null;
    }
    await this.pool.end();
  }

  async query<T = any>(sql: string, params?: any[]): Promise<T[]> {
    const result: QueryResult<T> = await this.pool.query(sql, params);
    return result.rows;
  }

  // ─── Order queries ─────────────────────────────────────────────────────────

  async getOrderById(orderId: string): Promise<OrderRow | null> {
    const rows = await this.query<OrderRow>(
      'SELECT * FROM orders WHERE order_id = $1',
      [orderId]
    );
    return rows[0] || null;
  }

  async getOrdersByStatus(status: string): Promise<OrderRow[]> {
    return this.query<OrderRow>(
      'SELECT * FROM orders WHERE status = $1 ORDER BY created_at DESC',
      [status]
    );
  }

  async countOrdersBySupplier(supplier: string): Promise<number> {
    const rows = await this.query<{ count: string }>(
      'SELECT COUNT(*) FROM orders WHERE supplier = $1',
      [supplier]
    );
    return parseInt(rows[0].count, 10);
  }

  // ─── Inventory queries ─────────────────────────────────────────────────────

  async getInventoryBySku(sku: string): Promise<InventoryRow | null> {
    const rows = await this.query<InventoryRow>(
      'SELECT * FROM inventory WHERE sku = $1',
      [sku]
    );
    return rows[0] || null;
  }

  async getLowStockItems(warehouseCode?: string): Promise<InventoryRow[]> {
    const sql = warehouseCode
      ? 'SELECT * FROM inventory WHERE quantity_on_hand <= reorder_level AND warehouse_code = $1'
      : 'SELECT * FROM inventory WHERE quantity_on_hand <= reorder_level';
    return this.query<InventoryRow>(sql, warehouseCode ? [warehouseCode] : []);
  }

  // ─── Audit log queries ─────────────────────────────────────────────────────

  async getAuditLogsForOrder(orderId: string): Promise<AuditLogRow[]> {
    return this.query<AuditLogRow>(
      "SELECT * FROM audit_logs WHERE entity_type = 'ORDER' AND entity_id = $1 ORDER BY created_at ASC",
      [orderId]
    );
  }

  async getLastAuditAction(entityId: string): Promise<string | null> {
    const rows = await this.query<{ action: string }>(
      'SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY created_at DESC LIMIT 1',
      [entityId]
    );
    return rows[0]?.action || null;
  }

  // ─── Test data management ─────────────────────────────────────────────────

  async deleteTestOrders(pattern: string = 'ORD-QA-'): Promise<number> {
    const result = await this.pool.query(
      'DELETE FROM orders WHERE order_id LIKE $1 RETURNING order_id',
      [`${pattern}%`]
    );
    return result.rowCount || 0;
  }

  async seedInventoryItem(item: Partial<InventoryRow>): Promise<void> {
    await this.pool.query(
      `INSERT INTO inventory (sku, product_name, warehouse_code, quantity_on_hand,
        quantity_reserved, quantity_available, reorder_level, unit_of_measure)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (sku) DO UPDATE SET
         quantity_on_hand = EXCLUDED.quantity_on_hand,
         quantity_available = EXCLUDED.quantity_available`,
      [
        item.sku,
        item.product_name,
        item.warehouse_code,
        item.quantity_on_hand,
        item.quantity_reserved || 0,
        item.quantity_available || item.quantity_on_hand,
        item.reorder_level || 50,
        item.unit_of_measure || 'EACH',
      ]
    );
  }

  // ─── Transaction support ──────────────────────────────────────────────────

  async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
