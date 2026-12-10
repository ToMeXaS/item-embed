import type { SetMessage } from './params';

export type InboundMessage =
  | SetMessage
  | { type: 'mcr:resetView' }
  | { type: 'mcr:scene'; pack: string; name: string | null }
  | { type: 'mcr:screenshot'; id?: string; size?: number };

export type OutboundMessage =
  | { type: 'mcr:ready' }
  | { type: 'mcr:loaded'; item: string; resolvedModels: string[]; warnings: { code: string; message: string }[] }
  | { type: 'mcr:error'; code: string; message: string }
  | { type: 'mcr:screenshot'; id?: string; dataUrl: string };

const INBOUND = new Set(['mcr:set', 'mcr:resetView', 'mcr:screenshot', 'mcr:scene']);

export function isInbound(data: unknown): data is InboundMessage {
  return typeof data === 'object' && data !== null && INBOUND.has((data as { type?: string }).type ?? '');
}

/** Messages carry no secrets, so '*' is fine and lets any site embed the viewer. */
export function post(msg: OutboundMessage): void {
  window.parent.postMessage(msg, '*');
}
