import type { ReactNode } from 'react';
import { BrandIcon } from './icons.js';
import { PAGE_TITLE_ID, usePageTitle } from './PageHeading.js';

/** The frame of the pages shown before sign-in: brand, one panel, one title. */
export function AccessLayout({ title, children }: { title: string; children: ReactNode }) {
  usePageTitle(title);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-page flex-col items-center justify-center gap-6 px-4 py-8 max-xs:justify-start" aria-labelledby={PAGE_TITLE_ID}>
      <div className="flex items-center gap-3 text-lg font-[650] tracking-[-0.01em] text-foreground">
        <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
          <BrandIcon className="size-5 stroke-[2.2]" />
        </span>
        Allegarr
      </div>
      <section className="w-full max-w-[420px] rounded-lg border border-line bg-panel p-8 max-xs:p-6">
        <h1 id={PAGE_TITLE_ID} tabIndex={-1} className="mb-4 text-lg leading-[1.2] font-semibold tracking-[-0.01em] text-balance">
          {title}
        </h1>
        {children}
      </section>
    </main>
  );
}
