declare module "sns-validator" {
  class MessageValidator {
    constructor(hostPattern?: RegExp, encoding?: string);
    validate(
      message: Record<string, unknown>,
      callback: (err: Error | null, message?: unknown) => void,
    ): void;
  }
  export default MessageValidator;
}
