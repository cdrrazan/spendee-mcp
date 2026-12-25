/** Errors that are meant for the user. Any other error is a bug or a system failure. */

/** An error whose message is safe and useful to show to the user as is. */
export class SpendeeError extends Error {
  override name = 'SpendeeError';
}

/** Missing, wrong or expired credentials. */
export class AuthError extends SpendeeError {
  override name = 'AuthError';
}
