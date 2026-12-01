'use client';

import { useEffect } from 'react';

/** Last-resort boundary: an unexpected rendering error shows a Hebrew message and a retry button instead of a blank crashed page. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('unexpected rendering error', error.message);
  }, [error]);
  return (
    <div className="notice err" role="alert" data-testid="render-error">
      <p>משהו השתבש בהצגת העמוד. נסו שוב; אם הבעיה נמשכת, בצעו את ההשוואה מחדש.</p>
      <button onClick={reset}>נסו שוב</button>
    </div>
  );
}
