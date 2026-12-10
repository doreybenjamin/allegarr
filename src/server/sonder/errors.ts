export type SonderErrorCode =
  | 'NOT_CONFIGURED'
  | 'UNKNOWN_NETWORK'
  | 'UNKNOWN_TITLE'
  | 'ALREADY_PRESENT'
  | 'ADD_FAILED'
  | 'NOT_FOUND'
  | 'RELEASE_GONE'
  | 'ALREADY_GRABBED'
  | 'HAS_DOWNLOAD'
  | 'NO_CONNECTOR'
  | 'TMDB'
  | 'EMPTY_SELECTION'
  | 'TOO_MANY'
  | 'NOT_RETRYABLE'
  | 'ALREADY_FOLLOWED'
  | 'NOT_ONGOING'
  | 'FOLLOW_FAILED'
  | 'BUSY';

/** An expected Sonder failure. The message is French and safe to show: no key, no URL, no response body. */
export class SonderError extends Error {
  constructor(
    readonly code: SonderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SonderError';
  }
}
