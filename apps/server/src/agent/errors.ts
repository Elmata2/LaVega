/* The error's name, for a log line — never its message.
 *
 * A failure logged as `{error: kindOf(error)}` says what KIND of thing broke
 * (TimeoutError, UnreadableAgentDataError) without the message, which can carry
 * a user id, a phone number or an amount. Anything that is not an `Error` has no
 * trustworthy name, so it reports as "UnknownError". */
export const kindOf = (error: unknown): string =>
  error instanceof Error ? error.name : "UnknownError";
