// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GitHubDialog from './GitHubDialog';
import type { Bridge, GitHubStatus, GitRepository } from '../types';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: Root, api: Bridge;
const account = { signedIn: true, login: 'pilot', canPrepare: true };
const source = { repository: 'team/plane', branch: 'main', assembly: 'Plane.SLDASM' };
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
const button = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name
  )!;
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  HTMLElement.prototype.scrollIntoView = () => {};
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  api = {
    githubRepositories: vi.fn(async () => []),
    githubBranches: vi.fn(async () => ['main']),
    githubAssemblies: vi.fn(async () => ['Plane.SLDASM']),
    githubCancelSignIn: vi.fn(),
    githubCheckout: vi.fn(),
  } as unknown as Bridge;
  window.cutpilot = api;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.cutpilot;
  vi.unstubAllGlobals();
});
it('does not unlock the assembly picker when a separate repository request finishes', async () => {
  const repositories = deferred<GitRepository[]>(),
    branches = deferred<string[]>(),
    files = deferred<string[]>();
  api.githubRepositories = vi.fn(() => repositories.promise);
  api.githubBranches = vi.fn(() => branches.promise);
  api.githubAssemblies = vi.fn(() => files.promise);
  await act(async () =>
    root.render(
      <GitHubDialog
        account={account}
        initial={source}
        onAccount={() => {}}
        onClose={() => {}}
        onOpen={async () => {}}
      />
    )
  );
  expect(button('Close GitHub').disabled).toBe(true);
  await act(async () => repositories.resolve([]));
  expect(button('Close GitHub').disabled).toBe(true);
  await act(async () => branches.resolve(['main']));
  expect(button('Open assembly').disabled).toBe(true);
  await act(async () => files.resolve(['Plane.SLDASM']));
  expect(host.textContent).not.toContain('Configuration');
  expect(button('Open assembly').disabled).toBe(false);
  expect(button('Close GitHub').disabled).toBe(false);
});
it('opens a part from a repository without assemblies', async () => {
  const part = { ...source, assembly: 'Rib.SLDPRT' },
    open = vi.fn().mockResolvedValue(undefined);
  api.githubAssemblies = vi.fn(async () => [part.assembly]);
  await act(async () =>
    root.render(
      <GitHubDialog account={account} initial={part} onAccount={() => {}} onClose={() => {}} onOpen={open} />
    )
  );
  await act(async () => button('Open part').click());
  expect(open).toHaveBeenCalledWith(part);
});
it('does not silently replace an unpublished SolidLocker branch with main', async () => {
  api.githubCheckout = vi.fn(async () => ({ repository: 'team/plane', branch: 'unpublished' }));
  await act(async () =>
    root.render(
      <GitHubDialog account={account} onAccount={() => {}} onClose={() => {}} onOpen={async () => {}} />
    )
  );
  await act(async () => button('From SolidLocker folder…').click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('unpublished is not on GitHub');
  expect(api.githubAssemblies).not.toHaveBeenCalled();
  expect(button('Open assembly').disabled).toBe(true);
});
it('reuses an existing sign-in without starting browser authentication', async () => {
  const signedIn = vi.fn(),
    close = vi.fn();
  api.githubUseExistingSignIn = vi.fn(async () => account);
  api.githubSignIn = vi.fn();
  await act(async () =>
    root.render(
      <GitHubDialog
        account={{ ...account, signedIn: false }}
        signInOnly
        onAccount={signedIn}
        onClose={close}
        onOpen={async () => {}}
      />
    )
  );
  await act(async () => button('I already signed in').click());
  expect(api.githubUseExistingSignIn).toHaveBeenCalledOnce();
  expect(api.githubSignIn).not.toHaveBeenCalled();
  expect(signedIn).toHaveBeenCalledWith(account);
  expect(close).toHaveBeenCalledOnce();
});
it('cancels a pending sign-in when its dialog is closed', async () => {
  const pending = deferred<GitHubStatus>(),
    signedIn = vi.fn(),
    close = vi.fn();
  api.githubSignIn = vi.fn(() => pending.promise);
  await act(async () =>
    root.render(
      <GitHubDialog
        account={{ ...account, signedIn: false }}
        onAccount={signedIn}
        onClose={close}
        onOpen={async () => {}}
      />
    )
  );
  await act(async () => button('Sign in with GitHub').click());
  expect(host.textContent).toContain('Waiting for GitHub');
  await act(async () => button('Close GitHub').click());
  expect(api.githubCancelSignIn).toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  await act(async () => pending.reject(new Error('Sign-in cancelled.')));
  expect(signedIn).not.toHaveBeenCalled();
});
