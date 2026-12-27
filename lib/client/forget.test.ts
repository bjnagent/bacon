// @vitest-environment jsdom
import { expect, it } from "vitest";
import { forgetPerson } from "./forget";

it("forgets the person and keeps the device's theme", () => {
  localStorage.setItem("bacon-theme", "dark");
  localStorage.setItem("bacon.search.recent", '["Pfizer"]');
  localStorage.setItem("bacon-onboarding-offered", "1");
  localStorage.setItem("bacon:themes-dismissed", "1");
  sessionStorage.setItem("bacon-unsaved-notes", '{"n":{"note":"Mine"}}');
  forgetPerson();
  expect(Object.keys(localStorage)).toEqual(["bacon-theme"]);
  expect(sessionStorage.length).toBe(0);
});
