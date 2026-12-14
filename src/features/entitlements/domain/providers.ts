/**
 * Contracts of the store adapters that will run on the Moni server (not implemented: no network, no SDK
 * here). Each store stays behind its own interface; the state machine only sees verified snapshots.
 * Rules to confirm are listed in docs/DROITS_ABONNEMENT.md § 4.
 */
import type { StoreEvent, SubscriptionSnapshot } from './types';

/** Proof sent by the app. Untrusted: only an adapter may turn it into a verified snapshot. */
export interface ClientPurchaseProof {
  store: 'apple' | 'google' | 'web';
  /** Apple signed transaction (JWS), Google purchase token, Web order or checkout id. */
  proof: string;
}

interface StoreAdapter {
  /** Verifies a proof from the app with the store (signature and server API), then reads the state. */
  verifyProof(proof: ClientPurchaseProof, now: number): Promise<SubscriptionSnapshot | null>;
  /**
   * Authenticates a store notification (signature, origin), then re-reads the subscription from the API.
   * Returns null for an invalid or foreign notification.
   */
  handleNotification(body: string, now: number): Promise<StoreEvent | null>;
  /** Reads the current state, for the daily reconciliation. */
  fetchSnapshot(externalId: string, now: number): Promise<SubscriptionSnapshot | null>;
}

export interface AppleAdapter extends StoreAdapter {
  readonly store: 'apple';
  /** App Store Server API "Set App Account Token": attach a purchase made outside the app. */
  setAppAccountToken(originalTransactionId: string, billingRef: string): Promise<void>;
  /** Notification history, to catch up on missed notifications. */
  missedEvents(since: number, now: number): Promise<StoreEvent[]>;
}

export interface GooglePlayAdapter extends StoreAdapter {
  readonly store: 'google';
  /** Acknowledge an initial purchase (within 3 days, otherwise Google refunds it). */
  acknowledge(purchaseToken: string): Promise<void>;
  /** Voided Purchases API (30 days back): refunds, chargebacks, revocations. */
  voidedSince(since: number, now: number): Promise<StoreEvent[]>;
}

export interface WebBillingAdapter extends StoreAdapter {
  readonly store: 'web';
  /** Cancel at the end of the period (account deletion, § 6.8). */
  cancel(subscriptionId: string): Promise<void>;
}
