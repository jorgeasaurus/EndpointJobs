import { createRoot } from "react-dom/client";

import { JobBoard } from "@/components/job-board";
import type { SignInSession } from "@/lib/auth/session";
import type { BoardPage } from "@/lib/board-page";

import { mapStatuses } from "./stubs/job-map";
import { setSession } from "./stubs/switchable-account";

const pageNode = document.getElementById("board-page");
const root = document.getElementById("root");
if (!pageNode || !root) throw new Error("missing job board harness nodes");

const { initialPage, session } = JSON.parse(pageNode.textContent ?? "") as {
  initialPage: BoardPage;
  session: SignInSession;
};
setSession(session);
Object.assign(window, { mapStatuses });

createRoot(root).render(<JobBoard initialPage={initialPage} />);
