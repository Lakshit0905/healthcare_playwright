/**
 * inventoryApiClient.ts
 *
 * API client for the inventory-service microservice.
 * Validates availability checks, stock updates, and reservation endpoints.
 */

import { APIRequestContext } from '@playwright/test';
import { ApiResponse } from './orderApiClient';

export interface InventoryItem {
  sku: string;
  productName: string;
  warehouseCode: string;
  quantityOnHand: number;
  quantityReserved: number;
  quantityAvailable: number;
  reorderLevel: number;
  unitOfMeasure: string;
  lastUpdated: string;
}

export interface AvailabilityCheckResponse {
  sku: string;
  requested: number;
  available: number;
  canFulfill: boolean;
  alternativeSkus?: string[];
}

export class InventoryApiClient {
  private request: APIRequestContext;
  private baseUrl: string;

  constructor(request: APIRequestContext, baseUrl: string) {
    this.request = request;
    this.baseUrl = baseUrl;
  }

  private get headers() {
    return {
      'Authorization': `Bearer ${process.env.API_AUTH_TOKEN || 'test-bearer-token'}`,
      'Content-Type': 'application/json',
    };
  }

  async getInventoryItem(sku: string): Promise<ApiResponse<InventoryItem>> {
    const start = Date.now();
    const response = await this.request.get(`${this.baseUrl}/api/inventory/${sku}`, {
      headers: this.headers,
    });
    return {
      status: response.status(),
      body: await response.json(),
      headers: response.headers() as Record<string, string>,
      responseTime: Date.now() - start,
    };
  }

  async checkAvailability(
    sku: string,
    requestedQuantity: number
  ): Promise<ApiResponse<AvailabilityCheckResponse>> {
    const start = Date.now();
    const response = await this.request.post(`${this.baseUrl}/api/inventory/availability`, {
      headers: this.headers,
      data: { sku, requestedQuantity },
    });
    return {
      status: response.status(),
      body: await response.json(),
      headers: response.headers() as Record<string, string>,
      responseTime: Date.now() - start,
    };
  }

  async listLowStockItems(warehouseCode?: string): Promise<ApiResponse<InventoryItem[]>> {
    const start = Date.now();
    const response = await this.request.get(`${this.baseUrl}/api/inventory/low-stock`, {
      headers: this.headers,
      params: warehouseCode ? { warehouseCode } : undefined,
    });
    return {
      status: response.status(),
      body: await response.json(),
      headers: response.headers() as Record<string, string>,
      responseTime: Date.now() - start,
    };
  }

  async reserveInventory(sku: string, quantity: number, orderId: string): Promise<ApiResponse<any>> {
    const start = Date.now();
    const response = await this.request.post(`${this.baseUrl}/api/inventory/reserve`, {
      headers: this.headers,
      data: { sku, quantity, orderId },
    });
    return {
      status: response.status(),
      body: await response.json(),
      headers: response.headers() as Record<string, string>,
      responseTime: Date.now() - start,
    };
  }
}
