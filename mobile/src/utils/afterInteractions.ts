// Runs `task` once the JS thread is idle (React Native removed InteractionManager).
// The timeout caps the wait so a busy thread cannot hold the task back indefinitely.
const IDLE_TIMEOUT_MS = 250;

export function runAfterInteractions(task: () => void): { cancel: () => void } {
  const id = requestIdleCallback(() => task(), { timeout: IDLE_TIMEOUT_MS });
  return { cancel: () => cancelIdleCallback(id) };
}
