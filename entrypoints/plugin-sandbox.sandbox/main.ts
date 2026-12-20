import { PLUGIN_STATE_EVENTS } from '../../src/portal/plugins/pluginTypes';
import { connectSandbox } from '../../src/portal/plugins/sandboxRuntime';

let sandbox: ReturnType<typeof connectSandbox> | undefined;
window.addEventListener('error', event => {
  sandbox?.fail(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', event => {
  sandbox?.fail(event.reason);
});

window.addEventListener('pagehide', () => {
  sandbox?.close();
});

window.addEventListener('message', (event) => {
  if (sandbox) return;
  if (event.source !== window.parent) return;
  if (event.data?.type === 'vacnet-sandbox-init' && event.ports[0]) {
    sandbox = connectSandbox(event.ports[0], PLUGIN_STATE_EVENTS);
  }
});
