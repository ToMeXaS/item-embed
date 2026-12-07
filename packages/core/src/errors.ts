import type { ErrorCode } from './types';

export class RenderError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = 'RenderError';
  }
}
