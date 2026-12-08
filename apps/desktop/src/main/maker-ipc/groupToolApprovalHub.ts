import type { InteractionDecision, InteractionRequest } from '@cindy/maker-core';
import type { GroupToolApprovalRelay } from './groupToolApprovalCore.js';

let relay: GroupToolApprovalRelay | null = null;
let decider: ((sessionId: string, requestId: string, decision: InteractionDecision) => boolean) | null = null;

export function attachGroupToolApprovalRelay(next: GroupToolApprovalRelay | null): () => void {
  relay = next;
  return () => { if (relay === next) relay = null; };
}

export function setGroupToolApprovalDecider(next: typeof decider): void {
  decider = next;
}

export function decideGroupToolApproval(sessionId: string, requestId: string, decision: InteractionDecision): boolean {
  return decider?.(sessionId, requestId, decision) ?? false;
}

export function noteGroupToolApprovalRequested(sessionId: string, request: InteractionRequest): void {
  relay?.requested(sessionId, request);
}

export function noteGroupToolApprovalSettled(sessionId: string, requestId: string, decision: InteractionDecision): void {
  void relay?.settled(sessionId, requestId, decision);
}
