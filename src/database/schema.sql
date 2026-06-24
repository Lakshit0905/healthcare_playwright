-- schema.sql
-- Healthcare Supply Chain QA Database Schema
-- Run: psql -U qauser -d healthcare_qa -f schema.sql

-- ────────────────────────────────────────────────────────────────────────────
-- ORDERS table
-- ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
    order_id        VARCHAR(50) PRIMARY KEY,
    status          VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'SHIPPED', 'DELIVERED')),
    supplier        VARCHAR(100) NOT NULL,
    item_code       VARCHAR(50) NOT NULL,
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    unit_price      DECIMAL(10,2) NOT NULL CHECK (unit_price > 0),
    total_amount    DECIMAL(12,2) NOT NULL,
    warehouse_code  VARCHAR(20) NOT NULL,
    priority        VARCHAR(10) NOT NULL DEFAULT 'NORMAL'
                    CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
    notes           TEXT,
    created_by      VARCHAR(100),
    approved_by     VARCHAR(100),
    rejection_reason TEXT,
    created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_supplier ON orders(supplier);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

-- ────────────────────────────────────────────────────────────────────────────
-- ORDER_ITEMS table (line items within an order)
-- ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS order_items (
    id              SERIAL PRIMARY KEY,
    order_id        VARCHAR(50) NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
    item_code       VARCHAR(50) NOT NULL,
    description     VARCHAR(255),
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    unit_price      DECIMAL(10,2) NOT NULL,
    line_total      DECIMAL(12,2) NOT NULL,
    ndc             VARCHAR(20),        -- National Drug Code (pharmacy items)
    lot_number      VARCHAR(50),
    expiry_date     DATE
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);

