/** Expected authentication failure. Messages are safe to show: they never carry user input. */
export class AuthError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/** The password was right but the second factor was not: the page points at the code field. */
export class SecondFactorError extends AuthError {
  constructor(retryAfterSeconds?: number) {
    super('Invalid code', retryAfterSeconds);
    this.name = 'SecondFactorError';
  }
}
