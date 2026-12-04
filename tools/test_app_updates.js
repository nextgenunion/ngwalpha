'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

const buttons = {};
const document = { getElementById(id) { return buttons[id] ||= { setAttribute() {} }; } };
const scope = 'https://example.test/ngwalpha/';
const registrations = { scope };
const client = { id: 'first', type: 'window', url: scope };
let windows = [client];
let activationRequests = 0;
let reloads = 0;
const serviceWorker = new EventTarget();
serviceWorker.controller = { state: 'activated' };
serviceWorker.getRegistration = async () => registrations;
const navigator = { onLine: true, serviceWorker };

const workerHandlers = {};
const self = {
  location: new URL('service-worker.js', scope),
  addEventListener: (name, handler) => { workerHandlers[name] = handler; },
  clients: { matchAll: async () => windows },
  skipWaiting: async () => { activationRequests++; },
};
vm.runInNewContext(read('service-worker.js'), { self, URL, importScripts() {} });

const context = vm.createContext({
  t: key => key, navigator, document, setTimeout, clearTimeout, MessageChannel, URL,
  window: { isSecureContext: true, location: { href: scope, reload: () => { reloads++; } } },
  console: { warn() {} },
});
vm.runInContext(read('js/app-updates.js'), context);

const readyWorker = new EventTarget();
readyWorker.state = 'installing';
readyWorker.postMessage = (data, ports) => {
  workerHandlers.message({
    data, ports, source: client,
    waitUntil(pending) { pending.catch(error => { throw error; }); },
  });
};

const status = () => buttons['app-update-status'].textContent;
const restart = () => buttons['restart-app-update'];
const nextTick = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  registrations.update = async () => {};
  await context.checkForAppUpdate();
  assert.equal(status(), 'appUpdateCurrent');
  assert.equal(restart().hidden, true);
  assert.equal(reloads, 0);

  navigator.onLine = false;
  await context.checkForAppUpdate();
  assert.equal(status(), 'appUpdateOffline');
  navigator.onLine = true;

  registrations.update = async () => { registrations.installing = readyWorker; };
  const installing = context.checkForAppUpdate();
  await nextTick();
  assert.equal(status(), 'appUpdateChecking');
  assert.equal(restart().hidden, true);
  assert.equal(activationRequests, 0);

  registrations.waiting = readyWorker;
  registrations.installing = null;
  readyWorker.state = 'installed';
  readyWorker.dispatchEvent(new Event('statechange'));
  await installing;
  assert.equal(status(), 'appUpdateReady');
  assert.equal(restart().hidden, false);
  assert.equal(reloads, 0);

  windows.push({ id: 'second', type: 'window', url: scope });
  await context.restartAppToUpdate();
  assert.equal(status(), 'appUpdateCloseWindows');
  assert.equal(activationRequests, 0);
  assert.equal(reloads, 0);

  windows = [client, { id: 'stable', type: 'window', url: 'https://example.test/ngworship/' }];
  const restarting = context.restartAppToUpdate();
  await nextTick();
  assert.equal(activationRequests, 1);
  assert.equal(reloads, 0, 'Navigation must wait for the new controller');
  serviceWorker.dispatchEvent(new Event('controllerchange'));
  assert.equal(reloads, 0, 'An unrelated controller change must not reload');
  serviceWorker.controller = readyWorker;
  serviceWorker.dispatchEvent(new Event('controllerchange'));
  await restarting;
  assert.equal(reloads, 1);

  console.log('Manual update waits for installation and controller handoff, and protects other app windows.');
})().catch(error => { console.error(error); process.exitCode = 1; });
