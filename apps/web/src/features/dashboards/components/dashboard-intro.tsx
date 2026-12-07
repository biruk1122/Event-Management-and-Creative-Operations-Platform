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

/** The design's header card: intro on the left, actions on the right. */
export function DashboardHeader({
  intro,
  actions,
}: {
  intro: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className={styles.header}>
      {intro}
      {actions ? <div className={styles.headerActions}>{actions}</div> : null}
    </header>
  );
}
