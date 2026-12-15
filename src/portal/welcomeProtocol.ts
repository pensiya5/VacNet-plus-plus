export const WELCOME_CHANNEL = 'vacnet-welcome';

export type WelcomeCommand =
  | { type: 'get-status' }
  | { type: 'dismiss' };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseWelcomeRequest(input: unknown): WelcomeCommand | null {
  if (!isObject(input) || input.channel !== WELCOME_CHANNEL) return null;
  if (input.type === 'get-status' || input.type === 'dismiss') {
    return { type: input.type };
  }
  return null;
}
