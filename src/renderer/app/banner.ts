import { bannerFor, type Banner } from "../state.js";

export function bannerFrom(error: { code: string; message: string; retryable: boolean }): Banner {
  return bannerFor(error.code, error.message, error.retryable);
}
