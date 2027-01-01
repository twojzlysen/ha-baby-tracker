const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');

function fixture(lang = 'pl') {
  const dom = new JSDOM('', { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({ clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillRect() {} });
  dom.window.eval(readFileSync(join(__dirname, '..', 'custom_components/ha_baby_tracker/www/ha-baby-tracker.js'), 'utf8'));
  const card = dom.window.document.createElement('ha-baby-tracker');
  card.config = {}; card._lang = lang;
  card._hass = { states: {}, user: { id: 'parent', is_admin: true }, themes: {}, config: { time_zone: 'Europe/Warsaw' } };
  card._backendAvailable = true; card._backendChecked = true;
  card.babies = [{ name: 'Baby', entry_id: 'a' }];
  dom.window.document.body.append(card);
  card.initializeDataStructures();
  return { dom, card };
}

test('milk source selector is shown only for bottle feedings', () => {
  const { dom, card } = fixture();
  try {
    card.selectedTab = 'feeding'; card.renderCard();
    const type = card.shadowRoot.getElementById('feedingType');
    assert.equal(type.value, 'bottle');
    const group = card.shadowRoot.getElementById('feedingMilkSourceGroup');
    assert.equal(group.style.display, 'none');
    type.value = 'bottle'; type.dispatchEvent(new dom.window.Event('change'));
    assert.equal(group.style.display, '');
    type.value = 'breast'; type.dispatchEvent(new dom.window.Event('change'));
    assert.equal(group.style.display, 'none');
  } finally { dom.window.close(); }
});

test('today milk totals separate formula and expressed milk and include both in total', () => {
  const { dom, card } = fixture();
  try {
    card.selectedTab = 'feeding';
    const now = Date.now();
    card.feedingData.set('a', [
      { id: 'f1', type: 'bottle', milkSource: 'formula', amount: '90', timestamp: now },
      { id: 'e1', type: 'bottle', milkSource: 'expressed', amount: '60 ml', timestamp: now - 60000 },
      { id: 'old', type: 'bottle', milkSource: 'formula', amount: '120', timestamp: now - 86400000 * 2 },
      { id: 'other', type: 'breast', amount: '15 min', timestamp: now },
    ]);
    card.renderCard();
    const root = card.shadowRoot;
    assert.equal(root.getElementById('feedingFormulaMl').textContent, '90 ml');
    assert.equal(root.getElementById('feedingExpressedMl').textContent, '60 ml');
    assert.equal(root.getElementById('feedingTotalMl').textContent, '150 ml');
  } finally { dom.window.close(); }
});

test('editing a bottle feeding uses one dialog and sends the update payload', async () => {
  const { dom, card } = fixture();
  try {
    card.feedingData.set('a', [{ id: 'feed-1', type: 'bottle', milkSource: 'formula', amount: 80,
      date: '2026-12-30', time: '10:15', timestamp: Date.parse('2026-12-30T09:15:00Z'), notes: 'old' }]);
    dom.window.HTMLDialogElement.prototype.showModal = function () {};
    dom.window.HTMLDialogElement.prototype.close = function () {};
    let request;
    card._loadBackendData = async category => { assert.equal(category, 'feeding'); };
    card.hass.callWS = async value => { request = value; return { entry: value.entry }; };
    const pending = card._editMilkFeeding('feed-1');
    await new Promise(resolve => dom.window.setTimeout(resolve, 0));
    const dialog = card.shadowRoot.getElementById('feedingEditDialog');
    assert.ok(dialog);
    dialog.querySelector('[name="date"]').value = '2026-12-31';
    dialog.querySelector('[name="time"]').value = '11:20';
    dialog.querySelector('[name="amount"]').value = '95';
    dialog.querySelector('[name="unit"]').value = 'ml';
    dialog.querySelector('[name="milkSource"]').value = 'expressed';
    dialog.querySelector('[name="notes"]').value = 'updated';
    dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await pending;
    assert.equal(request.type, 'ha_baby_tracker/update_entry');
    assert.equal(request.category, 'feeding');
    assert.equal(request.record_id, 'feed-1');
    assert.equal(request.entry.amount, 95);
    assert.equal(request.entry.milkSource, 'expressed');
    assert.equal(request.entry.date, '2026-12-31');
    assert.equal(request.entry.time, '11:20');
    assert.equal(request.entry.notes, 'updated');
  } finally { dom.window.close(); }
});

test('deleting a bottle feeding uses the backend delete command and refreshes', async () => {
  const { dom, card } = fixture();
  try {
    dom.window.confirm = () => true;
    let request, refreshed = false;
    card._loadBackendData = async category => { refreshed = category === 'feeding'; };
    card.hass.callWS = async value => { request = value; return { deleted: true }; };
    await card._deleteMilkFeeding('feed-2');
    assert.equal(request.type, 'ha_baby_tracker/delete_entry');
    assert.equal(request.category, 'feeding');
    assert.equal(request.record_id, 'feed-2');
    assert.equal(refreshed, true);
  } finally { dom.window.close(); }
});

test('daily milk summary can be switched to a previous date', () => {
  const { dom, card } = fixture();
  try {
    card.selectedTab = 'feeding';
    card.feedingData.set('a', [
      { type: 'bottle', milkSource: 'formula', amount: 110, date: '2026-12-30', timestamp: Date.parse('2026-12-30T08:00:00Z') },
      { type: 'bottle', milkSource: 'expressed', amount: 45, date: '2026-12-30', timestamp: Date.parse('2026-12-30T09:00:00Z') },
      { type: 'bottle', milkSource: 'formula', amount: 70, date: '2026-12-31', timestamp: Date.parse('2026-12-31T08:00:00Z') },
    ]);
    card.renderCard();
    const date = card.shadowRoot.getElementById('feedingStatsDate');
    date.value = '2026-12-30';
    date.dispatchEvent(new dom.window.Event('change'));
    assert.equal(card.shadowRoot.getElementById('feedingFormulaMl').textContent, '110 ml');
    assert.equal(card.shadowRoot.getElementById('feedingExpressedMl').textContent, '45 ml');
    assert.equal(card.shadowRoot.getElementById('feedingTotalMl').textContent, '155 ml');
  } finally { dom.window.close(); }
});

test('bottle amount validation accepts ml suffixes and rejects malformed volumes', async () => {
  const { dom, card } = fixture();
  try {
    card.selectedTab = 'feeding'; card.renderCard();
    const root = card.shadowRoot, saved = [], alerts = [];
    dom.window.alert = message => alerts.push(message);
    card._saveEntries = async entries => { saved.push(entries); return true; };
    root.getElementById('feedingType').value = 'bottle';
    root.getElementById('feedingDate').value = '2026-12-31';
    root.getElementById('feedingTime').value = '10:30';
    root.getElementById('feedingMilkSource').value = 'expressed';
    root.getElementById('feedingAmount').value = '90';
    root.getElementById('feedingAmountUnit').value = 'ml';
    await card.addFeeding();
    assert.equal(saved.length, 1);
    assert.equal(saved[0][0].entry.milkSource, 'expressed');
    root.getElementById('feedingAmount').value = '90x';
    await card.addFeeding();
    assert.equal(saved.length, 1);
    assert.equal(alerts.length, 1);
  } finally { dom.window.close(); }
});
