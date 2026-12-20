import { z } from 'zod';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function input<T>(schema: z.ZodType<T>, body: unknown, reason = 'Invalid request fields'): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(400, reason);
  return parsed.data;
}
