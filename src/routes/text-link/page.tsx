import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { textLinkPath } from './follow';

/**
 * /t/:code, a notification text's short link (20261215110000): opens where
 * the code goes, where the page itself decides who may see it (signed out,
 * the sign-in comes first); a code that goes nowhere opens the notifications.
 * Texts link to /notifications?t=<code> instead until every iPhone app in use
 * knows this page (an older app shows "Page not found" for it; follow.ts).
 */
export default function TextLinkPage() {
  const { code = '' } = useParams();
  const [to, setTo] = useState<string | null>(null);

  useEffect(() => {
    const run = { cancelled: false };
    void textLinkPath(code).then((path) => {
      if (!run.cancelled) setTo(path ?? '/notifications');
    });
    return () => {
      run.cancelled = true;
    };
  }, [code]);

  return to ? <Navigate to={to} replace /> : null;
}
