/**
 * Web update flow, with a fake service worker API: a new version waits, the app offers to reload, and the page
 * reloads once the new worker is in control (only when asked).
 */
type Handler = (event?: unknown) => void;

interface Fake {
  module: typeof import('../registerServiceWorker.web');
  waiting: { postMessage: jest.Mock };
  reload: jest.Mock;
  fire: (type: string) => void;
}

function setup(options: { controller: boolean }): Fake {
  const handlers: Record<string, Handler[]> = {};
  const on = (type: string, handler: Handler) => (handlers[type] ??= []).push(handler);
  const waiting = { postMessage: jest.fn() };
  const registration = {
    waiting,
    installing: null,
    addEventListener: jest.fn(),
    update: jest.fn(async () => undefined),
  };
  const reload = jest.fn();
  const g = globalThis as Record<string, unknown>;
  g.__DEV__ = false;
  g.document = { readyState: 'complete', visibilityState: 'visible', addEventListener: jest.fn() };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        controller: options.controller ? {} : null,
        addEventListener: on,
        register: jest.fn(async () => registration),
      },
    },
  });
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { reload } });
  let loaded: Fake['module'] | undefined;
  jest.isolateModules(() => {
    loaded = jest.requireActual<Fake['module']>('../registerServiceWorker.web');
  });
  return {
    module: loaded as Fake['module'],
    waiting,
    reload,
    fire: type => handlers[type]?.forEach(h => h()),
  };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('PWA update', () => {
  const g = globalThis as Record<string, unknown>;
  const dev = g.__DEV__;
  afterAll(() => {
    g.__DEV__ = dev;
    delete g.document;
  });

  it('offers the new version, then reloads after the switch it asked for', async () => {
    const { module, waiting, reload, fire } = setup({ controller: true });
    const listener = jest.fn();
    module.subscribeUpdate(listener);
    module.registerServiceWorker();
    await flush();
    expect(module.isUpdateAvailable()).toBe(true);
    expect(listener).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    module.applyUpdate();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    fire('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not offer anything at the first installation', async () => {
    const { module, fire, reload } = setup({ controller: false });
    module.registerServiceWorker();
    await flush();
    expect(module.isUpdateAvailable()).toBe(false);
    fire('controllerchange');
    expect(reload).not.toHaveBeenCalled();
  });

  it('a switch made from another tab only offers the reload here', async () => {
    const { module, fire, reload } = setup({ controller: true });
    module.registerServiceWorker();
    await flush();
    fire('controllerchange');
    expect(reload).not.toHaveBeenCalled();
    expect(module.isUpdateAvailable()).toBe(true);
    module.applyUpdate();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
