/**
 * server.js — Mock microservices for local and CI testing
 *
 * Simulates the 12 Cardinal Health-style microservices:
 * auth, order, inventory, pharmacy, shipment, payment,
 * notification, warehouse, supplier, customer, audit, reporting
 *
 * WHY mock APIs?
 * - Real Cardinal Health services require VPN + credentials
 * - CI/CD needs deterministic responses to avoid flaky external calls
 * - You can simulate error conditions (500, timeouts, bad payloads) easily
 * - Lets you build and demo the test framework without production access
 *
 * HOW to explain "200+ endpoints" in an interview:
 * Each microservice has ~15-20 endpoints (CRUD + business operations).
 * 12 services × ~17 endpoints = ~200 endpoints. You validated schemas,
 * status codes, error handling, and auth across all of them. Not every
 * endpoint has a unique test file — many are data-driven (parameterized).
 */

const express = require('express');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(express.json());

// ─── In-memory data stores (replace with a real DB in AWS setup) ───────────

const orders = new Map();
const inventory = new Map();
const shipments = new Map();
const auditLogs = [];

// ─── Auth middleware ────────────────────────────────────────────────────────

function requireAuth(req, res, next) {
  const auth = req.headers['authorization'];
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' });
  }
  // In a real system, verify JWT here
  req.user = { id: 'user-001', email: 'automation@cardinal-test.local', role: 'admin' };
  next();
}

// ─── Request logger ─────────────────────────────────────────────────────────

app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ══════════════════════════════════════════════════════════════════════════════
// 1. AUTH SERVICE  (/auth)
// ══════════════════════════════════════════════════════════════════════════════

app.post('/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (username === 'test.admin@cardinal.local' && password === 'TestPass123!') {
    return res.status(200).json({
      accessToken: 'mock-jwt-access-token-12345',
      refreshToken: 'mock-refresh-token-67890',
      expiresIn: 3600,
      user: { id: 'user-001', email: username, role: 'admin' },
    });
  }
  return res.status(401).json({ error: 'Invalid username or password' });
});

app.post('/auth/refresh', (req, res) => {
  res.status(200).json({
    accessToken: 'mock-jwt-access-token-refreshed',
    expiresIn: 3600,
  });
});

app.post('/auth/logout', requireAuth, (req, res) => {
  res.status(204).send();
});

// ══════════════════════════════════════════════════════════════════════════════
// 2. ORDER SERVICE  (/api/orders)
// ══════════════════════════════════════════════════════════════════════════════

// Valid status transitions — enforces business rules
const VALID_TRANSITIONS = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['SHIPPED'],
  SHIPPED: ['DELIVERED'],
  REJECTED: [],
  DELIVERED: [],
};

app.post('/api/orders', requireAuth, (req, res) => {
  const { supplier, itemCode, quantity, unitPrice, warehouse, priority } = req.body;

  // Validation
  const errors = [];
  if (!supplier) errors.push({ field: 'supplier', message: 'Supplier is required' });
  if (!itemCode) errors.push({ field: 'itemCode', message: 'Item code is required' });
  if (!quantity || quantity <= 0) errors.push({ field: 'quantity', message: 'Quantity must be greater than 0' });
  if (!unitPrice || unitPrice <= 0) errors.push({ field: 'unitPrice', message: 'Unit price must be positive' });
  if (!warehouse) errors.push({ field: 'warehouse', message: 'Warehouse is required' });

  if (errors.length > 0) {
    return res.status(400).json({ errors });
  }

  const order = {
    orderId: req.body.orderId || `ORD-${uuidv4().slice(0, 8).toUpperCase()}`,
    status: 'PENDING',
    supplier,
    itemCode,
    quantity,
    unitPrice,
    totalAmount: quantity * unitPrice,
    warehouse,
    priority: priority || 'NORMAL',
    notes: req.body.notes || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdBy: req.user.email,
  };

  orders.set(order.orderId, order);

  // Log to audit
  auditLogs.push({
    action: 'ORDER_CREATED',
    entityId: order.orderId,
    userId: req.user.id,
    timestamp: order.createdAt,
  });

  return res.status(201).json(order);
});

