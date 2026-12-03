const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '../android/app/src/main/res');
const topMatchesProvider = path.join(__dirname, '../android/app/src/main/java/com/edutu/com/widgets/EdutuWidgetProvider.kt');
const topMatchesTemplate = path.join(__dirname, '../plugins/android-widget/templates/widgets/EdutuWidgetProvider.kt');
const supported = new Set(['LinearLayout', 'FrameLayout', 'RelativeLayout', 'GridLayout', 'TextView', 'ImageView', 'ImageButton', 'Button', 'ViewFlipper', 'ListView', 'GridView', 'StackView', 'AdapterViewFlipper', 'ProgressBar', 'Chronometer', 'TextClock', 'ViewStub']);
for (const file of fs.readdirSync(path.join(root, 'layout')).filter(f => /edutu.*widget.*\.xml$/.test(f))) {
  test(`${file} uses RemoteViews-supported classes, including hidden empty states`, () => {
    const xml = fs.readFileSync(path.join(root, 'layout', file), 'utf8');
    const tags = [...xml.matchAll(/<([A-Za-z][\w.]*)\b/g)].map(m => m[1]);
    assert.deepEqual(tags.filter(t => !supported.has(t)), [], 'Unsupported classes cause launcher-side inflation failure');
  });
}
test('widget API uses the same production backend as the app', () => {
  const xml = fs.readFileSync(path.join(root, 'values/edutu_widget_strings.xml'), 'utf8');
  assert.match(xml, /name="edutu_widget_api_base"[^>]*>https:\/\/backend\.edutu\.org</);
});
test('every widget has a preview on launchers before Android 12', () => {
  for (const file of fs.readdirSync(path.join(root, 'xml')).filter(f => /^edutu.*widget_info.xml$/.test(f))) {
    const xml = fs.readFileSync(path.join(root, 'xml', file), 'utf8');
    assert.match(xml, /android:previewImage="@drawable\//, file);
  }
});

test('compact Top Matches declares a separate Save target for the provider', () => {
  const xml = fs.readFileSync(path.join(root, 'layout/edutu_widget_compact.xml'), 'utf8');
  assert.match(xml, /android:id="@\+id\/edutu_widget_save"/, 'The compact widget must expose Save as a separate action');
});

test('Top Matches native source and prebuild template fail closed without a public fallback', () => {
  const source = fs.readFileSync(topMatchesProvider, 'utf8');
  const template = fs.readFileSync(topMatchesTemplate, 'utf8');
  assert.equal(source, template, 'Prebuild must preserve the same personalized widget boundary');
  assert.match(source, /edutu_widget_top_matches_v2\.json/);
  assert.doesNotMatch(source, /fetchOpportunities\(/);
  assert.doesNotMatch(source, /readCachedItems\(/);
  assert.match(source, /return WidgetSupport\.AppItems\(fresh, parsed\.syncedAt\)/);
});