-- ────────────────────────────────────────────────────────────────────────────
-- INVENTORY table
-- ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS inventory (
    sku                 VARCHAR(50) PRIMARY KEY,
    product_name        VARCHAR(255) NOT NULL,
    warehouse_code      VARCHAR(20) NOT NULL,
    quantity_on_hand    INTEGER NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
    quantity_reserved   INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
    quantity_available  INTEGER GENERATED ALWAYS AS (quantity_on_hand - quantity_reserved) STORED,
    reorder_level       INTEGER NOT NULL DEFAULT 50,
    unit_of_measure     VARCHAR(20) NOT NULL DEFAULT 'EACH',
    category            VARCHAR(50),
    last_updated        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_warehouse ON inventory(warehouse_code);
CREATE INDEX IF NOT EXISTS idx_inventory_low_stock ON inventory(quantity_on_hand, reorder_level);

-- ────────────────────────────────────────────────────────────────────────────
-- SHIPMENTS table
-- ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS shipments (
    shipment_id             VARCHAR(50) PRIMARY KEY,
    order_id                VARCHAR(50) REFERENCES orders(order_id),
    tracking_number         VARCHAR(100) UNIQUE,
    carrier                 VARCHAR(100) NOT NULL,
    status                  VARCHAR(30) NOT NULL DEFAULT 'PROCESSING'
                            CHECK (status IN ('PROCESSING', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED')),
    pharmacy_id             VARCHAR(50),
    temperature_controlled  BOOLEAN NOT NULL DEFAULT FALSE,
    current_location        VARCHAR(255),
    estimated_delivery      TIMESTAMP WITH TIME ZONE,
    actual_delivery         TIMESTAMP WITH TIME ZONE,
    created_at              TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipments_order_id ON shipments(order_id);
CREATE INDEX IF NOT EXISTS idx_shipments_status ON shipments(status);

-- ────────────────────────────────────────────────────────────────────────────
-- AUDIT_LOGS table
-- ────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_logs (
    id              BIGSERIAL PRIMARY KEY,
    action          VARCHAR(100) NOT NULL,
    entity_type     VARCHAR(50) NOT NULL,
    entity_id       VARCHAR(100) NOT NULL,
    user_id         VARCHAR(100),
    old_value       JSONB,
    new_value       JSONB,
    ip_address      INET,
    user_agent      TEXT,
    created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);

-- ────────────────────────────────────────────────────────────────────────────
-- Trigger: auto-update updated_at on orders
-- ────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_orders_updated_at
    BEFORE UPDATE ON orders
    FOR EACH ROW
    EXECUTE PROCEDURE update_updated_at_column();

-- ────────────────────────────────────────────────────────────────────────────
-- SEED DATA — realistic healthcare supply chain test data
-- ────────────────────────────────────────────────────────────────────────────

INSERT INTO inventory (sku, product_name, warehouse_code, quantity_on_hand,
    quantity_reserved, reorder_level, unit_of_measure, category)
VALUES
    ('SKU-MEDSUPPLY-001', 'Surgical Gloves Nitrile L',    'WH-EAST-01', 5000, 200,  500, 'BOX',    'PPE'),
    ('SKU-MEDSUPPLY-002', 'Surgical Masks Level 3',        'WH-EAST-01', 8000, 500,  800, 'BOX',    'PPE'),
    ('SKU-PHARMA-001',    'Metformin HCl 500mg',           'WH-PHARMA-01', 45,  10,  100, 'BOTTLE', 'MEDICATION'),
    ('SKU-PHARMA-002',    'Lisinopril 10mg',                'WH-PHARMA-01', 200, 20,   50, 'BOTTLE', 'MEDICATION'),
    ('SKU-EQUIP-001',     'IV Infusion Set 15 drops/mL',   'WH-WEST-01', 1200, 100, 200, 'EACH',   'EQUIPMENT'),
    ('SKU-EQUIP-002',     'Blood Pressure Cuff Adult',      'WH-WEST-01',  300,  50,  100, 'EACH',   'EQUIPMENT'),
    ('SKU-WOUND-001',     'Sterile Gauze Pads 4x4',        'WH-EAST-01', 10000, 1000, 2000, 'PACK', 'WOUND_CARE'),
    ('SKU-DIAG-001',      'Glucose Test Strips 50ct',       'WH-PHARMA-01', 3000, 200, 500, 'BOX',  'DIAGNOSTICS')
ON CONFLICT (sku) DO NOTHING;

INSERT INTO orders (order_id, status, supplier, item_code, quantity, unit_price,
    total_amount, warehouse_code, priority, notes, created_by)
VALUES
    ('ORD-SEED-001', 'APPROVED', 'MedSupply Corp',  'SKU-MEDSUPPLY-001', 500, 12.50, 6250.00, 'WH-EAST-01',  'HIGH',   'Q1 restock',      'seed@cardinal.local'),
    ('ORD-SEED-002', 'PENDING',  'PharmaCo Inc',     'SKU-PHARMA-001',    200, 45.00, 9000.00, 'WH-PHARMA-01','URGENT', 'Low stock alert', 'seed@cardinal.local'),
    ('ORD-SEED-003', 'SHIPPED',  'MedEquip Ltd',     'SKU-EQUIP-001',     100, 8.75,   875.00, 'WH-WEST-01',  'NORMAL', 'Routine restock', 'seed@cardinal.local'),
    ('ORD-SEED-004', 'DELIVERED','WoundCare Direct', 'SKU-WOUND-001',    1000,  5.00,  5000.00, 'WH-EAST-01',  'LOW',    'Annual contract',  'seed@cardinal.local'),
    ('ORD-SEED-005', 'REJECTED', 'MedSupply Corp',   'SKU-DIAG-001',       50, 22.00,  1100.00, 'WH-PHARMA-01','NORMAL', 'Duplicate order', 'seed@cardinal.local')
ON CONFLICT (order_id) DO NOTHING;

INSERT INTO audit_logs (action, entity_type, entity_id, user_id)
VALUES
    ('ORDER_CREATED',        'ORDER', 'ORD-SEED-001', 'user-seed'),
    ('ORDER_STATUS_CHANGED', 'ORDER', 'ORD-SEED-001', 'user-seed'),
    ('ORDER_CREATED',        'ORDER', 'ORD-SEED-002', 'user-seed')
ON CONFLICT DO NOTHING;
