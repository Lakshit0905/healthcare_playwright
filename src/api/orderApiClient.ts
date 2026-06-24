/**
 * orderApiClient.ts
 *
 * Reusable API client built on Playwright's APIRequestContext.
 *
 * WHY wrap the request API?
 * - Centralizes auth header injection (Bearer token)
 * - Adds JSON schema validation on every response
 * - Provides typed response objects
 * - Enables response time assertions
 * - Single place to update the base URL
 *
 * Tests import this client, not raw `request.get()` calls.
 */

import { APIRequestContext, APIResponse, expect } from '@playwright/test';

// ─── Response wrapper ──────────────────────────────────────────────────────────

export interface ApiResponse<T = any> {
  status: number;
  body: T;
  headers: Record<string, string>;
  responseTime: number;
}

// ─── Order types ───────────────────────────────────────────────────────────────

export interface CreateOrderPayload {
  orderId: string;
  supplier: string;
  itemCode: string;
  quantity: number;
  unitPrice: number;
  warehouse: string;
  priority: string;
  notes?: string;
}

export interface OrderResponse {
  orderId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SHIPPED' | 'DELIVERED';
  supplier: string;
  itemCode: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  warehouse: string;
  priority: string;
  createdAt: string;
  updatedAt: string;
  approvedBy?: string;
  notes?: string;
}

// ─── Order API Client ─────────────────────────────────────────────────────────

export class OrderApiClient {
  private request: APIRequestContext;
  private baseUrl: string;
  private authToken: string;

  constructor(request: APIRequestContext, baseUrl: string) {
    this.request = request;
    this.baseUrl = baseUrl;
    this.authToken = process.env.API_AUTH_TOKEN || 'test-bearer-token';
  }

  /**
   * Common headers — injected into every request.
   * In CI these come from environment secrets.
   */
  private get headers() {
    return {
      'Authorization': `Bearer ${this.authToken}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'x-correlation-id': `playwright-${Date.now()}`,
    };
  }

  /**
   * Wraps an APIResponse into a typed ApiResponse with response time.
   */
  private async wrap<T>(
    responsePromise: Promise<APIResponse>,
    startTime: number
  ): Promise<ApiResponse<T>> {
    const response = await responsePromise;
    const responseTime = Date.now() - startTime;
    let body: T;

    try {
      body = await response.json();
    } catch {
      body = (await response.text()) as any;
    }

    return {
      status: response.status(),
      body,
      headers: response.headers() as Record<string, string>,
      responseTime,
    };
  }

  // ─── CRUD operations ──────────────────────────────────────────────────────

  async createOrder(payload: CreateOrderPayload): Promise<ApiResponse<OrderResponse>> {
    const start = Date.now();
    return this.wrap<OrderResponse>(
      this.request.post(`${this.baseUrl}/api/orders`, {
        headers: this.headers,
        data: payload,
      }),
      start
    );
  }

  async getOrder(orderId: string): Promise<ApiResponse<OrderResponse>> {
    const start = Date.now();
    return this.wrap<OrderResponse>(
      this.request.get(`${this.baseUrl}/api/orders/${orderId}`, {
        headers: this.headers,
      }),
      start
    );
  }

  async updateOrderStatus(
    orderId: string,
    status: string,
    reason?: string
  ): Promise<ApiResponse<OrderResponse>> {
    const start = Date.now();
    return this.wrap<OrderResponse>(
      this.request.patch(`${this.baseUrl}/api/orders/${orderId}/status`, {
        headers: this.headers,
        data: { status, reason },
      }),
      start
    );
  }

  async listOrders(params?: {
    status?: string;
    supplier?: string;
    page?: number;
    limit?: number;
  }): Promise<ApiResponse<{ orders: OrderResponse[]; total: number; page: number }>> {
    const start = Date.now();
    return this.wrap(
      this.request.get(`${this.baseUrl}/api/orders`, {
        headers: this.headers,
        params: params as any,
      }),
      start
    );
  }

  async deleteOrder(orderId: string): Promise<ApiResponse<void>> {
    const start = Date.now();
    return this.wrap<void>(
      this.request.delete(`${this.baseUrl}/api/orders/${orderId}`, {
        headers: this.headers,
      }),
      start
    );
  }

  async deleteInventory(sku: string): Promise<void> {
    // Called by the cleanup fixture
    await this.request.delete(`${this.baseUrl}/api/inventory/${sku}`, {
      headers: this.headers,
    });
  }

  // ─── Schema validation helpers ────────────────────────────────────────────

  /**
   * Asserts that an order response body has all required fields.
   * Call after any create/get to catch missing fields early.
   */
  assertOrderSchema(body: OrderResponse): void {
    expect(body).toHaveProperty('orderId');
    expect(body).toHaveProperty('status');
    expect(body).toHaveProperty('supplier');
    expect(body).toHaveProperty('itemCode');
    expect(body).toHaveProperty('quantity');
    expect(body).toHaveProperty('unitPrice');
    expect(body).toHaveProperty('totalAmount');
    expect(body).toHaveProperty('createdAt');
    expect(typeof body.orderId).toBe('string');
    expect(typeof body.quantity).toBe('number');
    expect(typeof body.totalAmount).toBe('number');
    expect(['PENDING', 'APPROVED', 'REJECTED', 'SHIPPED', 'DELIVERED']).toContain(body.status);
  }

  assertResponseTime(responseTime: number, maxMs: number = 2000): void {
    expect(responseTime).toBeLessThan(maxMs);
  }
}
