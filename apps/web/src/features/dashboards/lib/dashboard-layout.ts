/**
 * Where each dashboard card sits in the approved dashboard design and how it
 * is decorated. Visibility still comes only from `visibleCards` (grants) and
 * the API's per-card state; this file only places what is already allowed.
 */
export type Tone = "blue" | "amber";

export const managementKpis: { key: string; color: string }[] = [
  { key: "totalEvents", color: "#6E2B45" },
  { key: "upcomingEvents", color: "#5B7DB1" },
  { key: "completedEvents", color: "#3F8F6B" },
  { key: "activeProjects", color: "#B07A5A" },
  { key: "activeCampaigns", color: "#8C5A6B" },
  { key: "pendingTasks", color: "#C9962E" },
  { key: "completedTasks", color: "#3F8F6B" },
];

export const attentionTabs: {
  key: string;
  linkLabel: string;
}[] = [
  { key: "attentionTasks", linkLabel: "Open tasks workspace" },
  { key: "operationalIssues", linkLabel: "Open operational issues" },
];

export const todayRows: { key: string; initials: string; tone: Tone }[] = [
  { key: "todayEvents", initials: "EV", tone: "blue" },
  { key: "todayMeetings", initials: "MT", tone: "blue" },
  { key: "todayDeadlines", initials: "DL", tone: "amber" },
  { key: "overdueActivities", initials: "CA", tone: "amber" },
];

export const financeRows = [
  "pendingExpenseApprovals",
  "budgetPlannedVsApproved",
];

export const communicationRows = [
  "unreadMessages",
  "activeChannels",
  "upcomingMeetings",
];

export const analyticsMeasures = [
  "eventProgress",
  "marketingProgress",
  "promotionPerformance",
];

export const employeeKpis: { key: string; color: string }[] = [
  { key: "myTasks", color: "#6E2B45" },
  { key: "myTodo", color: "#5B7DB1" },
  { key: "myUpcomingDeadlines", color: "#C9962E" },
  { key: "myUpcomingMeetings", color: "#3F8F6B" },
  { key: "myUnreadMessages", color: "#8C5A6B" },
];

export const employeeCommunicationRows = [
  "myUnreadMessages",
  "myUpcomingMeetings",
];

/** The four Super Admin department areas, in the approved order. */
export const departmentAreas = [
  {
    name: "Production",
    description: "Production projects and delivery",
    initial: "P",
    background: "#F6DCCD",
    color: "#6E2B45",
    href: "/projects/production",
  },
  {
    name: "Marketing",
    description: "Marketing campaigns and creative work",
    initial: "M",
    background: "#EADCF0",
    color: "#5A2D6E",
    href: "/campaigns?type=MARKETING",
  },
  {
    name: "Promotion",
    description: "Promotion campaigns and activities",
    initial: "Pr",
    background: "#FDF1D6",
    color: "#7A4A06",
    href: "/promotion",
  },
  {
    name: "Manager / Event & Office",
    description: "Events and office coordination",
    initial: "E",
    background: "#DDEFE6",
    color: "#235C42",
    href: "/events",
  },
] as const;
