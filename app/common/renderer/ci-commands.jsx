// Fork-only check, never part of the PR: the real Commands tab, with commands that finish when the test says so.
import {Tabs} from 'antd';
import i18next from 'i18next';
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {initReactI18next} from 'react-i18next';

import en from '../public/locales/en/translation.json';
import ErrorBoundary from './components/ErrorBoundary/ErrorBoundary.jsx';
import Commands from './components/SessionInspector/CommandsTab/Commands.jsx';

import styles from './components/SessionInspector/SessionInspector.module.css';

await i18next.use(initReactI18next).init({
  lng: 'en',
  keySeparator: false,
  nsSeparator: false,
  interpolation: {escapeValue: false},
  resources: {en: {translation: en}},
});

const isStatic = new URLSearchParams(location.search).has('static');
const param = [{name: 'value', required: true}];
const driver = {
  'mobile: first': {command: 'first', params: param},
  'mobile: second': {command: 'second', params: param},
  'mobile: instant': {command: 'instant'},
};
for (let i = 0; i < 120; i++) {
  driver[`mobile: filler${i}`] = {command: `filler${i}`};
}

window.calls = [];
window.finishAfter = null;
window.failCall = (i) => setTimeout(() => window.calls[i].reject(new Error('command failed')), 0);
const applyClientMethod = (call) =>
  new Promise((resolve, reject) => {
    const entry = {call: JSON.parse(JSON.stringify(call)), resolve, reject, start: performance.now()};
    window.calls.push(entry);
    if (window.finishAfter !== null) {
      setTimeout(() => {
        entry.end = performance.now();
        resolve('quick value');
      }, window.finishAfter);
    }
  });
const getSupportedSessionMethods = async () => ({
  commands: {},
  executeMethods: isStatic ? {} : {rest: {driver}},
});
const getItemColspan = () => 8;

// The same surroundings as in SessionInspectorTabs
const Page = () => {
  const [mounted, setMounted] = useState(true);
  window.unmountTab = () => setMounted(false);
  return (
    <div style={{height: 600, width: 800}}>
      <div className={styles.inspectorTabsContainer}>
        <Tabs
          size="small"
          items={[
            {
              label: 'tab',
              key: 'tab',
              children: mounted ? (
                <Commands
                  applyClientMethod={applyClientMethod}
                  getSupportedSessionMethods={getSupportedSessionMethods}
                  getItemColspan={getItemColspan}
                />
              ) : (
                'unmounted'
              ),
            },
          ]}
        />
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <Page />
  </ErrorBoundary>,
);