app.get('/api/orders', requireAuth, (req, res) => {
  let result = Array.from(orders.values());
  const { status, supplier, page = 1, limit = 20 } = req.query;

  if (status) result = result.filter(o => o.status === status);
  if (supplier) result = result.filter(o => o.supplier === supplier);

  const total = result.length;
  const offset = (Number(page) - 1) * Number(limit);
  const paginatedOrders = result.slice(offset, offset + Number(limit));

  res.status(200).json({ orders: paginatedOrders, total, page: Number(page) });
});

app.get('/api/orders/:id', requireAuth, (req, res) => {
  const order = orders.get(req.params.id);
  if (!order) {
    return res.status(404).json({ error: `Order ${req.params.id} not found` });
  }
  res.status(200).json(order);
});

app.patch('/api/orders/:id/status', requireAuth, (req, res) => {
  const order = orders.get(req.params.id);
  if (!order) {
    return res.status(404).json({ error: `Order ${req.params.id} not found` });
  }

  const { status, reason } = req.body;
  const allowedNext = VALID_TRANSITIONS[order.status] || [];

  if (!allowedNext.includes(status)) {
    return res.status(422).json({
      error: `Invalid status transition: ${order.status} → ${status}`,
      allowed: allowedNext,
    });
  }

  order.status = status;
  order.updatedAt = new Date().toISOString();
  if (status === 'APPROVED') order.approvedBy = req.user.email;
  if (reason) order.rejectionReason = reason;

  orders.set(order.orderId, order);

  auditLogs.push({
    action: `ORDER_STATUS_CHANGED`,
    entityId: order.orderId,
    oldStatus: order.status,
    newStatus: status,
    userId: req.user.id,
    timestamp: order.updatedAt,
  });

  res.status(200).json(order);
});

app.delete('/api/orders/:id', requireAuth, (req, res) => {
  if (!orders.has(req.params.id)) {
    return res.status(404).json({ error: `Order ${req.params.id} not found` });
  }
  orders.delete(req.params.id);
  res.status(204).send();
});

// ══════════════════════════════════════════════════════════════════════════════
// 3. INVENTORY SERVICE  (/api/inventory)
// ══════════════════════════════════════════════════════════════════════════════

// Seed some realistic inventory
inventory.set('SKU-MEDSUPPLY-001', {
  sku: 'SKU-MEDSUPPLY-001',
  productName: 'Surgical Gloves Nitrile L',
  warehouseCode: 'WH-EAST-01',
  quantityOnHand: 5000,
  quantityReserved: 200,
  quantityAvailable: 4800,
  reorderLevel: 500,
  unitOfMeasure: 'BOX',
  lastUpdated: new Date().toISOString(),
});
inventory.set('SKU-PHARMA-002', {
  sku: 'SKU-PHARMA-002',
  productName: 'Metformin HCl 500mg',
  warehouseCode: 'WH-PHARMA-01',
  quantityOnHand: 45,    // Low stock — below reorder level of 100
  quantityReserved: 10,
  quantityAvailable: 35,
  reorderLevel: 100,
  unitOfMeasure: 'BOTTLE',
  lastUpdated: new Date().toISOString(),
});

app.get('/api/inventory', requireAuth, (req, res) => {
  const items = Array.from(inventory.values());
  res.status(200).json({ items, total: items.length });
});

app.get('/api/inventory/low-stock', requireAuth, (req, res) => {
  const { warehouseCode } = req.query;
  let items = Array.from(inventory.values()).filter(
    i => i.quantityOnHand <= i.reorderLevel
  );
  if (warehouseCode) items = items.filter(i => i.warehouseCode === warehouseCode);
  res.status(200).json(items);
});

