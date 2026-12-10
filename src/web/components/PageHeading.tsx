import { useEffect, type Ref } from 'react';

/** The id of the h1 that names the page and, through aria-labelledby, the main landmark that receives focus. */
export const PAGE_TITLE_ID = 'titre-page';

/** The document title for a page: its h1, then the product (unless it already names it), so tabs and history tell pages apart. */
export function usePageTitle(title: string): void {
  useEffect(() => {
    document.title = title.includes('Allegarr') ? title : `${title} · Allegarr`;
  }, [title]);
}

interface PageHeadingProps {
  children: string;
  /** For pages that move the focus here after an action. */
  ref?: Ref<HTMLHeadingElement>;
}

/** The one h1 of a page. Focusable by script only, so that a route change or an action can start reading here. */
export function PageHeading({ children, ref }: PageHeadingProps) {
  usePageTitle(children);
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h1 id={PAGE_TITLE_ID} ref={ref} tabIndex={-1} className="text-lg leading-[1.2] font-semibold tracking-[-0.01em] text-balance">
        {children}
      </h1>
    </div>
  );
}
