import { describeError } from '../lib/errors.js';
import { runSync } from './sync.js';

const ALARM_NAME = 'instapaper-sync';
const PERIOD_MINUTES = 30;

function ensureAlarm() {
  browser.alarms.create(ALARM_NAME, { periodInMinutes: PERIOD_MINUTES });
}

export function setupOnboarding() {
  browser.runtime.onInstalled.addListener((details) => {
    ensureAlarm();
    if (details && details.reason === 'install') {
      browser.runtime.openOptionsPage();
    }
  });

  browser.runtime.onStartup.addListener(() => {
    ensureAlarm();
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== ALARM_NAME) return;
    runSync().catch((err) => {
      console.warn('Instapaper background sync failed:', describeError(err));
    });
  });
}
