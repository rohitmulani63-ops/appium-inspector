// @vitest-environment jsdom
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({t: (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key)}),
}));
vi.mock('../../app/common/renderer/components/SessionInspector/CommandsTab/StaticCommandsContent.jsx', () => ({
  default: ({startCommand}) =>
    Object.entries({first: [{name: 'value', required: true}], second: [{name: 'value', required: true}], instant: []}).map(([name, params]) => (
      <button key={name} onClick={() => startCommand({name, details: {params}})}>
        {`start ${name}`}
      </button>
    )),
}));

import Commands from '../../app/common/renderer/components/SessionInspector/CommandsTab/Commands.jsx';
import ErrorBoundary from '../../app/common/renderer/components/ErrorBoundary/ErrorBoundary.jsx';

let pending;

const setup = async () => {
  pending = [];
  const applyClientMethod = () => new Promise((resolve) => pending.push(resolve));
  const getSupportedSessionMethods = async () => ({commands: {}, executeMethods: {}});
  const getItemColspan = () => 8;
  render(
    <ErrorBoundary>
      <Commands
        applyClientMethod={applyClientMethod}
        getSupportedSessionMethods={getSupportedSessionMethods}
        getItemColspan={getItemColspan}
      />
    </ErrorBoundary>,
  );
  await screen.findByText('start first');
};
const start = (name) => fireEvent.click(screen.getByText(`start ${name}`));
const execute = () => fireEvent.click(screen.getByText('Execute Command'));
const closeWindow = () => fireEvent.click(document.querySelector('.ant-modal-close'));
const finish = (index, value) => act(async () => pending[index](value));
const resultTitle = () => screen.queryByText(/methodCallResult/)?.textContent;
const appCrashed = () => screen.queryByText(/Unexpected Error/) !== null;

describe('Commands tab', () => {
  beforeEach(() => {
    window.matchMedia = () => ({matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}});
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });
  afterEach(cleanup);

  it('control: shows the result when the window stays open', async () => {
    await setup();
    start('first');
    execute();
    await finish(0, 'late value');
    expect(appCrashed()).toBe(false);
    expect(resultTitle()).toContain('"methodName":"first"');
  });

  it('keeps the app alive when the window was closed before the result came', async () => {
    await setup();
    start('first');
    execute();
    closeWindow();
    await finish(0, 'late value');
    expect(document.body.textContent).not.toContain('Unexpected Error');
    expect(appCrashed()).toBe(false);
    expect(screen.queryByText('start first')).not.toBeNull();
    expect(resultTitle()).toBeUndefined();
  });

  it('does not show the late result under the next command', async () => {
    await setup();
    start('first');
    execute();
    closeWindow();
    start('second');
    await finish(0, 'late value');
    expect(appCrashed()).toBe(false);
    expect(resultTitle()).toBeUndefined();
    execute();
    await finish(1, 'second value');
    expect(resultTitle()).toContain('"methodName":"second"');
    expect(document.body.textContent).toContain('second value');
  });

  it('still shows the first result when Execute was clicked twice', async () => {
    await setup();
    start('first');
    execute();
    execute();
    await finish(0, 'first value');
    expect(appCrashed()).toBe(false);
    expect(document.body.textContent).toContain('first value');
    await finish(1, 'newer value');
    expect(document.body.textContent).toContain('newer value');
  });

  it('does not show a command without parameters under the command opened after it', async () => {
    await setup();
    start('instant');
    start('second');
    await finish(0, 'late value');
    expect(appCrashed()).toBe(false);
    expect(resultTitle()).toBeUndefined();
  });
});
