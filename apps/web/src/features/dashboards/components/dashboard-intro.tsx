import type { ReactNode } from "react";
import type { CurrentAccess } from "@/features/auth/api/access-queries";
import { dashboardContext } from "../lib/dashboard-context";
import styles from "./dashboard-workspace.module.css";

/**
 * The header's left side: role pill, page title and description. It has no
 * client state, so the dashboard page renders it on the server and the title
 * and description paint first (LCP) before access and data load.
 */
export function DashboardIntro({ access }: { access: CurrentAccess | null }) {
  const context = access ? dashboardContext(access) : null;
  return (
    <div className={styles.headerIntro}>
      <span className={styles.pill}>
        <span aria-hidden="true" className={styles.pillDot} />
        {context ? `${context.role} · ${context.scope}` : "Your dashboard"}
      </span>
      <h1 className={styles.title}>{context?.title ?? "Dashboard"}</h1>
      <p className={styles.description}>
        {context?.description ??
          "See current work, schedules, communication and delivery rates permitted for your account. Lists are bounded previews; open the source workspace for full details."}
      </p>
    </div>
  );
}

/** Where the client dashboard renders its header actions (a portal target). */
export const HEADER_ACTIONS_ID = "dashboard-header-actions";

/**
 * The design's header card: intro on the left, actions on the right. The
 * dashboard page renders it once on the server with an empty actions slot
 * (`slot`), so access and data changes never remount the title and
 * description (the LCP element); the client portals its actions into it.
 */
export function DashboardHeader({
  intro,
  actions,
  slot = false,
}: {
  intro: ReactNode;
  actions?: ReactNode;
  slot?: boolean;
}) {
  return (
    <header className={styles.header}>
      {intro}
      {slot ? (
        <div id={HEADER_ACTIONS_ID} className={styles.headerActions} />
      ) : actions ? (
        <div className={styles.headerActions}>{actions}</div>
      ) : null}
    </header>
  );
}
