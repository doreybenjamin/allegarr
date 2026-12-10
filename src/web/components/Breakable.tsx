import { Fragment } from 'react';

/**
 * A long release or file name that may break only after a dot, a dash or an underscore. Still plain text: the pieces are
 * text nodes with <wbr> between them, never HTML.
 */
export function Breakable({ text }: { text: string }) {
  return (
    <>
      {text.split(/(?<=[._-])/).map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </>
  );
}
