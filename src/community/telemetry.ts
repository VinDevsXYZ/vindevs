import type { Express } from "express";
// Community performs no managed growth tracking. These optional telemetry hooks
// deliberately collect nothing and never claim a managed operation succeeded.
export type GrowthFeatureKey = string;
export type GrowthEventTypeKey = string;
export const recordGrowthEvent = async (_input: object) => null;
export const recordFirstMeaningfulAction = async (_input: object) => null;
export const recordAuthEvent = async (_input: object) => null;
export const installVinGrowthMiddleware = (_app: Express) => {};
export const startVinGrowthScheduler = (_intervalMs?: number) => {};
export const startDigitalFootprintScheduler = () => {};
export const scheduleBehaviorBackfill = (_reason?: string) => {};
