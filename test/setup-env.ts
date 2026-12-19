// Runs BEFORE the app is imported, so the app connects to the TEST database.
process.env.NODE_ENV = 'test';
process.env.DB_NAME = 'pos_test';
process.env.JWT_SECRET = 'test-secret';
process.env.PAYMENT_MOCK_OUTCOME = 'SUCCESS';
process.env.PAYMENT_MOCK_DELAY_MS = '0';