export enum PaymentOutcome {
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
}

export interface ChargeRequest {
  amount: number;          // minor units (paise)
  reference: string;       // stable id so a real gateway could deduplicate retries
  simulate?: PaymentOutcome; // only meaningful to the mock provider
}

export interface ChargeResult {
  status: PaymentOutcome;
  providerReference: string;
  failureReason?: string;
}

export interface PaymentProvider {
  readonly name: string;
  charge(request: ChargeRequest): Promise<ChargeResult>;
}

// Injection token: interfaces don't exist at runtime, so Nest needs a value to look up
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');