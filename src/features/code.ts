export type CodeRequest = { project: string; path?: string; changes?: boolean; chat?: boolean; diff?: boolean; back?: boolean };

export const CODE_EVENT = "jharoka-code";
let pending: CodeRequest | null = null;

export function openCode(request: CodeRequest) {
  pending = request;
  window.dispatchEvent(new CustomEvent(CODE_EVENT, { detail: request }));
}

export function takeCode() {
  const request = pending;
  pending = null;
  return request;
}
