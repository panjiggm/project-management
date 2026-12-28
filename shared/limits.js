/* How long things may be, checked in the browser and on the server. */
export const LIMITS = {
  title: 250,
  name: 80,
  projectDesc: 2000,
  desc: 100_000,
  note: 20_000,
  comment: 10_000,
  teamDesc: 200,
  batch: 500,
  // How many others a task can wait for.
  blockers: 100,
  // How many tasks Claude can change with one tool call.
  toolTasks: 50,
  order: 1000,
  invites: 20,
  fileName: 200,
  // In bytes. Everything in the bucket counts for a workspace, also files that were deleted less than a week ago.
  file: 50 * 1024 ** 2,
  workspaceFiles: 2 * 1024 ** 3,
};

/* A name for a copy that still fits. */
export const withSuffix = (text, suffix, max) => text.slice(0, max - suffix.length) + suffix;