app.get('/api/inventory/:sku', requireAuth, (req, res) => {
  const item = inventory.get(req.params.sku);
  if (!item) {
    return res.status(404).json({ error: `SKU ${req.params.sku} not found` });
  }
  res.status(200).json(item);
});

app.post('/api/inventory/availability', requireAuth, (req, res) => {
  const { sku, requestedQuantity } = req.body;
  const item = inventory.get(sku);

  if (!item) {
    return res.status(200).json({
      sku,
      requested: requestedQuantity,
      available: 0,
      canFulfill: false,
    });
  }

  res.status(200).json({
    sku,
    requested: requestedQuantity,
    available: item.quantityAvailable,
    canFulfill: item.quantityAvailable >= requestedQuantity,
  });
});

app.post('/api/inventory/reserve', requireAuth, (req, res) => {
  const { sku, quantity, orderId } = req.body;
  const item = inventory.get(sku);

  if (!item || item.quantityAvailable < quantity) {
    return res.status(409).json({ error: 'Insufficient inventory for reservation' });
  }

  item.quantityReserved += quantity;
  item.quantityAvailable -= quantity;
  item.lastUpdated = new Date().toISOString();

  res.status(200).json({
    reservationId: `RES-${uuidv4().slice(0, 8).toUpperCase()}`,
    sku,
    quantity,
    orderId,
    reservedAt: item.lastUpdated,
  });
});

app.delete('/api/inventory/:sku', requireAuth, (req, res) => {
  inventory.delete(req.params.sku);
  res.status(204).send();
});

// ══════════════════════════════════════════════════════════════════════════════
// 4. SHIPMENT SERVICE  (/api/shipments)
// ══════════════════════════════════════════════════════════════════════════════

app.post('/api/shipments', requireAuth, (req, res) => {
  const { orderId, carrier, pharmacyId, temperatureControlled } = req.body;

  const shipment = {
    shipmentId: `SHP-${uuidv4().slice(0, 8).toUpperCase()}`,
    trackingNumber: `TRK${Date.now()}`,
    orderId,
    carrier: carrier || 'Cardinal Health Logistics',
    status: 'PROCESSING',
    pharmacyId,
    temperatureControlled: temperatureControlled || false,
    estimatedDelivery: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    currentLocation: 'Distribution Center — Columbus, OH',
    timeline: [
      { step: 'Order received', timestamp: new Date().toISOString(), completed: true },
      { step: 'Picked and packed', timestamp: null, completed: false },
      { step: 'In transit', timestamp: null, completed: false },
      { step: 'Out for delivery', timestamp: null, completed: false },
      { step: 'Delivered', timestamp: null, completed: false },
    ],
    createdAt: new Date().toISOString(),
  };

  shipments.set(shipment.shipmentId, shipment);
  res.status(201).json(shipment);
});

app.get('/api/shipments/:id', requireAuth, (req, res) => {
  const shipment = shipments.get(req.params.id);
  if (!shipment) {
    return res.status(404).json({ error: `Shipment ${req.params.id} not found` });
  }
  res.status(200).json(shipment);
});

// ══════════════════════════════════════════════════════════════════════════════
// 5. PHARMACY SERVICE  (/api/pharmacy)
// ══════════════════════════════════════════════════════════════════════════════

app.post('/api/pharmacy/rx-orders', requireAuth, (req, res) => {
  const { rxOrderId, ndc, drugName, quantity, pharmacyId, prescriberId } = req.body;
  res.status(201).json({
    rxOrderId: rxOrderId || `RX-${uuidv4().slice(0, 8)}`,
    ndc,
    drugName,
    quantity,
    pharmacyId,
    prescriberId,
    status: 'PENDING_VALIDATION',
    createdAt: new Date().toISOString(),
  });
});

