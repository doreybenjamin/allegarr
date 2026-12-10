/** Always in the page, even empty: a live region must exist before its text changes. */
export function ActionNotice({ notice }: { notice: string | null }) {
  return (
    <p className="not-empty:mb-4 not-empty:rounded-md not-empty:border not-empty:border-ok-line not-empty:bg-ok-wash not-empty:px-3 not-empty:py-2 not-empty:font-medium not-empty:text-ok" role="status">
      {notice}
    </p>
  );
}
