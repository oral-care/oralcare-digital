// The code a job saves, logs and alerts with when something fails (plan 7 and
// 12): what went wrong and where, never values. A database error gives its
// SQLSTATE and, when there is one, the constraint's name from our own schema,
// such as db:23P01:clinic_external_id_value_no_overlap. Its message and detail
// are never used, since they can hold values. Pure module.

/** A failure the jobs raise themselves, with its own code. */
export class JobError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "JobError";
  }
}

const SQLSTATE = /^[0-9A-Z]{5}$/;
const NAME = /^[a-z_][a-z0-9_]{0,62}$/;
const NETWORK = /^E[A-Z0-9_]{2,30}$/;
const SAFE = /[^A-Za-z0-9_:.-]/g;

export function errorCode(error: unknown): string {
  if (error instanceof JobError) return clean(error.code);
  if (typeof error !== "object" || error === null) return "error";
  const { code, constraint, severity, name } = error as Record<string, unknown>;
  // node-postgres' DatabaseError carries the server's severity with its SQLSTATE.
  if (typeof code === "string" && SQLSTATE.test(code) && typeof severity === "string") {
    return typeof constraint === "string" && NAME.test(constraint)
      ? `db:${code}:${constraint}`
      : `db:${code}`;
  }
  if (typeof code === "string" && NETWORK.test(code)) return `net:${code}`;
  return typeof name === "string" && name !== "" ? clean(`error:${name}`) : "error";
}

function clean(code: string): string {
  return code.replace(SAFE, "_").slice(0, 120);
}
