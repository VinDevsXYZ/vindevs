import type { Timeout } from "long-timeout";

export const scheduledBans = new Map<string, Timeout>();
