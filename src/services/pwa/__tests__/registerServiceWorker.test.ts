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
  update: jest.Mock;
  /** The tab becomes visible again. */
  showTab: () => void;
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
  const documentListeners: Record<string, Handler[]> = {};
  g.document = {
    readyState: 'complete',
    visibilityState: 'visible',
    addEventListener: (type: string, handler: Handler) =>
      (documentListeners[type] ??= []).push(handler),
  };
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
    update: registration.update,
    showTab: () => documentListeners.visibilitychange?.forEach(h => h()),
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

  it('looks for a new version when coming back to the tab at most once a day', async () => {
    const start = Date.UTC(2026, 11, 15, 9);
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const { module, update, showTab } = setup({ controller: true });
      module.registerServiceWorker();
      await flush();
      showTab();
      now.mockReturnValue(start + 60 * 60 * 1000);
      showTab();
      expect(update).not.toHaveBeenCalled();
      now.mockReturnValue(start + module.UPDATE_CHECK_MS);
      showTab();
      showTab();
      expect(update).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });
});
