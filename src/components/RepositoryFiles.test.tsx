// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import RepositoryFiles from './RepositoryFiles';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it('navigates folders and searches duplicate filenames without losing their full path', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host),
    select = vi.fn();
  try {
    act(() =>
      root.render(
        <RepositoryFiles
          files={['Fuselage/Frame.SLDPRT', 'Tail/Frame.SLDPRT']}
          selected=""
          onSelect={select}
        />
      )
    );
    const folder = host.querySelector<HTMLButtonElement>('[title="Fuselage"]')!;
    expect(folder.getAttribute('aria-expanded')).toBe('false');
    act(() => folder.click());
    act(() => host.querySelector<HTMLButtonElement>('[title="Fuselage/Frame.SLDPRT"]')!.click());
    expect(select).toHaveBeenLastCalledWith('Fuselage/Frame.SLDPRT');
    const search = host.querySelector<HTMLInputElement>('[aria-label="Search repository files"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'tail frame');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[title="Fuselage/Frame.SLDPRT"]')).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[title="Tail/Frame.SLDPRT"]')!.click());
    expect(select).toHaveBeenLastCalledWith('Tail/Frame.SLDPRT');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