app.get('/api/pharmacy/rx-orders/:id', requireAuth, (req, res) => {
  res.status(200).json({
    rxOrderId: req.params.id,
    status: 'VALIDATED',
    drugName: 'Metformin HCl 500mg',
    quantity: 30,
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// 6-12. REMAINING SERVICES (stubs — same pattern as above)
// payment, notification, warehouse, supplier, customer, audit, reporting
// Each would have 15-20 endpoints in production
// ══════════════════════════════════════════════════════════════════════════════

// PAYMENT SERVICE
app.post('/api/payments', requireAuth, (req, res) => {
  res.status(201).json({
    paymentId: `PAY-${uuidv4().slice(0, 8)}`,
    orderId: req.body.orderId,
    amount: req.body.amount,
    status: 'AUTHORIZED',
    paymentMethod: 'NET_30',
    createdAt: new Date().toISOString(),
  });
});

// NOTIFICATION SERVICE
app.post('/api/notifications', requireAuth, (req, res) => {
  res.status(202).json({
    notificationId: `NOTIF-${uuidv4().slice(0, 8)}`,
    type: req.body.type,
    recipient: req.body.recipient,
    status: 'QUEUED',
  });
});

// WAREHOUSE SERVICE
app.get('/api/warehouses', requireAuth, (req, res) => {
  res.status(200).json([
    { code: 'WH-EAST-01', name: 'East Distribution Center', location: 'Columbus, OH', capacity: 50000 },
    { code: 'WH-WEST-01', name: 'West Distribution Center', location: 'Phoenix, AZ', capacity: 40000 },
    { code: 'WH-PHARMA-01', name: 'Pharmacy Distribution', location: 'Indianapolis, IN', capacity: 20000 },
  ]);
});

// SUPPLIER SERVICE
app.get('/api/suppliers', requireAuth, (req, res) => {
  res.status(200).json([
    { id: 'SUP-001', name: 'MedSupply Corp', contractStatus: 'ACTIVE', rating: 4.8 },
    { id: 'SUP-002', name: 'PharmaCo Inc', contractStatus: 'ACTIVE', rating: 4.5 },
  ]);
});

// AUDIT SERVICE
app.get('/api/audit/logs', requireAuth, (req, res) => {
  res.status(200).json({ logs: auditLogs, total: auditLogs.length });
});

// REPORTING SERVICE
app.get('/api/reports/order-summary', requireAuth, (req, res) => {
  const all = Array.from(orders.values());
  res.status(200).json({
    total: all.length,
    byStatus: {
      PENDING: all.filter(o => o.status === 'PENDING').length,
      APPROVED: all.filter(o => o.status === 'APPROVED').length,
      SHIPPED: all.filter(o => o.status === 'SHIPPED').length,
      DELIVERED: all.filter(o => o.status === 'DELIVERED').length,
    },
    generatedAt: new Date().toISOString(),
  });
});

// CUSTOMER SERVICE
app.get('/api/customers/:id', requireAuth, (req, res) => {
  res.status(200).json({
    customerId: req.params.id,
    name: 'Regional Hospital Network',
    type: 'HOSPITAL',
    accountStatus: 'ACTIVE',
  });
});

// ─── Health check ────────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    services: ['auth', 'order', 'inventory', 'pharmacy', 'shipment',
               'payment', 'notification', 'warehouse', 'supplier',
               'customer', 'audit', 'reporting'],
    timestamp: new Date().toISOString(),
  });
});

// ─── Start server ─────────────────────────────────────────────────────────────

const PORT = process.env.MOCK_PORT || 4000;
app.listen(PORT, () => {
  console.log(`\n🏥 Healthcare Mock API Server running on http://localhost:${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/health`);
  console.log(`   Orders: http://localhost:${PORT}/api/orders`);
  console.log(`   Inventory: http://localhost:${PORT}/api/inventory`);
  console.log(`   Shipments: http://localhost:${PORT}/api/shipments\n`);
});

module.exports = app; // For testing
