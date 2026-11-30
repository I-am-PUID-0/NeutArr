"""Execute interval form and countdown behavior with Node.js; no npm packages needed.

Node.js must be installed to run these checks. Python-only environments report
an explicit skip; CI provisions Node so these tests execute in the full gate.
"""

import shutil
import subprocess
import unittest
from pathlib import Path


_REPO_ROOT = Path(__file__).resolve().parents[1]
_NODE = shutil.which("node")
_HARNESS = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const timers = [];
const formsById = new Map();
const documentListeners = new Map();
const document = {
    head: { appendChild() {} },
    createElement() {
        return {
            append(...elements) {
                elements.forEach((element, index) => {
                    element.group = this;
                    if (!timers.includes(element)) timers.splice(this.position + index, 0, element);
                });
            },
        };
    },
    addEventListener(event, listener) {
        const listeners = documentListeners.get(event) || [];
        if (!listeners.includes(listener)) listeners.push(listener);
        documentListeners.set(event, listeners);
    },
    getElementById(id) { return formsById.get(id) || null; },
    querySelectorAll(selector) { return selector === '[data-cycle-countdown]' ? timers.slice() : []; },
};
const context = vm.createContext({
    document,
    window: {},
    console: { log() {}, warn() {}, error() {} },
    Date: { now: () => 1000000 },
    NeutArrUtils: { fetchWithTimeout() { throw new Error('Unexpected request'); } },
});
const root = process.argv[1];
vm.runInContext(fs.readFileSync(path.join(root, 'frontend/static/js/settings_forms.js'), 'utf8')
    + '\nglobalThis.forms = SettingsForms;', context);
vm.runInContext(fs.readFileSync(path.join(root, 'frontend/static/js/new-main.js'), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.join(root, 'frontend/static/js/apps.js'), 'utf8')
    + '\nglobalThis.apps = appsModule;', context);
const forms = context.forms;
const ui = context.window.neutarrUI;
const apps = context.apps;
function input(id, value, type = 'number') {
    return {
        id, value, type, dataset: {}, checked: false, validity: { badInput: false }, listeners: {},
        setCustomValidity(message) { this.message = message; },
        reportValidity() { this.reported = true; },
        focus() { this.focused = true; },
        addEventListener(event, listener) { this.listeners[event] = listener; },
    };
}
function form(app, inputs) {
    const byId = new Map(inputs.map(field => [field.id, field]));
    const container = {
        setAttribute() {},
        querySelector(selector) { return byId.get(selector.slice(1)) || null; },
        querySelectorAll(selector) { return selector === 'input, select, textarea' ? inputs : []; },
    };
    formsById.set(`${app}Settings`, container);
    return container;
}
function timer(app) {
    const label = { textContent: 'Next cycle' };
    const value = { textContent: '--:--' };
    return {
        dataset: { cycleCountdown: app }, label, value,
        querySelector(selector) {
            return selector === '.cycle-countdown-label' ? label : value;
        },
        cloneNode() { const clone = timer(app); clone.dataset = { ...this.dataset }; return clone; },
        replaceWith(group) { group.position = timers.indexOf(this); },
    };
}
"""


@unittest.skipUnless(_NODE, "Node.js is required for executed frontend interval tests")
class SearchIntervalFrontendTests(unittest.TestCase):
    def run_js(self, script):
        result = subprocess.run(
            [_NODE, "-e", _HARNESS + "\n" + script, str(_REPO_ROOT)],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_optional_fields_render_saved_values_and_inherited_defaults(self):
        self.run_js(
            r"""
for (const app of ['sonarr', 'radarr']) {
    const inherited = forms.generateSearchIntervalFields(app, { sleep_duration: 1200 });
    assert.match(inherited, new RegExp(`id="${app}_missing_search_interval"`));
    assert.match(inherited, new RegExp(`id="${app}_upgrade_search_interval"`));
    assert.equal((inherited.match(/min="60" step="1" value="" placeholder="1200"/g) || []).length, 2);
    const saved = forms.generateSearchIntervalFields(app, {
        sleep_duration: 900, missing_search_interval: null, upgrade_search_interval: 3600,
    });
    assert.match(saved, /name="missing_search_interval"[^>]*value=""/);
    assert.match(saved, /name="upgrade_search_interval"[^>]*value="3600"/);
}
"""
        )

    def test_interval_validation_rejects_fractional_invalid_and_sanitized_bad_input(self):
        self.run_js(
            r"""
