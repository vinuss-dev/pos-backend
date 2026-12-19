import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  ChargeRequest,
  ChargeResult,
  PaymentOutcome,
  PaymentProvider,
} from './payment-provider.interface';

@Injectable()
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'MOCK';

  constructor(private readonly config: ConfigService) {}

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    const delayMs = Number(this.config.get('PAYMENT_MOCK_DELAY_MS', 0));
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    const envDefault =
      this.config.get<string>('PAYMENT_MOCK_OUTCOME', 'SUCCESS') === 'FAILED'
        ? PaymentOutcome.FAILED
        : PaymentOutcome.SUCCESS;

    const status = request.simulate ?? envDefault;

    return {
      status,
      providerReference: `mock_${randomUUID()}`,
      failureReason: status === PaymentOutcome.FAILED ? 'Simulated payment failure' : undefined,
    };
  }
}