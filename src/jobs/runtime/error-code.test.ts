import { DatabaseError } from "pg";
import { describe, expect, it } from "vitest";

import { errorCode, JobError } from "./error-code";

function databaseError(fields: Partial<DatabaseError>): DatabaseError {
  const error = new DatabaseError("conflicting key value violates exclusion constraint", 0, "error");
  return Object.assign(error, { severity: "ERROR" }, fields);
}

describe("errorCode", () => {
  it("gives a database error's SQLSTATE and constraint, never its detail", () => {
    const error = databaseError({
      code: "23P01",
      constraint: "clinic_external_id_value_no_overlap",
      detail: "Key (source_system_id, external_id, valid_during)=(1, oral-care-ornskoldsvik-city, ...)",
    });
    expect(errorCode(error)).toBe("db:23P01:clinic_external_id_value_no_overlap");
  });

  it("gives the SQLSTATE alone when there is no constraint", () => {
    expect(errorCode(databaseError({ code: "57014" }))).toBe("db:57014");
  });

  it("leaves out a constraint name that isn't one of ours", () => {
    expect(errorCode(databaseError({ code: "23505", constraint: "Some Name; drop" }))).toBe("db:23505");
  });

  it("names network errors by their code", () => {
    const error = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), { code: "ECONNREFUSED" });
    expect(errorCode(error)).toBe("net:ECONNREFUSED");
  });

  it("uses the jobs' own codes", () => {
    expect(errorCode(new JobError("clinic_missing"))).toBe("clinic_missing");
  });

  it("falls back to the error's name, never its message", () => {
    expect(errorCode(new TypeError("Cannot read properties of undefined (reading 'oral-care')"))).toBe(
      "error:TypeError",
    );
    expect(errorCode("text")).toBe("error");
  });
});