assert.equal(forms.readSearchInterval(input('interval', ''), 'Missing'), null);
assert.equal(forms.readSearchInterval(input('interval', ' 3600 '), 'Upgrade'), 3600);
for (const value of ['59', '0', '-60', '60.5', '60oops', '1e2', '0x3c', 'Infinity', '9007199254740993']) {
    const field = input('interval', value);
    assert.throws(() => forms.readSearchInterval(field, 'Missing'), /whole number of at least 60/);
    assert.equal(field.reported, true);
    assert.equal(field.focused, true);
}
const sanitized = input('interval', '');
sanitized.validity.badInput = true;
assert.throws(() => forms.readSearchInterval(sanitized, 'Upgrade'), /whole number/);
"""
        )

    def test_both_serializers_preserve_optional_intervals_and_zero_search_counts(self):
        self.run_js(
            r"""
for (const app of ['sonarr', 'radarr']) {
    const batchId = app === 'sonarr' ? 'sonarr-hunt-upgrade-items' : 'radarr_hunt_upgrade_movies';
    const inputs = [
        input(`${app}_sleep_duration`, '900'),
        input(`${app}_missing_search_interval`, ''),
        input(`${app}_upgrade_search_interval`, '3600'),
        input(batchId, '0'),
    ];
    const container = form(app, inputs);
    const settings = forms.getFormSettings(container, app);
    assert.equal(settings.missing_search_interval, null);
    assert.equal(settings.upgrade_search_interval, 3600);
    assert.equal(settings.sleep_duration, 900);
    assert.equal(settings[app === 'sonarr' ? 'hunt_upgrade_items' : 'hunt_upgrade_movies'], 0);
    const legacy = ui.getFormSettings(app);
    assert.equal(legacy.missing_search_interval, null);
    assert.equal(legacy.upgrade_search_interval, 3600);
    assert.equal(legacy.sleep_duration, 900);
    inputs[2].value = '3600.5';
    assert.throws(() => forms.getFormSettings(container, app), /whole number/);
    assert.throws(() => ui.getFormSettings(app), /whole number/);
}
"""
        )

    def test_inherited_placeholder_tracks_sleep_changes_without_filling_override(self):
        self.run_js(
            r"""
const sleep = input('sonarr_sleep_duration', '900');
const missing = input('sonarr_missing_search_interval', '');
const upgrade = input('sonarr_upgrade_search_interval', '3600');
const container = form('sonarr', [sleep, missing, upgrade]);
forms.setupSearchIntervalInputs(container, 'sonarr');
assert.equal(missing.placeholder, '900');
sleep.value = '1800';
sleep.listeners.input();
assert.equal(missing.placeholder, '1800');
assert.equal(upgrade.placeholder, '1800');
assert.equal(missing.value, '');
assert.equal(upgrade.value, '3600');
missing.message = 'Invalid';
missing.listeners.input();
assert.equal(missing.message, '');
"""
        )

    def test_invalid_save_preserves_dirty_state_without_sending_a_request(self):
        self.run_js(
            r"""
const invalid = input('sonarr_missing_search_interval', '60.5');
form('sonarr', [invalid]);
ui.currentSettingsTab = 'sonarr';
ui.originalSettings = { sonarr: {} };
const notifications = [];
ui.showNotification = (message, type) => notifications.push({ message, type });
ui.updateSaveResetButtonState = enabled => { ui.saveEnabled = enabled; };
assert.equal(ui.hasFormChanges('sonarr'), true);
assert.equal(invalid.reported, undefined);
ui.saveSettings();
assert.equal(ui.settingsChanged, true);
assert.equal(ui.saveEnabled, true);
assert.equal(invalid.reported, true);
assert.equal(notifications.length, 1);
assert.equal(notifications[0].type, 'error');
assert.match(notifications[0].message, /whole number/);
"""
        )

    def test_operation_countdowns_use_distinct_server_deadlines_and_keep_other_apps(self):
        self.run_js(
            r"""
