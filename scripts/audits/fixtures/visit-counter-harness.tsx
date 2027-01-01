import { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { VisitCounter } from "@/components/visit-counter";

declare global {
  interface Window {
    answerVisits: () => void;
    mountSecondCounter: () => void;
  }
}

/** Answers the pending request after the second counter has rendered and before its effects run. */
function AnswerBetweenRenderAndEffect() {
  useLayoutEffect(() => window.answerVisits(), []);
  return null;
}

function Harness() {
  const [hasSecond, setHasSecond] = useState(false);
  useLayoutEffect(() => {
    // From a timer, because React runs the effects of a click at once.
    window.mountSecondCounter = () => void setTimeout(() => setHasSecond(true));
  }, []);
  return (
    <>
      <div id="first"><VisitCounter /></div>
      {hasSecond && <div id="second"><VisitCounter /><AnswerBetweenRenderAndEffect /></div>}
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("missing visit counter harness node");
createRoot(root).render(<Harness />);
