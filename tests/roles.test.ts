import { describe, expect, it } from "vitest";
import { isAdminRole, isSuper } from "@/lib/roles";

describe("角色判定", () => {
  it("超级管理员同时是管理员与超级管理员", () => {
    expect(isAdminRole("SUPERADMIN")).toBe(true);
    expect(isSuper("SUPERADMIN")).toBe(true);
  });

  it("普通管理员只是管理员，不是超级管理员", () => {
    expect(isAdminRole("ADMIN")).toBe(true);
    expect(isSuper("ADMIN")).toBe(false);
  });

  it("普通用户与空值都不具备管理权限", () => {
    for (const role of ["USER", "", null, undefined]) {
      expect(isAdminRole(role)).toBe(false);
      expect(isSuper(role)).toBe(false);
    }
  });
});