timers.push(timer('sonarr'), timer('radarr'), timer('lidarr'));
ui.cycleStatusAvailable = true;
ui.cycleServerOffsetMs = 2000;
ui.cycleStatuses = {
    sonarr: { state: 'running', operations: {
        missing: { state: 'waiting', next_cycle_at: 1062 },
        upgrade: { state: 'waiting', next_cycle_at: 4602 },
    } },
    radarr: { operations: {
        missing: { state: 'running' }, upgrade: { state: 'disabled', reason: 'Search count is 0' },
    } },
    lidarr: { state: 'waiting', next_cycle_at: 1122 },
};
ui.renderCycleCountdowns();
assert.equal(timers.length, 5);
assert.equal(timers[0].group, timers[1].group);
assert.equal(timers[0].group.className, 'operation-countdowns');
assert.equal(timers[0].label.textContent, 'Missing in');
assert.equal(timers[0].value.textContent, '01:00');
assert.equal(timers[1].label.textContent, 'Upgrades in');
assert.equal(timers[1].value.textContent, '1:00:00');
assert.equal(timers[2].value.textContent, 'Running');
assert.equal(timers[3].value.textContent, 'Disabled');
assert.equal(timers[3].title, 'Search count is 0');
assert.equal(timers[4].label.textContent, 'Next cycle');
assert.equal(timers[4].value.textContent, '02:00');
ui.renderCycleCountdowns();
assert.equal(timers.length, 5);
ui.cycleStatuses.sonarr.operations.missing = { state: 'paused' };
ui.cycleStatuses.sonarr.operations.upgrade = { state: 'retrying', next_cycle_at: 1002 };
ui.renderCycleCountdowns();
assert.equal(timers[0].value.textContent, 'Paused');
assert.equal(timers[1].label.textContent, 'Upgrades retry');
assert.equal(timers[1].value.textContent, 'Starting…');
"""
        )

    def test_apps_validation_failure_clears_saving_flag_and_keeps_save_enabled(self):
        self.run_js(
            r"""
const invalid = input('sonarr_missing_search_interval', '60.5');
const container = form('sonarr', [invalid]);
ui.showNotification = () => {};
apps.elements.saveAppsButton = { disabled: true };
context.window._appsCurrentlySaving = true;
apps.saveAppSettings('sonarr', container);
assert.equal(context.window._appsCurrentlySaving, false);
assert.equal(apps.settingsChanged, true);
assert.equal(apps.elements.saveAppsButton.disabled, false);
assert.equal(invalid.reported, true);
forms.validateInstanceNames = () => false;
context.window._appsCurrentlySaving = true;
apps.settingsChanged = false;
apps.elements.saveAppsButton.disabled = true;
apps.saveAppSettings('sonarr', container);
assert.equal(context.window._appsCurrentlySaving, false);
assert.equal(apps.settingsChanged, true);
assert.equal(apps.elements.saveAppsButton.disabled, false);
"""
        )

    def test_missing_operation_status_and_failed_poll_do_not_show_app_deadline(self):
        self.run_js(
            r"""
timers.push(timer('sonarr'));
ui.cycleStatusAvailable = true;
ui.cycleStatuses.sonarr = { state: 'waiting', next_cycle_at: 9999 };
ui.renderCycleCountdowns();
assert.equal(timers.length, 2);
for (const timer of timers) assert.equal(timer.value.textContent, 'Unavailable');
ui.cycleStatuses.sonarr.operations = { missing: { state: 'running', reason: 'Working' } };
ui.renderCycleCountdowns();
assert.equal(timers[0].value.textContent, 'Running');
ui.cycleStatusAvailable = false;
ui.renderCycleCountdowns();
for (const timer of timers) {
    assert.equal(timer.value.textContent, 'Unavailable');
    assert.equal(timer.title, '');
}
"""
        )

    def test_apps_save_click_is_bound_once_and_survives_button_replacement(self):
        self.run_js(
            r"""
function saveButton() {
    return {
        listeners: [],
        addEventListener(event, listener) { if (event === 'click') this.listeners.push(listener); },
        closest(selector) { return selector === '#saveAppsButton' ? this : null; },
    };
}
function click(button) {
    const event = { target: button, preventDefault() {} };
    button.listeners.forEach(listener => listener(event));
    (documentListeners.get('click') || []).forEach(listener => listener(event));
}
const originalSave = apps.saveApps;
let saves = 0;
apps.saveApps = function(event) { saves++; return originalSave.call(this, event); };
apps.loadApps = () => {};
apps.registerUnsavedChangesHandler = () => {};
const notifications = [];
ui.showNotification = message => notifications.push(message);
const container = form('sonarr', [input('sonarr_missing_search_interval', '60.5')]);
formsById.set('sonarrApps', container);
const first = saveButton();
formsById.set('saveAppsButton', first);
const appReady = documentListeners.get('DOMContentLoaded').at(-1);
appReady();
apps.setupEventListeners();
apps.setupEventListeners();
apps.currentApp = 'sonarr';
click(first);
assert.equal(saves, 1);
assert.equal(notifications.length, 1);
const replacement = saveButton();
formsById.set('saveAppsButton', replacement);
click(replacement);
assert.equal(saves, 2);
assert.equal(notifications.length, 2);
assert.equal(apps.elements.saveAppsButton, replacement);
apps.init();
apps.setupEventListeners();
apps.currentApp = 'sonarr';
click(replacement);
assert.equal(saves, 3);
assert.equal(notifications.length, 3);
"""
        )


if __name__ == "__main__":
    unittest.main()
