import { ABSENT } from '../lib/format';

/** A figure, or an em dash with a screen-reader explanation when the data does not have it. */
export function Value({ text }: { text: string }) {
  if (text !== ABSENT) return <>{text}</>;
  return (
    <>
      <span aria-hidden="true">{ABSENT}</span>
      <span className="sr-only">not in the data</span>
    </>
  );
}
